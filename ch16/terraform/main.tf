# Platform foundations for the AI workloads in this chapter.
# Terraform owns accounts, buckets, registries and roles, which change
# rarely. It does not deploy prompts or models. Those move faster than
# infrastructure and ship through their own pipelines.
terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}
variable "aws_region" { default = "us-west-2" }
variable "project" { default = "support-agent" }
variable "environment" { default = "production" }
variable "aws_account_id" {
  description = "Account that hosts the GitHub Actions OIDC provider."
}
provider "aws" { region = var.aws_region }
locals { name_prefix = "${var.project}-${var.environment}" }

# Eval reports and golden set snapshots. Versioning stays on, so a report
# from three months ago can still be fetched when a drift argument starts.
resource "aws_s3_bucket" "eval_artifacts" {
  bucket = "${local.name_prefix}-eval-artifacts"
}
resource "aws_s3_bucket_versioning" "eval_artifacts" {
  bucket = aws_s3_bucket.eval_artifacts.id
  versioning_configuration { status = "Enabled" }
}
resource "aws_s3_bucket_server_side_encryption_configuration" "eval_artifacts" {
  bucket = aws_s3_bucket.eval_artifacts.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

# Registry for the agent runtime image. The code pipeline pushes here.
# Prompt and model changes never rebuild this image.
resource "aws_ecr_repository" "agent_runtime" {
  name                 = "${local.name_prefix}-runtime"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration { scan_on_push = true }
}

# Role the GitHub Actions pipelines assume through OIDC. No long lived
# access keys exist for this role, and the policy is scoped to the two
# resources the pipelines actually touch.
resource "aws_iam_role" "pipeline" {
  name = "${local.name_prefix}-pipeline"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = "arn:aws:iam::${var.aws_account_id}:oidc-provider/token.actions.githubusercontent.com" }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringLike = { "token.actions.githubusercontent.com:sub" = "repo:example/${var.project}:*" }
      }
    }]
  })
}
resource "aws_iam_role_policy" "pipeline" {
  name = "pipeline"
  role = aws_iam_role.pipeline.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "EvalArtifacts"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:ListBucket"]
        Resource = [aws_s3_bucket.eval_artifacts.arn, "${aws_s3_bucket.eval_artifacts.arn}/*"]
      },
      {
        Sid      = "PushRuntimeImage"
        Effect   = "Allow"
        Action   = ["ecr:GetAuthorizationToken", "ecr:BatchCheckLayerAvailability", "ecr:PutImage", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload"]
        Resource = aws_ecr_repository.agent_runtime.arn
      },
    ]
  })
}
output "eval_artifacts_bucket" { value = aws_s3_bucket.eval_artifacts.bucket }
output "agent_runtime_repository_url" { value = aws_ecr_repository.agent_runtime.repository_url }
output "pipeline_role_arn" { value = aws_iam_role.pipeline.arn }
