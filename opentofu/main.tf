# volunteer-next (Next.js) on AWS Lambda, with its database on Neon (neon.tf).
#
# - web: the Next.js image with Lambda Web Adapter, behind a Lambda function
#   URL and this app's own CloudFront distribution
# - mailer, upload-cleaner: one-shot Lambdas run by EventBridge Scheduler;
#   web also starts the mailer right after queueing mail
# - uploads: a private S3 bucket
# - migrate: a Lambda the deploy workflow invokes (Liquibase against Neon's
#   direct endpoint) before it updates the other functions
#
# OpenTofu sets only the environment variables that name AWS resources it
# creates; the app repository's deploy workflow sets the rest. Secrets are in
# SSM Parameter Store (ssm.tf), which the functions read at cold start.
#
# Of the shared stack it uses only the SES domain (looked up in ses.tf); no VPC,
# ALB or ECS.

locals {
  identifier = substr(lower(replace(replace(replace(var.project, "_", "-"), " ", "-"), ".", "-")), 0, 32)

  site_url = "https://${var.domain_name}"

  # The repositories are in stacks/000-shared (registries.tf).
  image = { for k, url in local.registry.ecr_repository_urls : k => "${url}:${var.image_tag}" }

  mailer_function_name = "${local.identifier}-mailer"

  # The environment holds only values of AWS resources this stack creates; the
  # app repository's deploy workflow sets everything else (database, app
  # config, secrets), merged over these. See README.
  functions = {
    web = {
      image   = local.image["app"]
      memory  = var.web_memory
      timeout = var.web_timeout
      environment = {
        SSM_PARAMETER_PATH        = local.ssm_path
        SHARED_SSM_PARAMETER_PATH = var.shared_ssm_parameter_path
        # Invoked asynchronously after queueing mail, so it goes out right
        # away; the scheduled run only sweeps up what's left (or failed).
        MAILER_FUNCTION = local.mailer_function_name
        UPLOADS_BUCKET  = aws_s3_bucket.uploads.id
      }
      reserved = null
    }
    mailer = {
      image   = local.image["mailer"]
      memory  = var.worker_memory
      timeout = var.mailer_timeout
      environment = {
        SSM_PARAMETER_PATH        = local.ssm_path
        SHARED_SSM_PARAMETER_PATH = var.shared_ssm_parameter_path
        # The mailer renders deferred email by calling web's
        # /api/email/render with MAILER_SECRET. The mailer resolves ssm:
        # references at cold start. The deploy workflow writes MAILER_SECRET
        # to SSM from the app repo's env.secrets, so OpenTofu doesn't
        # create that parameter.
        WEB_URL       = "ssm:${aws_ssm_parameter.connection["WEB_URL"].name}"
        MAILER_SECRET = "ssm:${local.ssm_path}/MAILER_SECRET"
      }
      reserved = null
    }
    upload-cleaner = {
      image   = local.image["upload-cleaner"]
      memory  = var.worker_memory
      timeout = 300
      environment = {
        SSM_PARAMETER_PATH        = local.ssm_path
        SHARED_SSM_PARAMETER_PATH = var.shared_ssm_parameter_path
        UPLOADS_BUCKET            = aws_s3_bucket.uploads.id
      }
      reserved = null
    }
    # Runs pending Liquibase changesets, invoked by the deploy workflow before
    # it updates the other functions. One run at a time; Liquibase's lock
    # table guards the rest.
    migrate = {
      image   = local.image["migrations"]
      memory  = var.migrate_memory
      timeout = 900
      environment = {
        SSM_PARAMETER_PATH        = local.ssm_path
        SHARED_SSM_PARAMETER_PATH = var.shared_ssm_parameter_path
      }
      reserved = var.migrate_reserved_concurrency
    }
  }

  schedules = {
    mailer         = var.mailer_schedule
    upload-cleaner = var.upload_cleaner_schedule
  }
}

data "aws_caller_identity" "current" {}

# ---------------------------------------------------------------------------
# Uploads
# ---------------------------------------------------------------------------

resource "aws_s3_bucket" "uploads" {
  bucket_prefix = "${local.identifier}-uploads-"
}

