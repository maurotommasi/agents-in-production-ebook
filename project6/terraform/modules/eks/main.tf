variable "environment" { type = string }
variable "vpc_id" { type = string }
variable "private_subnet_ids" { type = list(string) }
variable "cluster_version" { type = string }
variable "kms_key_arn" { type = string }

# EKS in the private subnets, API endpoint private only. The reviewers
# reach the console through the internal ALB; nobody reaches the
# Kubernetes API from the internet.

resource "aws_eks_cluster" "this" {
  name     = "priorauth-${var.environment}"
  version  = var.cluster_version
  role_arn = aws_iam_role.cluster.arn
  vpc_config {
    subnet_ids              = var.private_subnet_ids
    endpoint_private_access = true
    endpoint_public_access  = false
  }
  enabled_cluster_log_types = ["api", "audit", "authenticator"]
  encryption_config {
    resources = ["secrets"]
    provider { key_arn = var.kms_key_arn }
  }
}

resource "aws_iam_role" "cluster" {
  name = "priorauth-${var.environment}-eks-cluster"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "eks.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "cluster" {
  role       = aws_iam_role.cluster.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEKSClusterPolicy"
}

resource "aws_eks_node_group" "agents" {
  cluster_name    = aws_eks_cluster.this.name
  node_group_name = "agents"
  node_role_arn   = aws_iam_role.node.arn
  subnet_ids      = var.private_subnet_ids
  instance_types  = ["m7g.large"]
  scaling_config {
    desired_size = var.environment == "prod" ? 3 : 2
    min_size     = 2
    max_size     = var.environment == "prod" ? 9 : 3
  }
  update_config { max_unavailable = 1 }
}

resource "aws_iam_role" "node" {
  name = "priorauth-${var.environment}-eks-node"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "node_worker" {
  role       = aws_iam_role.node.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEKSWorkerNodePolicy"
}

resource "aws_iam_role_policy_attachment" "node_cni" {
  role       = aws_iam_role.node.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEKS_CNI_Policy"
}

resource "aws_iam_role_policy_attachment" "node_ecr" {
  role       = aws_iam_role.node.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly"
}

# IRSA: the intake service account gets its own role, scoped to the
# intake queue and the raw bucket prefix. The clinical agent role is
# separate and cannot touch the raw tier. One workload, one role, one
# blast radius.
data "aws_iam_openid_connect_provider" "eks" {
  url = aws_eks_cluster.this.identity[0].oidc[0].issuer
}

resource "aws_iam_role" "intake" {
  name = "priorauth-${var.environment}-intake"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Principal = {
        Federated = data.aws_iam_openid_connect_provider.eks.arn
      }
      Action = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "${replace(aws_eks_cluster.this.identity[0].oidc[0].issuer, "https://", "")}:sub" = "system:serviceaccount:priorauth-${var.environment}:intake"
        }
      }
    }]
  })
}

output "cluster_name" { value = aws_eks_cluster.this.name }
output "intake_role_arn" { value = aws_iam_role.intake.arn }
