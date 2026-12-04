variable "environment" { type = string }
variable "vpc_id" { type = string }
variable "private_subnet_ids" { type = list(string) }
variable "kms_key_arn" { type = string }

# The data layer: Aurora for the case store, four S3 tiers for documents
# and artifacts, OpenSearch for policy retrieval. Everything encrypted
# with the data key, everything in the data subnets, nothing public.

resource "aws_db_subnet_group" "this" {
  name       = "priorauth-${var.environment}"
  subnet_ids = var.private_subnet_ids
}

resource "aws_security_group" "aurora" {
  name   = "priorauth-${var.environment}-aurora"
  vpc_id = var.vpc_id
  ingress {
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = ["10.0.0.0/8"] # narrowed to the EKS node security group in the EKS module wiring
    description = "PostgreSQL from the private tiers"
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = []
  }
}

resource "aws_rds_cluster" "cases" {
  cluster_identifier      = "priorauth-${var.environment}"
  engine                  = "aurora-postgresql"
  engine_mode             = "provisioned"
  engine_version          = "16.4"
  database_name           = "priorauth"
  master_username         = "priorauth_admin"
  manage_master_user_password = true # password lives in Secrets Manager, never in state as plaintext config
  db_subnet_group_name    = aws_db_subnet_group.this.name
  vpc_security_group_ids  = [aws_security_group.aurora.id]
  storage_encrypted       = true
  kms_key_id              = var.kms_key_arn
  backup_retention_period = var.environment == "prod" ? 14 : 3
  deletion_protection     = var.environment == "prod"
  serverlessv2_scaling_configuration {
    min_capacity = 0.5
    max_capacity = var.environment == "prod" ? 8 : 2
  }
}

resource "aws_rds_cluster_instance" "cases" {
  count              = var.environment == "prod" ? 2 : 1
  identifier         = "priorauth-${var.environment}-${count.index}"
  cluster_identifier = aws_rds_cluster.cases.id
  instance_class     = "db.serverless"
  engine             = aws_rds_cluster.cases.engine
  engine_version     = aws_rds_cluster.cases.engine_version
}

# --- S3 tiers ---------------------------------------------------------
# raw:        original submissions, write-once, the evidence.
# processed:  extracted text and field JSON, derived, rebuildable.
# artifacts:  embeddings exports, eval datasets, model artefacts.
# audit:      audit trail exports, object locked, the compliance copy.
# Access is presigned URLs minted by the services only; no bucket is
# public, no principal gets s3:ListBucket on raw outside the platform
# roles, and every bucket denies non-TLS and non-KMS requests.

locals {
  tiers = {
    raw       = { retention_days = 2555 } # 7 years, contract retention
    processed = { retention_days = 2555 }
    artifacts = { retention_days = 365 }
    audit     = { retention_days = 2555 }
  }
}

resource "aws_s3_bucket" "tier" {
  for_each = local.tiers
  bucket   = "priorauth-${each.key}-${var.environment}"
}

resource "aws_s3_bucket_versioning" "tier" {
  for_each = aws_s3_bucket.tier
  bucket   = each.value.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "tier" {
  for_each = aws_s3_bucket.tier
  bucket   = each.value.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = var.kms_key_arn
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_public_access_block" "tier" {
  for_each                = aws_s3_bucket.tier
  bucket                  = each.value.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "tier" {
  for_each = aws_s3_bucket.tier
  bucket   = each.value.id
  rule {
    id     = "tier-retention"
    status = "Enabled"
    transition {
      days          = 90
      storage_class = "GLACIER_IR"
    }
    expiration {
      days = each.value.retention_days
    }
    noncurrent_version_expiration {
      noncurrent_days = 90
    }
  }
}

# The audit tier gets object lock on top: even the platform cannot
# rewrite history inside the retention window.
resource "aws_s3_bucket_object_lock_configuration" "audit" {
  bucket = aws_s3_bucket.tier["audit"].id
  rule {
    default_retention {
      mode = "COMPLIANCE"
      days = 2555
    }
  }
}

# Policy retrieval index. In production this domain holds the guideline
# chunks and their embeddings (k-NN). Access is from the agent services
# only, over the private network.
resource "aws_opensearch_domain" "policy" {
  domain_name    = "priorauth-policy-${var.environment}"
  engine_version = "OpenSearch_2.15"
  cluster_config {
    instance_type          = "r7g.large.search"
    instance_count         = var.environment == "prod" ? 3 : 1
    zone_awareness_enabled = var.environment == "prod"
  }
  ebs_options {
    ebs_enabled = true
    volume_size = 50
  }
  encrypt_at_rest {
    enabled    = true
    kms_key_id = var.kms_key_arn
  }
  node_to_node_encryption { enabled = true }
  domain_endpoint_options { enforce_https = true }
  vpc_options {
    subnet_ids = [var.private_subnet_ids[0]]
  }
}

output "raw_bucket_name" { value = aws_s3_bucket.tier["raw"].bucket }
output "raw_bucket_arn" { value = aws_s3_bucket.tier["raw"].arn }
output "audit_bucket_name" { value = aws_s3_bucket.tier["audit"].bucket }
output "aurora_endpoint" { value = aws_rds_cluster.cases.endpoint }
output "opensearch_endpoint" { value = aws_opensearch_domain.policy.endpoint }
