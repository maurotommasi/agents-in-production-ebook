output "eks_cluster_name" {
  value = module.eks.cluster_name
}

output "raw_bucket_name" {
  description = "Raw document tier. Writes arrive here; the Lambda doorbell listens here."
  value       = module.data.raw_bucket_name
}

output "audit_export_bucket_name" {
  value = module.data.audit_bucket_name
}

output "case_state_machine_arn" {
  value = module.messaging.state_machine_arn
}
