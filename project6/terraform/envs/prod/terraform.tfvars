# Apply from terraform/ with:
#   terraform init -backend-config=envs/prod/backend.hcl
#   terraform apply -var-file=envs/prod/terraform.tfvars
environment         = "prod"
aws_region          = "us-east-1"
vpc_cidr            = "10.40.0.0/16"
eks_cluster_version = "1.30"
