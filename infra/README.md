# Infrastructure (AWS CDK)

Everything that runs Publinn on AWS, written in TypeScript with the AWS Cloud Development Kit.
`cdk deploy` turns these files into CloudFormation stacks in the account and region named in
[`cdk.json`](cdk.json) (`ap-southeast-2`, Sydney).

```
Visitor ──HTTPS──▶ Cloudflare ══ Tunnel (outbound from AWS) ══▶ App task (Fargate)
                                                                 ├─ cloudflared
                                                                 ├─ web  :3000 ─┐
                                                                 └─ api  :4000 ◀┘──▶ Postgres (RDS, private)
                                                                         │
                                                       SES ◀── send ─────┘
                                                        └─ events ─▶ SNS ─▶ SQS ─▶ api
```

| Stack           | What it holds                                                                                              | Notes                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `MoneyvaaData`  | VPC, Postgres 17 (`db.t4g.micro`), secret `moneyvaa/database`; refers to `moneyvaa/app`, `moneyvaa/tunnel` | Termination-protected; the database has deletion protection and snapshots on delete |
| `MoneyvaaEmail` | SES platform domain `publinn.com`, configuration set `moneyvaa`, SNS topic, SQS queue + dead-letter queue | Termination-protected                                                               |
| `MoneyvaaApp`   | ECS cluster, the app service (api + web + cloudflared in one task), migration task, logs                   | Safe to redeploy any time                                                           |

**No load balancer, no open ports.** `cloudflared` connects out to Cloudflare, and Cloudflare sends
visitors down that connection. Which hostname goes where is set in the tunnel's configuration in
Cloudflare: `api.publinn.com` → `http://localhost:4000`, everything else → `http://localhost:3000`.
There is no NAT gateway either: the task has a public IP for outbound traffic only. The database
sits in isolated subnets with no internet route.

**Visitor addresses.** The API counts rate limits per visitor, by the address Cloudflare puts in
`CF-Connecting-IP`. It trusts that header only on connections from its own task, which is where
`cloudflared` runs (`apps/api/src/common/visitor-ip.ts`). Keep Cloudflare's **Remove visitor IP
headers** setting off, or all visitors share one limit again.

When traffic grows, a load balancer and separate api/web services can replace the tunnel without
touching the data or email stacks. Two things in the API must change with that: which connections
may set the visitor's address, and the rate limit counts, which each API container keeps in its
own memory.

## Email: platform domain and writers' own domains

Every email goes through one SES account and the `moneyvaa` configuration set, so all events
(delivered, bounced, complained, opened, clicked) arrive on the same queue whichever domain sent them.

- **Platform domain** (`publinn.com`, in `MoneyvaaEmail`): sign-in and invitation emails.
- **Newsletter domain** (`news.publinn.com`, in `MoneyvaaEmail`): newsletters of publications that
  haven't verified a domain of their own, From `<slug>@news.publinn.com`. A separate subdomain, so
  complaints about one newsletter can't hurt sign-in email.
- **Writers' own domains** (e.g. `penflect.com`): added on the dashboard's Domains screen, under
  Email sending, as the address to send from (`hello@penflect.com`). The API
  creates the SES identity at run time, shows the writer the DKIM, MAIL FROM and DMARC records to add
  at their DNS provider, and sends their newsletters from it once SES has verified it. They are not
  in this code, so adding a writer never needs a deploy.

The app's IAM role may send from any verified domain and manage writers' domains, but can't change
or delete the platform domain. The API itself enforces that a publication only sends from a domain
it verified.

## Prerequisites

- AWS CLI signed in: `aws configure --profile moneyvaa` (region `ap-southeast-2`)
- Docker running (images are built locally on deploy)
- `pnpm install` at the repo root

All commands below run from `infra/` with `AWS_PROFILE=moneyvaa`.

## First deploy

The AWS account must be on the **Paid plan**: the Free plan rejects 7-day database backups and
closes the account when its credits run out. Remaining Free plan credits carry over.

