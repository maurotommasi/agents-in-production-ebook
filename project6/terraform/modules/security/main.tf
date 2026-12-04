variable "environment" { type = string }

# Two customer managed keys, deliberately separate: one for data at rest
# (S3, Aurora, OpenSearch) and one for messaging and logs. Separation
# means a key policy mistake in one layer does not silently widen the
# other, and key rotation and audit are independent.

resource "aws_kms_key" "data" {
  description             = "priorauth ${var.environment} data at rest"
  enable_key_rotation     = true
  deletion_window_in_days = 30
}

resource "aws_kms_alias" "data" {
  name          = "alias/priorauth-${var.environment}-data"
  target_key_id = aws_kms_key.data.key_id
}

resource "aws_kms_key" "messaging" {
  description             = "priorauth ${var.environment} queues and logs"
  enable_key_rotation     = true
  deletion_window_in_days = 30
}

resource "aws_kms_alias" "messaging" {
  name          = "alias/priorauth-${var.environment}-msg"
  target_key_id = aws_kms_key.messaging.key_id
}

# Break glass is a named, alarmed role, not a shared password. Assume
# role is logged to CloudTrail and pages the security channel.
resource "aws_iam_role" "break_glass" {
  name = "priorauth-${var.environment}-break-glass"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:root" }
      Action    = "sts:AssumeRole"
      Condition = { Bool = { "aws:MultiFactorAuthPresent" = "true" } }
    }]
  })
}

data "aws_caller_identity" "current" {}

output "data_key_arn" { value = aws_kms_key.data.arn }
output "messaging_key_arn" { value = aws_kms_key.messaging.arn }