resource "aws_s3_bucket_server_side_encryption_configuration" "uploads" {
  bucket = aws_s3_bucket.uploads.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "uploads" {
  bucket                  = aws_s3_bucket.uploads.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

data "aws_iam_policy_document" "uploads_tls" {
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.uploads.arn, "${aws_s3_bucket.uploads.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "uploads" {
  bucket = aws_s3_bucket.uploads.id
  policy = data.aws_iam_policy_document.uploads_tls.json

  depends_on = [aws_s3_bucket_public_access_block.uploads]
}

# ---------------------------------------------------------------------------
# Functions
# ---------------------------------------------------------------------------

resource "aws_cloudwatch_log_group" "function" {
  for_each = local.functions

  name              = "/aws/lambda/${local.identifier}-${each.key}"
  retention_in_days = var.log_retention_days
}

data "aws_iam_policy_document" "lambda_assume_role" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "function" {
  for_each = local.functions

  name                 = "${local.identifier}-${each.key}"
  assume_role_policy   = data.aws_iam_policy_document.lambda_assume_role.json
  permissions_boundary = local.permissions_boundary_arn
}

data "aws_iam_policy_document" "function" {
  for_each = local.functions

  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.function[each.key].arn}:*"]
  }

  # Every function loads the app's secrets at cold start. The aws/ssm key's
  # policy allows decryption through SSM Parameter Store, so no KMS grant.
  statement {
    actions   = ["ssm:GetParametersByPath"]
    resources = ["arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter${local.ssm_path}"]
  }

  statement {
    actions   = ["ssm:GetParameter", "ssm:GetParameters"]
    resources = ["arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter${local.ssm_path}/*"]
  }

  # The shared stack's values (stacks/000-shared/ssm.tf), under
  # SHARED_SSM_PARAMETER_PATH, for the app to load next to its own.
  statement {
    actions   = ["ssm:GetParametersByPath"]
    resources = ["arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter${var.shared_ssm_parameter_path}"]
  }

  statement {
    actions   = ["ssm:GetParameter", "ssm:GetParameters"]
    resources = ["arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter${var.shared_ssm_parameter_path}/*"]
  }

  # web reads and writes uploads; upload-cleaner lists and deletes them.
  dynamic "statement" {
    for_each = each.key == "web" ? [1] : []

    content {
      actions   = ["s3:GetObject", "s3:PutObject"]
      resources = ["${aws_s3_bucket.uploads.arn}/*"]
    }
  }

  # web starts the mailer after queueing mail. The ARN is built from the name:
  # referencing the function here would be a dependency cycle.
  dynamic "statement" {
    for_each = each.key == "web" ? [1] : []

    content {
      actions   = ["lambda:InvokeFunction"]
      resources = ["arn:aws:lambda:${var.aws_region}:${data.aws_caller_identity.current.account_id}:function:${local.mailer_function_name}"]
    }
  }

  dynamic "statement" {
    for_each = each.key == "upload-cleaner" ? [1] : []

    content {
      actions   = ["s3:ListBucket"]
      resources = [aws_s3_bucket.uploads.arn]
    }
  }

  dynamic "statement" {
    for_each = each.key == "upload-cleaner" ? [1] : []

    content {
      actions   = ["s3:DeleteObject"]
      resources = ["${aws_s3_bucket.uploads.arn}/*"]
    }
  }
}

resource "aws_iam_role_policy" "function" {
  for_each = local.functions

  name   = "function"
  role   = aws_iam_role.function[each.key].id
  policy = data.aws_iam_policy_document.function[each.key].json
}

