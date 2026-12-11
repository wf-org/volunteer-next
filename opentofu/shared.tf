# Outputs of stacks/000-shared. Read-only: nothing in this root can change shared resources.
data "terraform_remote_state" "shared" {
  backend = "s3"

  config = {
    bucket = var.state_bucket
    key    = var.shared_state_key
    region = var.aws_region
  }
}

locals {
  # ECR repositories and deploy role (stacks/000-shared/registries.tf)
  registry = data.terraform_remote_state.shared.outputs.app_registries["volunteer-next"]
}
