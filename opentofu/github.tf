# Values for the deploy workflow to put in web's environment. It replaces the
# whole environment, and the function's is set only at creation (main.tf), so
# the workflow reads these instead of relying on what this stack set.

locals {
  github_actions_variables = {
    MAILER_FUNCTION = aws_lambda_function.this["mailer"].function_name
    WEB_URL         = local.site_url
  }
}

resource "github_actions_variable" "this" {
  for_each = var.github_actions_variables_enabled ? local.github_actions_variables : {}

  repository    = split("/", var.github_repository)[1]
  variable_name = each.key
  value         = each.value
}
