# volunteer-next's database: its own Neon project (one branch, one database,
# one role). The Neon provider reads the API key from NEON_API_KEY.

resource "neon_project" "this" {
  name                      = local.identifier
  org_id                    = var.neon_org_id
  region_id                 = var.neon_region
  pg_version                = var.neon_pg_version
  history_retention_seconds = var.neon_history_retention_seconds

  # Smallest compute; it scales to zero after Neon's default 5 idle minutes.
  autoscaling_limit_min_cu = var.neon_compute_cu
  autoscaling_limit_max_cu = var.neon_compute_cu

  branch {
    name          = "main"
    database_name = var.postgres_db_name
    role_name     = var.postgres_username
  }
}

# Migration v007 schedules a pg_cron job. Neon runs pg_cron in one database per
# compute (cron.database_name), set only through the API on the compute, which
# neon_project doesn't expose. The setting applies when the compute next
# starts; the restart is attempted for a running compute and may fail harmlessly
# when it is suspended. Needs curl and NEON_API_KEY where OpenTofu runs.
resource "terraform_data" "pg_cron_database" {
  triggers_replace = [neon_project.this.default_endpoint_id, var.postgres_db_name]

  provisioner "local-exec" {
    interpreter = ["/bin/sh", "-c"]
    command     = <<-EOT
      set -eu
      : "$${NEON_API_KEY:?NEON_API_KEY must be set}"
      base="https://console.neon.tech/api/v2/projects/$PROJECT_ID/endpoints/$ENDPOINT_ID"
      curl -fsS -X PATCH "$base" \
        -H "Authorization: Bearer $NEON_API_KEY" -H "Content-Type: application/json" \
        -d "{\"endpoint\":{\"settings\":{\"pg_settings\":{\"cron.database_name\":\"$DATABASE\"}}}}" >/dev/null
      curl -fsS -X POST "$base/restart" -H "Authorization: Bearer $NEON_API_KEY" >/dev/null \
        || echo "Compute not running; cron.database_name applies when it next starts."
    EOT

    environment = {
      PROJECT_ID  = neon_project.this.id
      ENDPOINT_ID = neon_project.this.default_endpoint_id
      DATABASE    = var.postgres_db_name
    }
  }
}