resource "aws_lambda_function" "this" {
  for_each = local.functions

  function_name = "${local.identifier}-${each.key}"
  role          = aws_iam_role.function[each.key].arn
  package_type  = "Image"
  image_uri     = each.value.image
  architectures = [var.lambda_architecture]
  memory_size   = each.value.memory
  timeout       = each.value.timeout

  # null leaves the function on the account's unreserved pool
  reserved_concurrent_executions = each.value.reserved

  # Set at creation only; see local.functions.
  dynamic "environment" {
    for_each = length(each.value.environment) > 0 ? [1] : []

    content {
      variables = each.value.environment
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.function[each.key].name
  }

  lifecycle {
    # The deploy workflow points the functions at new image digests and sets
    # the app's environment.
    ignore_changes = [image_uri, environment]
  }

  depends_on = [aws_iam_role_policy.function]
}

# Mailer runs started by web are asynchronous. Lambda would retry a failed one
# twice; the scheduled run already picks up whatever is left, so don't.
resource "aws_lambda_function_event_invoke_config" "mailer" {
  function_name          = aws_lambda_function.this["mailer"].function_name
  maximum_retry_attempts = 0
}

# ---------------------------------------------------------------------------
# Web: function URL behind CloudFront
# ---------------------------------------------------------------------------

# Public (auth NONE): CloudFront's Lambda origin access control would require
# browsers to sign POST/PUT bodies, which Next.js forms and server actions
# don't. The URL itself is reachable without CloudFront, but serves the same
# app with the same auth.
resource "aws_lambda_function_url" "web" {
  function_name      = aws_lambda_function.this["web"].function_name
  authorization_type = "NONE"
  invoke_mode        = "BUFFERED"
}

# A public function URL needs both permissions; the second only allows
# invocations that come through the URL.
resource "aws_lambda_permission" "web_url" {
  statement_id           = "FunctionURLAllowPublicAccess"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.this["web"].function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}

resource "aws_lambda_permission" "web_invoke_via_url" {
  statement_id             = "FunctionURLAllowInvokeAction"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.this["web"].function_name
  principal                = "*"
  invoked_via_function_url = true
}

data "aws_route53_zone" "this" {
  name         = var.route53_zone_name
  private_zone = false
}

# The zone's apex only allows Let's Encrypt (CAA). A CAA record on this name
# takes precedence over the apex's, so it allows Amazon (ACM) here without
# changing what the rest of the domain allows.
resource "aws_route53_record" "caa" {
  zone_id = data.aws_route53_zone.this.zone_id
  name    = var.domain_name
  type    = "CAA"
  ttl     = 300
  records = ["0 issue \"amazon.com\""]
}

resource "aws_acm_certificate" "web" {
  domain_name       = var.domain_name
  validation_method = "DNS"

  # ACM checks CAA when it issues; the record must exist first.
  depends_on = [aws_route53_record.caa]

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "cert_validation" {
  for_each = {
    for dvo in aws_acm_certificate.web.domain_validation_options : dvo.domain_name => {
      name   = dvo.resource_record_name
      record = dvo.resource_record_value
      type   = dvo.resource_record_type
    }
  }

  zone_id = data.aws_route53_zone.this.zone_id
  name    = each.value.name
  type    = each.value.type
  ttl     = 60
  records = [each.value.record]
}

resource "aws_acm_certificate_validation" "web" {
  certificate_arn         = aws_acm_certificate.web.arn
  validation_record_fqdns = [for record in aws_route53_record.cert_validation : record.fqdn]
}

data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

# The function URL only answers to its own hostname, so the viewer's Host is
# not forwarded; X-Forwarded-Host (below) carries the site's domain instead.
data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

resource "aws_cloudfront_distribution" "web" {
  enabled         = true
  comment         = "${local.identifier} ${var.domain_name}"
  aliases         = [var.domain_name]
  price_class     = var.cloudfront_price_class
  http_version    = "http2and3"
  is_ipv6_enabled = true

  origin {
    origin_id   = "lambda"
    domain_name = trimsuffix(trimprefix(aws_lambda_function_url.web.function_url, "https://"), "/")

    # Next.js checks server action requests' Origin against this host.
    custom_header {
      name  = "X-Forwarded-Host"
      value = var.domain_name
    }

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
      origin_read_timeout    = var.web_timeout
    }
  }

  # App pages are per user, so nothing is cached by default
  default_cache_behavior {
    target_origin_id         = "lambda"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods           = ["GET", "HEAD"]
    compress                 = true
    cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
  }

  # Content-hashed file names
  ordered_cache_behavior {
    path_pattern             = "/_next/static/*"
    target_origin_id         = "lambda"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD", "OPTIONS"]
    cached_methods           = ["GET", "HEAD"]
    compress                 = true
    cache_policy_id          = data.aws_cloudfront_cache_policy.optimized.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.web.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  lifecycle {
    precondition {
      condition     = var.aws_region == "us-east-1"
      error_message = "CloudFront only uses ACM certificates from us-east-1, so aws_region must be us-east-1."
    }
  }
}

resource "aws_route53_record" "web" {
  for_each = toset(["A", "AAAA"])

  zone_id = data.aws_route53_zone.this.zone_id
  name    = var.domain_name
  type    = each.value

  alias {
    name                   = aws_cloudfront_distribution.web.domain_name
    zone_id                = aws_cloudfront_distribution.web.hosted_zone_id
    evaluate_target_health = false
  }
}

# ---------------------------------------------------------------------------
# Schedules: mailer and upload-cleaner
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "scheduler_assume_role" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "scheduler" {
  name                 = "${local.identifier}-scheduler"
  assume_role_policy   = data.aws_iam_policy_document.scheduler_assume_role.json
  permissions_boundary = local.permissions_boundary_arn
}

data "aws_iam_policy_document" "scheduler" {
  statement {
    actions   = ["lambda:InvokeFunction"]
    resources = [for k in keys(local.schedules) : aws_lambda_function.this[k].arn]
  }
}

resource "aws_iam_role_policy" "scheduler" {
  name   = "invoke"
  role   = aws_iam_role.scheduler.id
  policy = data.aws_iam_policy_document.scheduler.json
}

resource "aws_scheduler_schedule" "this" {
  for_each = local.schedules

  name                = "${local.identifier}-${each.key}"
  schedule_expression = each.value

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.this[each.key].arn
    role_arn = aws_iam_role.scheduler.arn

    # A missed tick is picked up by the next one; don't pile up retries.
    retry_policy {
      maximum_retry_attempts = 0
    }
  }
}
