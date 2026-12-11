variable "aws_region" {
  description = "AWS region for all resources. Must match the shared stack."
  type        = string
  default     = "us-east-1"
}

variable "project" {
  description = "Short project name used for resource naming."
  type        = string
  default     = "wildfire"
}

variable "domain_name" {
  description = "Public DNS name for the app, for example volunteer.example.com."
  type        = string
}

variable "route53_zone_name" {
  description = "Public Route53 hosted zone that contains domain_name (e.g. example.org)."
  type        = string
}

variable "cloudfront_price_class" {
  description = "CloudFront price class: which edge locations serve the site. PriceClass_100 (North America and Europe) is the cheapest."
  type        = string
  default     = "PriceClass_100"
}

variable "image_tag" {
  description = "Image tag to deploy from each ECR repository (app, mailer, upload-cleaner, migrations); the deploy workflow moves the functions on after creation."
  type        = string
}

variable "lambda_architecture" {
  description = "Lambda architecture (arm64 or x86_64). The images must be built for it."
  type        = string
  default     = "arm64"

  validation {
    condition     = contains(["arm64", "x86_64"], var.lambda_architecture)
    error_message = "lambda_architecture must be arm64 or x86_64."
  }
}

variable "web_memory" {
  description = "Memory in MB for the web function (CPU scales with it). New AWS accounts are limited to 512 until AWS raises the account's Lambda limits."
  type        = number
  default     = 1024
}

variable "web_timeout" {
  description = "Timeout in seconds for a web request (also CloudFront's origin read timeout, at most 60 without a quota increase)."
  type        = number
  default     = 30
}

variable "worker_memory" {
  description = "Memory in MB for the mailer and upload-cleaner functions."
  type        = number
  default     = 512
}

variable "mailer_schedule" {
  description = "EventBridge Scheduler expression for the mailer's sweep. Web also starts the mailer whenever it queues mail, so this only catches leftovers and retries. Same minute as upload_cleaner_schedule, so Neon wakes once."
  type        = string
  default     = "cron(0 * * * ? *)"
}

variable "mailer_timeout" {
  description = "Timeout in seconds for a mailer run. The mailer sends one email at a time, so allow for the largest queue it should empty in one run."
  type        = number
  default     = 600
}

variable "upload_cleaner_schedule" {
  description = "EventBridge Scheduler expression for the upload cleaner."
  type        = string
  default     = "cron(0 * * * ? *)"
}

variable "migrate_memory" {
  description = "Memory in MB for the migrate function (Liquibase)."
  type        = number
  default     = 256
}

variable "migrate_reserved_concurrency" {
  description = "Reserved concurrency for the migrate function, so only one migration runs at a time. Reserving needs at least 10 unreserved executions left in the account; new accounts (5 in total) must raise the Lambda concurrency quota first, or set null until then."
  type        = number
  default     = 1
}

variable "log_retention_days" {
  description = "CloudWatch log retention in days."
  type        = number
  default     = 14
}

variable "postgres_db_name" {
  description = "Database created in the Neon project."
  type        = string
  default     = "volunteer"
}

variable "postgres_username" {
  description = "Neon role created in the project; owns the database, runs the migrations and is what the app connects as."
  type        = string
  default     = "volunteer"
}

variable "neon_org_id" {
  description = "Neon organization to create the project in (org-...). Required by Neon unless the API key belongs to a single organization."
  type        = string
  default     = null
}

variable "neon_region" {
  description = "Neon region; the same AWS region as the functions keeps latency low."
  type        = string
  default     = "aws-us-east-1"
}

variable "neon_pg_version" {
  description = "PostgreSQL major version of the Neon project. Changing it replaces the project (and its data)."
  type        = number
  default     = 17
}

variable "neon_compute_cu" {
  description = "Compute size in CU (0.25 CU = 1 GB RAM), used as both autoscaling minimum and maximum."
  type        = number
  default     = 0.25
}

variable "neon_history_retention_seconds" {
  description = "Point-in-time restore window in seconds. The Free plan allows up to 6 hours (21600); paid plans allow more."
  type        = number
  default     = 21600
}

variable "smtp_from" {
  description = "From address the app sends mail as (SMTP_FROM in SSM Parameter Store). With ses_enabled, its domain must be an SES identity (the shared stack's ses_domain); this stack creates SMTP credentials for it."
  type        = string
}

variable "ses_enabled" {
  description = "Create SMTP credentials for the SES domain of smtp_from and store the SMTP_* settings in SSM Parameter Store."
  type        = bool
  default     = true
}

variable "state_bucket" {
  description = "S3 bucket holding the OpenTofu state (the bucket stacks/000-shared uses)."
  type        = string
  default     = "wildfire-tfstate"
}

variable "shared_state_key" {
  description = "State key of stacks/000-shared."
  type        = string
  default     = "shared/terraform.tfstate"
}

variable "tags" {
  description = "Additional tags applied to resources."
  type        = map(string)
  default     = {}
}

variable "shared_ssm_parameter_path" {
  description = "SSM path of the shared stack's parameters (stacks/000-shared ssm_parameter_path). The functions get it as SHARED_SSM_PARAMETER_PATH and may read everything under it."
  type        = string
  default     = "/wildfire/shared"
}

variable "github_repository" {
  description = "App repository (owner/name) whose deploy workflow reads this stack's GitHub Actions variables (github.tf)."
  type        = string
  default     = "wf-org/volunteer-next"
}

variable "github_actions_variables_enabled" {
  description = "Write MAILER_FUNCTION and WEB_URL as GitHub Actions variables in github_repository. Needs a GitHub token with admin on that repository."
  type        = bool
  default     = true
}

