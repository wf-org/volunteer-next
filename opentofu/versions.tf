terraform {
  required_version = ">= 1.12.0"
  backend "s3" {
    key          = "apps/${var.project}/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
    bucket       = var.state_bucket
    region       = var.aws_region
  }

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }

    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }

    neon = {
      source  = "kislerdm/neon"
      version = "~> 0.18"
    }

    github = {
      source  = "integrations/github"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = merge(
      {
        Environment = "prod"
        Project     = var.project
        Stack       = "app"
        ManagedBy   = "opentofu"
        Repo        = "wf-org/volunteer-next"
      },
      var.tags,
    )
  }
}

# Reads the API key from NEON_API_KEY.
provider "neon" {}

# Writes GitHub Actions variables into the app's repository (github.tf).
# Auth: GITHUB_TOKEN (e.g. `export GITHUB_TOKEN=$(gh auth token)`), with admin
# on github_repository.
provider "github" {
  owner = split("/", var.github_repository)[0]
}
