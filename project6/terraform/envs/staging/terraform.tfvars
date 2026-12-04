# Apply from terraform/ with:
#   terraform init -backend-config=envs/staging/backend.hcl
#   terraform apply -var-file=envs/staging/terraform.tfvars
environment         = "staging"
aws_region          = "us-east-1"
vpc_cidr            = "10.50.0.0/16"
eks_cluster_version = "1.30"
