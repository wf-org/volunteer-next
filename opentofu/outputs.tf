output "application_url" {
  description = "Public URL for the deployment."
  value       = local.site_url
}

output "cloudfront_domain_name" {
  description = "CloudFront domain name the site's DNS records point to."
  value       = aws_cloudfront_distribution.web.domain_name
}

output "function_names" {
  description = "Lambda function per component (web, mailer, upload-cleaner), for the deploy workflow."
  value       = { for k, f in aws_lambda_function.this : k => f.function_name }
}

output "web_function_url" {
  description = "Function URL of the web Lambda (CloudFront's origin)."
  value       = aws_lambda_function_url.web.function_url
}

output "uploads_bucket" {
  description = "S3 bucket holding uploaded images (UPLOADS_BUCKET)."
  value       = aws_s3_bucket.uploads.id
}

output "postgres_endpoint" {
  description = "Neon host (direct, not pooled) volunteer-next connects to."
  value       = neon_project.this.database_host
}

output "neon_project_id" {
  description = "Neon project ID."
  value       = neon_project.this.id
}

output "postgres_connection_uri" {
  description = "Direct (not pooled) connection URI; also in SSM Parameter Store as POSTGRES_URL, which the migrate function uses."
  value       = neon_project.this.connection_uri
  sensitive   = true
}

output "ssm_parameter_path" {
  description = "SSM Parameter Store path holding the app's secrets (SecureString), which the functions load at cold start."
  value       = local.ssm_path
}

