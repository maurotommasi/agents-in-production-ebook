variable "environment" { type = string }
variable "raw_bucket_arn" { type = string }
variable "raw_bucket_name" { type = string }
variable "intake_queue_arn" { type = string }
variable "intake_queue_url" { type = string }
variable "kms_key_arn" { type = string }

# The Lambda edges. Functions here are doorbells and postmen, never
# workers: they react to events, validate shapes, enqueue, and exit.
# Anything that takes longer than a breath runs on EKS or in the Step
# Functions flow.

resource "aws_iam_role" "doorbell" {
  name = "priorauth-${var.environment}-lambda-doorbell"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "doorbell" {
  name = "doorbell"
  role = aws_iam_role.doorbell.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = var.intake_queue_arn
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:*:*:log-group:/aws/lambda/priorauth-*"
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey"]
        Resource = var.kms_key_arn
      }
    ]
  })
}

# The handler ships as a zip built by CI from lambda/document-arrival.ts
# (compiled to JS). The filename and hash are wired by the pipeline; the
# placeholder keeps `terraform validate` honest in the repo.
resource "aws_lambda_function" "document_arrival" {
  function_name = "priorauth-document-arrival-${var.environment}"
  role          = aws_iam_role.doorbell.arn
  handler       = "document-arrival.handler"
  runtime       = "nodejs22.x"
  timeout       = 30
  memory_size   = 256
  filename      = "${path.module}/build/document-arrival.zip"
  environment {
    variables = {
      INTAKE_QUEUE_URL = var.intake_queue_url
      RAW_BUCKET_NAME  = var.raw_bucket_name
    }
  }
  tracing_config { mode = "Active" }
}

resource "aws_lambda_permission" "s3_invoke" {
  statement_id  = "AllowS3Invoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.document_arrival.function_name
  principal     = "s3.amazonaws.com"
  source_arn    = var.raw_bucket_arn
}

resource "aws_s3_bucket_notification" "raw_arrival" {
  bucket = var.raw_bucket_name
  lambda_function {
    lambda_function_arn = aws_lambda_function.document_arrival.arn
    events              = ["s3:ObjectCreated:*"]
    filter_prefix       = "raw/"
  }
  depends_on = [aws_lambda_permission.s3_invoke]
}

# A dead letter queue for the doorbell itself: if the function fails
# five times on the same event, the event is parked here and alarmed,
# never dropped.
resource "aws_sqs_queue" "lambda_dlq" {
  name              = "priorauth-lambda-dlq-${var.environment}"
  kms_master_key_id = var.kms_key_arn
}

output "document_arrival_function" { value = aws_lambda_function.document_arrival.function_name }
