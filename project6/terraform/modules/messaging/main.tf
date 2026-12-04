variable "environment" { type = string }
variable "kms_key_arn" { type = string }
variable "intake_role_arn" { type = string }

# Messaging and orchestration. SQS carries the short, bursty work
# (document intake, notifications). Step Functions carries the long
# case flow, because a prior authorization case can wait days for a
# clinician or for records, and a state machine is the honest way to
# model waiting: the state is stored, the timers are the platform's
# problem, and every transition is in the execution history an auditor
# can replay.

resource "aws_sqs_queue" "intake_dlq" {
  name                      = "priorauth-intake-dlq-${var.environment}"
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = false
  kms_master_key_id         = var.kms_key_arn
}

resource "aws_sqs_queue" "intake" {
  name                       = "priorauth-intake-${var.environment}"
  visibility_timeout_seconds = 300
  message_retention_seconds  = 1209600
  kms_master_key_id          = var.kms_key_arn
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.intake_dlq.arn
    maxReceiveCount     = 5
  })
}

resource "aws_sqs_queue_policy" "intake" {
  queue_url = aws_sqs_queue.intake.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "IntakeServiceOnly"
      Effect    = "Allow"
      Principal = { AWS = var.intake_role_arn }
      Action    = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"]
      Resource  = aws_sqs_queue.intake.arn
    }]
  })
}

resource "aws_sqs_queue" "notify" {
  name              = "priorauth-notify-${var.environment}"
  kms_master_key_id = var.kms_key_arn
}

# EventBridge carries the scheduled and cross-service events: guideline
# reindex requests, audit export runs, and the daily SLA sweep that
# finds cases approaching their regulatory decision deadline.
resource "aws_cloudwatch_event_bus" "platform" {
  name = "priorauth-${var.environment}"
}

resource "aws_cloudwatch_event_rule" "sla_sweep" {
  name                = "priorauth-sla-sweep-${var.environment}"
  event_bus_name      = aws_cloudwatch_event_bus.platform.name
  schedule_expression = "rate(1 hour)"
  description         = "Hourly sweep for cases nearing their decision deadline"
}

resource "aws_iam_role" "states" {
  name = "priorauth-${var.environment}-states"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "states.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

# The case flow as a state machine. Human review is a task token wait:
# the execution pauses, the clinician works in the review console, and
# the console calls SendTaskSuccess to resume. Timeouts escalate to the
# SLA path instead of expiring silently.
resource "aws_sfn_state_machine" "case" {
  name     = "priorauth-case-${var.environment}"
  role_arn = aws_iam_role.states.arn
  type     = "STANDARD"
  definition = jsonencode({
    Comment = "Prior authorization case flow: intake to decision to notification"
    StartAt = "IntakeAndExtract"
    States = {
      IntakeAndExtract = {
        Type     = "Task"
        Resource = "arn:aws:states:::sqs:sendMessage.waitForTaskToken"
        Parameters = {
          QueueUrl       = aws_sqs_queue.intake.url
          "MessageBody"  = { "case.$" = "$", "taskToken.$" = "$$.Task.Token" }
        }
        TimeoutSeconds = 3600
        Next           = "RetrieveGuideline"
        Catch          = [{ ErrorEquals = ["States.Timeout"], Next = "EscalateSlaRisk" }]
      }
      RetrieveGuideline = {
        Type     = "Task"
        Resource = "arn:aws:states:::lambda:invoke"
        Parameters = {
          FunctionName = "priorauth-guideline-retrieval-${var.environment}"
          "Payload.$"  = "$"
        }
        Next = "LaneDecision"
      }
      LaneDecision = {
        Type = "Choice"
        Choices = [
          {
            Variable      = "$.lane"
            StringEquals  = "auto_approve"
            Next          = "ApproveAndNotify"
          },
          {
            Variable      = "$.lane"
            StringEquals  = "escalated_security"
            Next          = "SecurityReview"
          }
        ]
        Default = "ClinicianReview"
      }
      ClinicianReview = {
        Type     = "Task"
        Resource = "arn:aws:states:::sqs:sendMessage.waitForTaskToken"
        Parameters = {
          QueueUrl      = aws_sqs_queue.notify.url
          "MessageBody" = { "case.$" = "$", "taskToken.$" = "$$.Task.Token" }
        }
        TimeoutSeconds = 259200 # 72 hours: the regulatory clock, not a guess
        Next           = "ApproveAndNotify"
        Catch          = [{ ErrorEquals = ["States.Timeout"], Next = "EscalateSlaRisk" }]
      }
      SecurityReview = {
        Type = "Pass"
        Next = "ClinicianReview"
      }
      ApproveAndNotify = {
        Type = "Pass"
        Next = "WriteAuditExport"
      }
      EscalateSlaRisk = {
        Type = "Pass"
        Next = "ClinicianReview"
      }
      WriteAuditExport = {
        Type = "Pass"
        End  = true
      }
    }
  })
  logging_configuration {
    include_execution_data = true
    level                  = "ALL"
  }
  tracing_configuration { enabled = true }
}

output "intake_queue_arn" { value = aws_sqs_queue.intake.arn }
output "intake_queue_url" { value = aws_sqs_queue.intake.url }
output "notify_queue_arn" { value = aws_sqs_queue.notify.arn }
output "state_machine_arn" { value = aws_sfn_state_machine.case.arn }
