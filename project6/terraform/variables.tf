variable "aws_region" {
  description = "Region for the platform. Pinned per environment; PHI data residency is a contract term, not a default."
  type        = string
  default     = "us-east-1"
}

variable "environment" {
  description = "staging or prod. Drives naming, sizing and retention."
  type        = string
  validation {
    condition     = contains(["staging", "prod"], var.environment)
    error_message = "environment must be staging or prod"
  }
}

variable "vpc_cidr" {
  description = "VPC CIDR. Non-overlapping per environment so the two can be peered to a shared services VPC later."
  type        = string
  default     = "10.40.0.0/16"
}

variable "eks_cluster_version" {
  description = "EKS Kubernetes version. Upgraded in staging for two weeks before prod, always."
  type        = string
  default     = "1.30"
}
