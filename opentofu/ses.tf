# SMTP credentials of this app for the SES domain of smtp_from. The domain
# identity belongs to the shared stack (stacks/000-shared, ses_domain); it is
# looked up here directly, so this root doesn't read the shared stack's state.
locals {
  ses_domain = split("@", var.smtp_from)[1]
}

# Fails the plan if the shared stack hasn't created the domain identity yet.
data "aws_sesv2_email_identity" "domain" {
  count = var.ses_enabled ? 1 : 0

  email_identity = local.ses_domain
}

# module "ses_smtp" {
#   source = "git::https://github.com/wf-org/infra.git//modules/ses-smtp-user?ref=main"
#   count  = var.ses_enabled ? 1 : 0

#   name       = local.identifier
#   ses_domain = data.aws_sesv2_email_identity.domain[0].email_identity
# }

# SMTP credentials for one app to send through the shared SES domain.

# data "aws_caller_identity" "current" {}
# data "aws_region" "current" {}

# output "smtp_host" {
#   description = "SES SMTP endpoint."
#   value       = "email-smtp.${data.aws_region.current.region}.amazonaws.com"
# }

# output "smtp_user" {
#   description = "SMTP username."
#   value       = aws_iam_access_key.this.id
# }

# output "smtp_password" {
#   description = "SMTP password."
#   value       = aws_iam_access_key.this.ses_smtp_password_v4
#   sensitive   = true
# }


resource "aws_iam_user" "this" {
  name                 = "${local.identifier}-ses-smtp"
  permissions_boundary = local.permissions_boundary_arn
}

data "aws_iam_policy_document" "this" {
  statement {
    actions = ["ses:SendRawEmail"]
    # In the SES sandbox, SES also authorizes against the recipient's verified
    # identity, so allow all identities; the FromAddress condition still limits
    # which addresses may send.
    resources = ["arn:aws:ses:${var.aws_region}:${data.aws_caller_identity.current.account_id}:identity/*"]

    condition {
      test     = "StringLike"
      variable = "ses:FromAddress"
      values   = ["*@${local.ses_domain}"]
    }
  }
}

resource "aws_iam_user_policy" "this" {
  name   = "ses-send"
  user   = aws_iam_user.this.name
  policy = data.aws_iam_policy_document.this.json
}

resource "aws_iam_access_key" "this" {
  user = aws_iam_user.this.name
}


# The SES connection details go to SSM Parameter Store (ssm.tf).

check "ses_domain_verified" {
  assert {
    condition     = !var.ses_enabled || try(data.aws_sesv2_email_identity.domain[0].verified_for_sending_status, false)
    error_message = "The SES domain of smtp_from is not verified yet, so SES will reject mail from it. Check its DKIM records in the shared stack's Route53 zone."
  }
}

# Inlined from module.ses_smtp (wf-org/infra//modules/ses-smtp-user).
moved {
  from = module.ses_smtp[0].aws_iam_user.this
  to   = aws_iam_user.this
}

moved {
  from = module.ses_smtp[0].aws_iam_user_policy.this
  to   = aws_iam_user_policy.this
}

moved {
  from = module.ses_smtp[0].aws_iam_access_key.this
  to   = aws_iam_access_key.this
}
