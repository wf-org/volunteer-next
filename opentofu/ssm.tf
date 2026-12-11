# The app's secrets and its database (Neon) and mail (SES) connection details,
# as parameters under /<identifier>/: secrets SecureString (AWS managed key,
# aws/ssm), the rest String. The functions get only the path
# (SSM_PARAMETER_PATH) and load every parameter under it at cold start.

locals {
  ssm_path = "/${local.identifier}"

  generated_secrets = merge(
    {
      BETTER_AUTH_SECRET = random_password.better_auth.result
      POSTGRES_PASSWORD  = neon_project.this.database_password
      # Neon's direct (not pooled) endpoint, for migrate (Liquibase's lock)
      POSTGRES_URL = neon_project.this.connection_uri
    },
    var.ses_enabled ? {
      # An access key ID, kept with the secrets
      SMTP_USER     = aws_iam_access_key.this.id
      SMTP_PASSWORD = aws_iam_access_key.this.ses_smtp_password_v4
    } : {},
  )

  connection_details = merge(
    {
      BETTER_AUTH_URL = local.site_url
      WEB_URL         = local.site_url

      # Web invokes it asynchronously after queueing mail (main.tf)
      MAILER_FUNCTION = local.mailer_function_name

      POSTGRES_HOST = neon_project.this.database_host
      POSTGRES_PORT = "5432"
      POSTGRES_DB   = neon_project.this.database_name
      POSTGRES_USER = neon_project.this.database_user
      # node-postgres verifies Neon's (public CA) certificate
      PGSSLMODE = "require"

      # Also set directly on web and upload-cleaner (main.tf)
      UPLOADS_BUCKET = aws_s3_bucket.uploads.id
    },
    var.ses_enabled ? {
      SMTP_HOST   = "email-smtp.${var.aws_region}.amazonaws.com"
      SMTP_PORT   = "587" # STARTTLS
      SMTP_SECURE = "false"
      SMTP_FROM   = var.smtp_from
    } : {},
  )
}

resource "random_password" "better_auth" {
  length  = 48
  special = false
}

# Values are also in the OpenTofu state.
resource "aws_ssm_parameter" "generated" {
  for_each = nonsensitive(toset(keys(local.generated_secrets)))

  name        = "${local.ssm_path}/${each.key}"
  description = "${each.key} of ${local.identifier} (OpenTofu)"
  type        = "SecureString"
  value       = local.generated_secrets[each.key]
}

resource "aws_ssm_parameter" "connection" {
  for_each = toset(keys(local.connection_details))

  name        = "${local.ssm_path}/${each.key}"
  description = "${each.key} of ${local.identifier} (OpenTofu)"
  type        = "String"
  value       = local.connection_details[each.key]
}
