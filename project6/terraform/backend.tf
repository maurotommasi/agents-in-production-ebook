# Backend: remote state in S3 with DynamoDB locking.
# State is per environment: each env directory (envs/staging, envs/prod)
# has its own backend.hcl, so staging and prod state can never collide.
# The state bucket itself is created once, by hand, before the first
# apply, and is versioned and KMS encrypted (see the runbook in the
# chapter, section P6.4).

terraform {
  backend "s3" {
    # bucket, key and dynamodb_table come from envs/<env>/backend.hcl
    encrypt = true
  }
}
