aws_region        = "us-east-1"
project           = "volunteer-next"
domain_name       = "volunteer.wildfireretreat.org"
route53_zone_name = "wildfireretreat.org"

# Versions
image_tag           = "latest"
lambda_architecture = "arm64"

# Sizing (Lambda memory in MB; CPU scales with it)
web_memory    = 1024 # account limit for now (see README)
worker_memory = 512

# EventBridge Scheduler expressions, in UTC. The mailer runs at :00 and :30 and
# the upload cleaner at 01:00, so they share Neon's 01:00 wake. Web also starts
# the mailer when it queues mail.
#
# AWS cron: six fields, all required. Day of month and day of week can't both
# be set; one must be ? ("no specific value").
# cron(m h dom mon dow y)
#      │ │ │   │   │   └── Year         (1970-2199)
#      │ │ │   │   └────── Day of week  (1-7, Sunday = 1, or SUN-SAT; L, #)
#      │ │ │   └────────── Month        (1-12, or JAN-DEC)
#      │ │ └────────────── Day of month (1-31; L, W)
#      │ └──────────────── Hour         (0-23)
#      └────────────────── Minute       (0-59)
# Wildcards: * any, ? none (dom or dow), , list, - range, / increment (0/30).
# https://docs.aws.amazon.com/scheduler/latest/UserGuide/schedule-types.html#cron-based

# Run every 30 minutes for the mailer and at 01:00am for the upload cleaner.
mailer_schedule         = "cron(0,30 * * * ? *)"
upload_cleaner_schedule = "cron(0 1 * * ? *)"

# Must be an address in the shared stack's ses_domain.
smtp_from   = "info@wildfireretreat.org"
ses_enabled = true

# Neon
neon_region                  = "aws-us-east-1"
migrate_reserved_concurrency = null
