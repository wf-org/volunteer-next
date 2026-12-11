# volunteer-next

volunteer-next ([wf-org/volunteer-next](https://github.com/wf-org/volunteer-next)) on AWS Lambda, with its database on [Neon](https://neon.com). Of [`stacks/000-shared`](https://github.com/wf-org/infra/tree/main/stacks/000-shared) it uses only the SES domain: no VPC, ALB, ECS cluster or shared PostgreSQL.

- in [`stacks/000-shared/registries.tf`](https://github.com/wf-org/infra/blob/main/stacks/000-shared/registries.tf) ([`modules/app-registry`](https://github.com/wf-org/infra/tree/main/modules/app-registry)), applied first: four ECR repositories (app, `-mailer`, `-upload-cleaner`, `-migrations`) and the GitHub Actions deploy role (`app_registries.volunteer-next.deploy_role_arn`), which may push images, run `lambda:UpdateFunctionCode` and `lambda:UpdateFunctionConfiguration` on the functions, and invoke `migrate`
- **web**: the Next.js image as a Lambda function (`volunteer-next-web`), run through [Lambda Web Adapter](https://github.com/awslabs/aws-lambda-web-adapter), behind a function URL and this app's own CloudFront distribution, certificate and DNS records. Only `/_next/static/*` is cached.
- **mailer** and **upload-cleaner**: Lambda functions run hourly by EventBridge Scheduler, both at minute 0 (`mailer_schedule`, `upload_cleaner_schedule`). Web also starts the mailer (asynchronously, `MAILER_FUNCTION`) whenever it queues mail, so mail goes out right away and the hourly run only sweeps up leftovers and retries.
- a private S3 bucket for uploaded images (`uploads_bucket`)
- SES SMTP credentials for the shared domain ([`modules/ses-smtp-user`](https://github.com/wf-org/infra/tree/main/modules/ses-smtp-user))

Migrations are not run here: the deploy workflow runs the `migrations` image against Neon before it updates the functions.

## App changes this needs

The infrastructure assumes these changes in the volunteer-next repository. Without them the functions deploy but don't work.

1. **Web image runs on Lambda.** Add Lambda Web Adapter to the final stage of `Dockerfile`:
   ```dockerfile
   COPY --from=public.ecr.aws/awsguru/aws-lambda-adapter:0.9.1 /lambda-adapter /opt/extensions/lambda-adapter
   ```
   Set `AWS_LWA_PORT=3000` and `AWS_LWA_READINESS_CHECK_PATH=/api/ping` (in the Dockerfile or the deploy workflow's environment). Lambda's filesystem is read-only except `/tmp`, so anything Next.js writes at runtime (`.next/cache`) must go to `/tmp` or be turned off.
2. **Uploads in S3.** `src/lib/image.ts` and `src/app/api/image/[filename]/route.ts` read and write `uploads/` on disk. Change them to `PutObject`/`GetObject` on the bucket in `UPLOADS_BUCKET` (AWS SDK v3; the function's role has the permissions, no keys needed). Lambda limits request and response bodies to 6 MB, which caps upload size; for larger files, upload to S3 directly with a presigned URL.
3. **mailer and upload-cleaner are one-shot handlers.** Today `mailer/index.ts` and `upload-cleaner/index.ts` start a `node-cron` loop. Instead, export a handler that does one tick and returns, and build each image on the Lambda Node.js base image:
   ```dockerfile
   FROM public.ecr.aws/lambda/nodejs:22
   # ...copy the built code...
   CMD ["index.handler"]
   ```
   The upload cleaner lists and deletes objects in `UPLOADS_BUCKET` instead of `UPLOADS_DIR`. `CRON_SCHEDULE` is no longer set; the schedule lives in EventBridge Scheduler.

   The mailer handler should keep taking batches of `RATE_LIMIT` until the queue is empty or `context.getRemainingTimeInMillis()` is under ~30 seconds (the timeout is `mailer_timeout`, 10 minutes), so a large send doesn't trickle out at 100 an hour. Create the `Pool` outside the handler with `max: 1`.
4. **Start the mailer after queueing mail.** In `src/email/template/index.ts`, after `queueEmail(...)`, invoke the function named in `MAILER_FUNCTION` asynchronously and ignore errors (the hourly run catches anything missed):
   ```ts
   import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda';
   // ...
   if (process.env.MAILER_FUNCTION) {
     await new LambdaClient({})
       .send(new InvokeCommand({ FunctionName: process.env.MAILER_FUNCTION, InvocationType: 'Event' }))
       .catch((e) => console.error('Could not start mailer:', e));
   }
   ```
   For a bulk NotifyEmail, invoke once after the whole batch is queued, not per email. The web function's role may invoke the mailer.
5. **Deploy workflow.** The registry writes the names it needs as repository variables (`AWS_DEPLOY_ROLE_ARN`, `ECR_REPOSITORY_*`, `LAMBDA_FUNCTION_*`). After pushing images:
   ```bash
   # Migrations first: the migrate function runs Liquibase against Neon (POSTGRES_URL from SSM Parameter Store)
   aws lambda update-function-code --function-name "$LAMBDA_FUNCTION_MIGRATE" --image-uri <migrations repo>@<digest>
   aws lambda wait function-updated --function-name "$LAMBDA_FUNCTION_MIGRATE"
   aws lambda invoke --function-name "$LAMBDA_FUNCTION_MIGRATE" --cli-read-timeout 910 out.json
   # then each of web, mailer, upload-cleaner
   aws lambda update-function-code --function-name "$LAMBDA_FUNCTION_WEB" --image-uri <app repo>@<digest>
   aws lambda wait function-updated --function-name "$LAMBDA_FUNCTION_WEB"
   ```
   Check `out.json` and the `FunctionError` in the invoke output, and stop the deploy if the migration failed.

   **Environment.** OpenTofu sets only the variables that name AWS resources it creates, once, when it creates each function:

   | Function | Set by OpenTofu |
   |---|---|
   | web | `SSM_PARAMETER_PATH`, `UPLOADS_BUCKET`, `MAILER_FUNCTION` |
   | mailer | `SSM_PARAMETER_PATH`, `WEB_URL` and `MAILER_SECRET` (as `ssm:` references) |
   | upload-cleaner | `SSM_PARAMETER_PATH`, `UPLOADS_BUCKET` |
   | migrate | `SSM_PARAMETER_PATH` |

   The database and SMTP settings come from SSM Parameter Store ([Secrets](#secrets)). The workflow sets the remaining app settings (OAuth, pretix, Turnstile, ...) from repository variables; secrets never go in the environment. `update-function-configuration --environment` replaces the whole map, so merge over the current one to keep OpenTofu's values:
   ```bash
   CUR=$(aws lambda get-function-configuration --function-name "$LAMBDA_FUNCTION_WEB" --query 'Environment.Variables || `{}`')
   NEW=$(jq -cn --argjson cur "$CUR" --argjson app "$APP_ENV_JSON" '{Variables: ($cur + $app)}')
   aws lambda update-function-configuration --function-name "$LAMBDA_FUNCTION_WEB" --environment "$NEW"
   aws lambda wait function-updated --function-name "$LAMBDA_FUNCTION_WEB"
   ```

   OpenTofu ignores later `environment` changes. If it replaces a resource whose name is in the environment (bucket, mailer, SES user), update that function's variable by hand or recreate the function. The `migrations` image must run on Lambda: a handler (or Lambda Web Adapter-style wrapper) that runs `liquibase update` with the URL from `POSTGRES_URL` and fails the invocation when it fails. OpenTofu ignores later `image_uri` and `environment` changes, so deploys and `tofu apply` don't fight.

6. **Load secrets from SSM Parameter Store at cold start.** Every function gets `SSM_PARAMETER_PATH` (`/volunteer-next`) and may read the parameters under it. Before anything reads `process.env`, load them (AWS SDK v3, `@aws-sdk/client-ssm`):
   ```ts
   import { SSMClient, GetParametersByPathCommand } from '@aws-sdk/client-ssm';

   export async function loadSecrets() {
     const path = process.env.SSM_PARAMETER_PATH;
     if (!path) return; // local development: plain env
     const ssm = new SSMClient({});
     let NextToken: string | undefined;
     do {
       const page = await ssm.send(new GetParametersByPathCommand({ Path: path, WithDecryption: true, NextToken }));
       for (const p of page.Parameters ?? []) process.env[p.Name!.slice(path.length + 1)] ??= p.Value;
       NextToken = page.NextToken;
     } while (NextToken);
   }
   ```
   For mailer, upload-cleaner and migrate, `await loadSecrets()` at module scope (top-level await) or once in the handler, before creating the `Pool`. For web, start Next.js from a small entrypoint that awaits `loadSecrets()` and then imports the standalone `server.js`. One call per cold start; no SSM Parameter Store call per request.

## Secrets

Secrets and the database and SMTP connection details are parameters under `/volunteer-next/` in SSM Parameter Store (`ssm.tf`): secrets SecureString (AWS managed key `aws/ssm`), the rest String. The functions' roles may read that path and load all of it at cold start; their environment holds no secrets.

| Parameter | Type | Value |
|---|---|---|
| `BETTER_AUTH_SECRET` | SecureString | generated by OpenTofu |
| `BETTER_AUTH_URL` | String | `https://<domain_name>` |
| `POSTGRES_PASSWORD` | SecureString | Neon role password |
| `POSTGRES_URL` | SecureString | Neon direct (not pooled) URI, used by migrate |
| `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`, `POSTGRES_USER`, `PGSSLMODE` | String | Neon project (`require`) |
| `SMTP_USER`, `SMTP_PASSWORD` | SecureString | SES SMTP credentials |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM` | String | SES endpoint, `587`, `false`, `smtp_from` |

```bash
cp secrets.example.yaml secrets.enc.yaml
# fill in the values, then encrypt before committing
sops encrypt -i secrets.enc.yaml
sops secrets.enc.yaml   # later edits: decrypts to an editor, re-encrypts on save
```

Decrypting needs `kms:Decrypt` on the key: the apply roles have it (AdministratorAccess), the plan roles through bootstrap, people through their own IAM permissions.

Lambda keeps loaded values for the life of an instance; after changing one, run `aws lambda update-function-configuration` (any change, e.g. a description) or deploy, so new instances pick it up. The generated values are also in the OpenTofu state.

## Database (Neon)

This stack creates the Neon project (`neon.tf`): one branch, the `volunteer` database and the `volunteer` role, which owns it. Its connection details and password go to SSM Parameter Store ([Secrets](#secrets)).

- Export `NEON_API_KEY` (a Neon API key) before `tofu plan`/`apply`; see [Neon API key](#neon-api-key) for creating the first one. Set `neon_org_id` if the key can see more than one Neon organization.
- pg_cron: `neon.tf` sets `cron.database_name` on the compute through the Neon API (`curl`, `NEON_API_KEY`), since the provider can't. Migration v007 then creates the extension and its job.
- The migrate function's `POSTGRES_URL` (SSM Parameter Store) is the direct (not pooled) endpoint. Liquibase holds a session-level lock, which the pooler doesn't support.
- Changing `neon_pg_version`, `neon_region` or `neon_org_id` replaces the project, data included.
- The scheduled runs wake Neon once an hour (both at minute 0); mail started by web runs while web is already connected. Neon suspends after 5 idle minutes, so idle months use roughly 15–20 CU-hours. pg_cron jobs only run while the compute is awake, and missed runs are not caught up. v007's job is at `0 0 * * *`, the same minute the hourly runs wake Neon, so it can be skipped if the wake-up lands just after 00:00. Moving it to `2 0 * * *` (2 minutes past midnight, inside the 5-minute awake window) makes it reliable.

### Neon API key

The Neon provider authenticates with an API key, so the first key can't come from OpenTofu. Create it once with the [Neon CLI](https://neon.com/docs/reference/neon-cli), which logs in through the browser:

```bash
npm install -g neon             # the Neon CLI
neon login                      # opens the browser to authorize the CLI

# Find the organization ID (org-...) to put in neon_org_id
neon orgs list

# An organization key: can create and manage the projects in that organization
neon api-keys create --name volunteer-next-tofu --org-id org-example-12345678
```

The key is printed once and can't be shown again. Store it in a password manager, then export it where you run OpenTofu:

```bash
export NEON_API_KEY='napi_...'
```

- Keep it out of `*.auto.tfvars` (they are not gitignored) and out of the repository.
- Creating an organization key needs the organization admin role. Without an organization, drop `--org-id` for a personal key, which can manage all of your projects.
- For CI, once the project exists, a key limited to it can't create or delete other projects: `neon api-keys create --name volunteer-next-ci --project-id "$(tofu output -raw neon_project_id)"`. It can't create the project itself, so a replacement (see above) needs the organization key again.
- Revoke a key in the Neon Console (Settings → API keys) or with `neon api-keys revoke <id>` after `neon api-keys list`.

Reference: [Neon API keys](https://neon.com/docs/manage/api-keys).

## Usage

1. Request a higher Lambda concurrency quota for the account ([Service Quotas](https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html)). New accounts start at 5 concurrent executions in total, shared by all functions; at that limit, a few simultaneous page loads plus a mailer run get throttled. New accounts are also limited to 512 MB of memory per function, so `web_memory` is 512 for now; raise it (1024 gives Next.js twice the CPU) once AWS lifts the limit.
2. Apply `stacks/000-shared` (SES domain, DNS zone, and the image repositories and deploy role in `registries.tf`) and create the Neon database (see above).
3. Build and push the images for `linux/arm64` (with the app changes above), from the volunteer-next repository root. Lambda needs single-platform images, so pass `--provenance=false`:

   ```bash
   REPOS=$(tofu -chdir=<infra>/stacks/000-shared output -json app_registries | jq '."volunteer-next".ecr_repository_urls')
   repo() { echo "$REPOS" | jq -r ".\"$1\""; }
   aws ecr get-login-password | docker login --username AWS --password-stdin "$(repo app | cut -d/ -f1)"
   docker buildx build --platform linux/arm64 --provenance=false --push -t "$(repo app):latest" -f Dockerfile .
   docker buildx build --platform linux/arm64 --provenance=false --push -t "$(repo mailer):latest" -f mailer/docker/Dockerfile mailer
   docker buildx build --platform linux/arm64 --provenance=false --push -t "$(repo upload-cleaner):latest" -f upload-cleaner/docker/Dockerfile upload-cleaner
   docker buildx build --platform linux/arm64 --provenance=false --push -t "$(repo migrations):latest" -f db/liquibase/Dockerfile db
   ```

   `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is inlined at build time, so pass it to the app build if you use Turnstile.
4. Fill in `volunteer-next.auto.tfvars` (see the `.example`), then from `infra/`:

   ```bash
   tofu init -backend-config="bucket=wildfire-tfstate" -backend-config="region=us-east-1"
   tofu apply
   ```

   Register `<application_url>/api/auth/oauth2/callback/<OAUTH_PROVIDER_ID>` on the pretix SSO client.
5. Create `secrets.enc.yaml` ([Secrets](#secrets)) and apply again.
6. Run the deploy workflow: it sets the app's environment and runs the migrations.

## Notes

- Secrets are in SSM Parameter Store, not the Lambda environment, so `lambda:GetFunctionConfiguration` doesn't reveal them. Standard parameters and the `aws/ssm` key cost nothing; standard-throughput API calls are free.
- The function URL is public (auth `NONE`). CloudFront's Lambda origin access control would require browsers to sign POST and PUT bodies, which Next.js forms and server actions don't do. The URL serves the same app with the same login, but bypasses CloudFront.
- CloudFront sends the function URL's own `Host` (Lambda requires it) and adds `X-Forwarded-Host: <domain_name>`, which Next.js uses to check server action origins.
- Mailer runs can overlap (one started by web while the hourly run is going). The queue query locks rows with `FOR UPDATE SKIP LOCKED`, so no email is sent twice. Asynchronous runs are not retried by Lambda (`maximum_retry_attempts = 0`); failed sends are retried by the next run, up to `MAX_RETRIES` (3).
- Containers connect to Neon over TLS. node-postgres verifies the certificate (`PGSSLMODE=require`).
- Login and signup rate limiting is kept in memory per Lambda instance, so it is looser than on a single server.