1. **Secrets, created by hand once** so a failed or deleted stack can never remove them. Their
   ARNs go in `cdk.json` (`appSecretArn`, `tunnelSecretArn`).

   ```bash
   export AWS_PROFILE=moneyvaa
   aws secretsmanager create-secret --name moneyvaa/app \
     --secret-string "{\"JWT_SECRET\":\"$(openssl rand -hex 32)\",\"GOOGLE_CLIENT_ID\":\"\",\"GOOGLE_CLIENT_SECRET\":\"\",\"CLOUDINARY_URL\":\"\",\"CLOUDFLARE_API_TOKEN\":\"\",\"STRIPE_SECRET_KEY\":\"\",\"STRIPE_WEBHOOK_SECRET\":\"\",\"STRIPE_PUBLINN_WEBHOOK_SECRET\":\"\"}"
   aws secretsmanager create-secret --name moneyvaa/tunnel --secret-string '{"TUNNEL_TOKEN":""}'
   ```

   Then fill them in the console (Retrieve secret value → Edit), never in chat or files:
   - `moneyvaa/tunnel` → `TUNNEL_TOKEN`: Cloudflare → Zero Trust → Networks → Tunnels → create a
     tunnel (connector: Docker) and copy its token.
   - `moneyvaa/app` → `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `CLOUDINARY_URL` (empty means the
     feature is off).

2. **Data and email stacks** (~10–15 minutes; the database is the slow part):

   ```bash
   pnpm cdk bootstrap                  # once per account/region
   pnpm cdk diff --all
   pnpm cdk deploy MoneyvaaData MoneyvaaEmail
   ```

3. **App stack, then migrations.** The API exits at startup while the tables are missing, so on a
   brand-new database the first `MoneyvaaApp` deploy can roll back (circuit breaker). Run the
   migrations, then deploy again:

   ```bash
   pnpm cdk deploy MoneyvaaApp   # builds and pushes images, starts the service
   pnpm migrate                  # one-off Fargate task: prisma migrate deploy
   pnpm cdk deploy MoneyvaaApp   # only if the first deploy rolled back
   ```

   If the stack ended in `ROLLBACK_COMPLETE`, delete it first
   (`aws cloudformation delete-stack --stack-name MoneyvaaApp`); the data stack is untouched.

4. **Tunnel routes** — in the tunnel's Routes tab: `api.publinn.com` → `http://localhost:4000`;
   `app.publinn.com` and `*.publinn.com` → `http://localhost:3000`.

5. **Email DNS** — add the `MoneyvaaEmail` outputs to Cloudflare DNS, all **DNS only** (grey
   cloud): for `publinn.com` three DKIM CNAMEs, the `mail` MX and SPF TXT, and the `_dmarc` TXT;
   for `news.publinn.com` (`Newsletter…` outputs) three more DKIM CNAMEs and the `mail.news` MX
   and SPF TXT. The root `_dmarc` record covers the subdomain too.

6. **SES production access** — new accounts are in the SES sandbox (only verified recipients,
   200 emails/day). Request production access in the SES console once DKIM shows verified.

7. **Google OAuth** — authorized redirect URI `https://api.publinn.com/v1/auth/google/callback`,
   authorized JavaScript origin `https://app.publinn.com`.

## Writers' own domains (Cloudflare for SaaS)

A writer connects a domain they own in Dashboard → Domains and adds one CNAME to
`sites.publinn.com`. Cloudflare checks the domain and issues its HTTPS certificate on its own; the
API checks every minute and serves the site on it once both are active. The first 100 custom
hostnames are free, then $0.10 each per month.

**Main domains** (`example.com`, `example.co.uk`) can't hold that CNAME at most DNS providers, and
Cloudflare's apex proxying is a paid Enterprise add-on. So a writer who enters one gets the site at
`www.example.com`, and is asked to forward the main domain to `https://www.example.com` at their own
provider. Forwarding is recommended, not required: it never holds back or turns off the `www` site.
The Domains page shows whether it works for `http://` and `https://` separately. The API checks that
live each time and stores nothing. For this, the API task needs outbound access on ports 80 and 443;
it only connects to public addresses and doesn't follow redirects
(`apps/api/src/domains/forwarding.ts`). Which names count as main domains comes from the public
suffix list in the `tldts` package, so update that package now and then.

