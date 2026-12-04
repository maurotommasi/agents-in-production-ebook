terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.aws_region
  default_tags {
    tags = {
      Project     = "priorauth-platform"
      Environment = var.environment
      ManagedBy   = "terraform"
      DataClass   = "phi"
    }
  }
}

# Composition root: one module per layer. The root passes outputs down
# (network ids into the platform, KMS key arns into data and messaging)
# and nothing reaches sideways. If a layer needs a new input, the change
# is visible here, in review, which is the point of the layout.

module "network" {
  source      = "./modules/network"
  environment = var.environment
  cidr_block  = var.vpc_cidr
}

module "security" {
  source      = "./modules/security"
  environment = var.environment
}

module "data" {
  source            = "./modules/data"
  environment       = var.environment
  vpc_id            = module.network.vpc_id
  private_subnet_ids = module.network.private_subnet_ids
  kms_key_arn       = module.security.data_key_arn
}

module "eks" {
  source             = "./modules/eks"
  environment        = var.environment
  vpc_id             = module.network.vpc_id
  private_subnet_ids = module.network.private_subnet_ids
  cluster_version    = var.eks_cluster_version
  kms_key_arn        = module.security.data_key_arn
}

module "messaging" {
  source         = "./modules/messaging"
  environment    = var.environment
  kms_key_arn    = module.security.data_key_arn
  intake_role_arn = module.eks.intake_role_arn
}

module "lambda" {
  source          = "./modules/lambda"
  environment     = var.environment
  raw_bucket_arn  = module.data.raw_bucket_arn
  raw_bucket_name = module.data.raw_bucket_name
  intake_queue_arn = module.messaging.intake_queue_arn
  intake_queue_url = module.messaging.intake_queue_url
  kms_key_arn     = module.security.data_key_arn
}