One-time setup:

1. **Fallback origin route** — in the tunnel's Routes tab add `sites.publinn.com` →
   `http://localhost:3000`. This creates the proxied `sites` record writers point at.
2. **Turn on Cloudflare for SaaS** — publinn.com → SSL/TLS → Custom Hostnames → enable, and set
   the fallback origin to `sites.publinn.com`. Wait until it shows **Active**.
3. **API token** — My Profile → API Tokens → Create token → custom: permission
   **Zone · SSL and Certificates · Edit**, zone resources **publinn.com** only. Paste it into
   `moneyvaa/app` as `CLOUDFLARE_API_TOKEN` (the key must exist, even empty, or the task won't
   start).
4. **Zone ID** — publinn.com → Overview → API → Zone ID; put it in `cdk.json` as
   `cloudflareZoneId` (it isn't secret), then `pnpm cdk deploy MoneyvaaApp` and `pnpm migrate`.

5. **Tunnel catch-all** — requests for a writer's domain reach cloudflared with that domain as the
   Host, which matches no named route, and the default catch-all answers an empty 404. The
   dashboard can't edit the catch-all, so point it at the web app through the API with a token
   that has **Account · Cloudflare Tunnel · Edit** (named routes are kept; `DRY_RUN=1` previews):

   ```bash
   CF_API_TOKEN=… CF_ACCOUNT_ID=… CF_TUNNEL_ID=… sh scripts/tunnel-catch-all.sh
   ```

## Stripe and Publinn plans (test mode)

Live uses a Stripe **test** key for now: no real money moves, and the API refuses live keys. The
app is public, so anyone who signs up can "buy" a plan with a test card, and real cards are declined.
One key turns on both payments: [owners paying Publinn](../docs/publinn-plans.md) and
[readers paying owners](../docs/reader-payments.md).

Do steps 1 and 2 **before** deploying the release that adds these settings. If one of the three
keys is missing from the secret, the new version can't start and the deploy rolls back.

1. **Two webhooks**, in the Stripe dashboard with **test mode** (or the sandbox the key is from) on:

   | Endpoint | Events from | Events |
   | --- | --- | --- |
   | `https://api.publinn.com/v1/stripe/webhook` | Connected accounts | The list in [Reader payments](../docs/reader-payments.md#try-it-on-your-computer) |
   | `https://api.publinn.com/v1/stripe/publinn-webhook` | Your account | The list in [Publinn plans](../docs/publinn-plans.md#set-up-stripe-once-per-stripe-account) |

2. **Three keys** in the secret `moneyvaa/app` (Retrieve secret value → Edit), never in chat or files.
   Add all three; an empty value turns that part off:
   - `STRIPE_SECRET_KEY`: the test key (`sk_test_…`).
   - `STRIPE_WEBHOOK_SECRET`: the signing secret (`whsec_…`) of the first webhook.
   - `STRIPE_PUBLINN_WEBHOOK_SECRET`: the signing secret of the second one.

3. **Settings that aren't secret** are in `cdk.json`, and need a deploy: `publinnPlansEnabled` (limits
   and the plan screen), `publinnContactEmail` (Enterprise's "Contact us"; empty hides the button) and
   `readerPaymentFeePercent` (Publinn's share of reader payments).

Before real payments, test subscriptions and connected accounts must be cleared from the database,
because they don't exist in Stripe's live mode.

## Automations

Four settings in `cdk.json`. The screens are on, so test emails can be tried on live. The other three
stay `false` until those arrive. Each needs a deploy, and applies to every
publication. Check the "Rollout" steps in [backend.md](../docs/backend.md) before changing one.

| Setting | `true` means | Variable |
| --- | --- | --- |
| `automationsAdmissionEnabled` | Owners can turn automations on, and readers enter them | `AUTOMATIONS_ADMISSION_ENABLED` |
| `automationsDispatchEnabled` | Automations send emails | `AUTOMATIONS_DISPATCH_ENABLED` |
| `automationsScreensEnabled` | The dashboard shows the Automations screens | `NEXT_PUBLIC_AUTOMATIONS=api`, when the web image is built |
| `automationsFormConfirmationEnabled` | A form can start an automation, after the reader confirms by email | `AUTOMATIONS_FORM_CONFIRMATION_ENABLED` |

Turn on admission and dispatch together, and the form setting last. The screens can come in an earlier
deploy, to send test emails first: until both are on, nobody can turn an automation on. The address of the confirmation page
(`AUTOMATIONS_FORM_CONFIRMATION_URL`) follows `domain` by itself.

To stop all automation emails in an emergency, set `automationsDispatchEnabled` to `false` and deploy.
Emails then wait, and go out when it is on again.

## Every later deploy

```bash
pnpm cdk diff --all
pnpm cdk deploy MoneyvaaApp   # new images; the new task joins the tunnel before the old one stops
```

When the release adds Prisma migrations, run them before the new version starts, so it never runs
without its tables. The old version keeps serving visitors meanwhile, so this is only safe for
migrations that just add things. Pick a release name, such as `send-window`, and use it throughout:

```bash
aws rds create-db-snapshot --db-instance-identifier <DatabaseId> --db-snapshot-identifier before-<release>
pnpm cdk deploy MoneyvaaApp --exclusively --method=prepare-change-set --change-set-name <release>   # builds, starts nothing
aws rds wait db-snapshot-available --db-snapshot-identifier before-<release>
pnpm migrate:before <release> --check   # changes nothing
pnpm migrate:before <release>           # stop here if this fails
aws cloudformation execute-change-set --stack-name MoneyvaaApp --change-set-name <release>
aws cloudformation wait stack-update-complete --stack-name MoneyvaaApp
```

`pnpm migrate` runs the image that is already deployed, so use it only after a deploy. The snapshot
stays until someone deletes it.

A deployment whose new task fails its health checks rolls back on its own (ECS circuit breaker).
After changing a secret, restart the app to pick it up:

```bash
aws ecs update-service --cluster <ClusterName> --service <ServiceName> --force-new-deployment
```

## Useful outputs and commands

```bash
aws cloudformation describe-stacks --stack-name MoneyvaaApp --query 'Stacks[0].Outputs'
aws cloudformation describe-stacks --stack-name MoneyvaaEmail --query 'Stacks[0].Outputs'
aws logs tail --follow "$(aws logs describe-log-groups --log-group-name-prefix MoneyvaaApp-ApiLogs --query 'logGroups[0].logGroupName' --output text)"
```

## Rough monthly cost (Sydney, on-demand)

| Item                                               | ≈ US$/month            |
| -------------------------------------------------- | ---------------------- |
| App task (0.5 vCPU, 2 GB: api + web + cloudflared) | 27                     |
| Postgres `db.t4g.micro` + 20 GB gp3                | 22                     |
| Public IPv4 address (app task)                     | 4                      |
| Secrets, logs, image storage, SNS/SQS              | 3                      |
| SES                                                | $0.10 per 1,000 emails |
| Cloudflare Tunnel                                  | free                   |
| **Total before email volume**                      | **≈ 55**               |

## Known follow-ups

- Postgres TLS: `rds.force_ssl` is off because the containers don't ship the RDS CA bundle yet. The
  database is reachable only from the app's tasks inside the VPC.
- Sign-in, invitation and welcome emails don't go out yet; newsletters do. They can use the same
  `@nestjs/mail` setup from the platform domain.
- Sending reputation is shared across the SES account: one writer with many bounces or complaints
  affects everyone. The API must suppress bad addresses and pause misbehaving publications; SES
  tenant isolation or dedicated IPs can come later.
- Run migrations automatically before the API starts (an init container in the app task), so a
  fresh database can't make the first deploy roll back.
- CI deploys (GitHub Actions with OIDC, no stored keys) instead of deploying from a laptop.
