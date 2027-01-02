import { join } from "node:path";
import {
  CfnOutput,
  Duration,
  IgnoreMode,
  RemovalPolicy,
  Stack,
  type StackProps,
} from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import { Platform } from "aws-cdk-lib/aws-ecr-assets";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as logs from "aws-cdk-lib/aws-logs";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import type { Construct } from "constructs";
import type { DataStack } from "./data-stack.js";
import type { EmailStack } from "./email-stack.js";

export interface AppStackProps extends StackProps {
  readonly data: DataStack;
  readonly email: EmailStack;
  /** Root domain, e.g. moneyvaa.com: app.<domain>, api.<domain> and <slug>.<domain>. */
  readonly domain: string;
  /**
   * Cloudflare zone of the domain, for writers' own domains (Cloudflare for SaaS). Not secret;
   * the API token is CLOUDFLARE_API_TOKEN in moneyvaa/app. Empty turns custom domains off.
   */
  readonly cloudflareZoneId?: string;
  /** Publinn's own plans (docs/publinn-plans.md): turns on the limits and the plan screen. */
  readonly publinnPlansEnabled: boolean;
  /** Where owners ask for a plan without a fixed price. Empty hides the button. */
  readonly publinnContactEmail?: string;
  /** Publinn's share of what readers pay owners, in percent. */
  readonly readerPaymentFeePercent: number;
  /** Automations (docs/automations.md, "Before launch" has the order for turning these on). */
  readonly automations: {
    /** Owners can turn automations on, and readers enter them. */
    readonly admission: boolean;
    /** Automations send emails. */
    readonly dispatch: boolean;
    /** A form can start one, after the reader confirms by email. */
    readonly formConfirmation: boolean;
    /** The dashboard shows the Automations screens. */
    readonly screens: boolean;
  };
}

const REPO_ROOT = join(import.meta.dirname, "../..");
/** Pinned so a deploy never picks up an untested release. */
const CLOUDFLARED_IMAGE = "cloudflare/cloudflared:2026.12.1";

/**
 * The running app: one Fargate task with three containers that share localhost.
 *
 *   cloudflared ─ connects out to Cloudflare; Cloudflare sends visitors down that connection
 *   api         ─ localhost:4000 (the tunnel routes api.<domain> here)
 *   web         ─ localhost:3000 (everything else: the app, <slug>.<domain>, custom domains)
 *
 * There is no load balancer and no inbound port: the task accepts no connections from the
 * internet. Routing by hostname lives in the Cloudflare Tunnel's configuration.
 * Migrations run as a separate one-off task (scripts/migrate.sh).
 */
export class AppStack extends Stack {
  constructor(scope: Construct, id: string, props: AppStackProps) {
    super(scope, id, props);
    const {
      data,
      email,
      domain,
      cloudflareZoneId = "",
      publinnPlansEnabled,
      publinnContactEmail = "",
      readerPaymentFeePercent,
      automations,
    } = props;
    const vpc = data.vpc;
    const publicSubnets = { subnetType: ec2.SubnetType.PUBLIC };

    const cluster = new ecs.Cluster(this, "Cluster", { vpc });

    // Images are built from this repo's Dockerfiles on `cdk deploy` and pushed to the CDK
    // bootstrap registry. Fargate runs x86_64 by default.
    const image = (dockerfile: string, target: string, buildArgs?: Record<string, string>) =>
      ecs.ContainerImage.fromAsset(REPO_ROOT, {
        file: dockerfile,
        target,
        buildArgs,
        platform: Platform.LINUX_AMD64,
        // Apply the repo's .dockerignore, and never copy CDK's own output into the image context.
        ignoreMode: IgnoreMode.DOCKER,
        exclude: ["infra"],
      });

    // The API reads one DATABASE_URL; RDS keeps its credentials as separate secret fields.
    const dbSecret = data.database.secret!;
    const databaseSecrets = {
      DB_USER: ecs.Secret.fromSecretsManager(dbSecret, "username"),
      DB_PASSWORD: ecs.Secret.fromSecretsManager(dbSecret, "password"),
      DB_HOST: ecs.Secret.fromSecretsManager(dbSecret, "host"),
      DB_PORT: ecs.Secret.fromSecretsManager(dbSecret, "port"),
      DB_NAME: ecs.Secret.fromSecretsManager(dbSecret, "dbname"),
    };
    // Passwords are generated alphanumeric, so they need no URL escaping.
    const withDatabaseUrl = (command: string) => [
      'export DATABASE_URL="postgresql://$DB_USER:$DB_PASSWORD@$DB_HOST:$DB_PORT/$DB_NAME" && exec ' +
        command,
    ];
    // Opens Postgres to a task group. The rule lives in this stack, so the data stack never
    // depends on this one (which would make the two stacks impossible to deploy).
    const allowDatabase = (name: string, group: ec2.ISecurityGroup) =>
      new ec2.CfnSecurityGroupIngress(this, `${name}ToDatabase`, {
        groupId: data.databaseGroup.securityGroupId,
        sourceSecurityGroupId: group.securityGroupId,
        ipProtocol: "tcp",
        fromPort: 5432,
        toPort: 5432,
        description: `${name} tasks`,
      });
    const logDriver = (name: string) =>
      ecs.LogDrivers.awsLogs({
        streamPrefix: name,
        logGroup: new logs.LogGroup(this, `${name}Logs`, {
          retention: logs.RetentionDays.ONE_MONTH,
          removalPolicy: RemovalPolicy.DESTROY,
        }),
      });
    const httpCheck = (port: number, path: string): ecs.HealthCheck => ({
      command: ["CMD-SHELL", `wget -qO- http://127.0.0.1:${port}${path} >/dev/null || exit 1`],
      interval: Duration.seconds(15),
      startPeriod: Duration.seconds(40),
      retries: 3,
    });

    // The API renders newsletters through an internal route of the web app; this shared
    // token keeps that route closed to everyone else. Generated, never typed by anyone.
    const renderToken = new secretsmanager.Secret(this, "RenderToken", {
      description: "Shared by the api and web containers for newsletter rendering",
      generateSecretString: { passwordLength: 48, excludePunctuation: true },
    });

    // ---- The app task: api + web + cloudflared ----
    const appTask = new ecs.FargateTaskDefinition(this, "AppTask", {
      cpu: 512,
      memoryLimitMiB: 2048,
    });

    const api = appTask.addContainer("api", {
      image: image("apps/api/Dockerfile", "runtime"),
      entryPoint: ["sh", "-c"],
      command: withDatabaseUrl("node dist/main.js"),
      memoryReservationMiB: 512,
      environment: {
        NODE_ENV: "production",
        PORT: "4000",
        WEB_ORIGIN: `https://app.${domain}`,
        API_URL: `https://api.${domain}`,
        SITE_DOMAIN: domain,
        // Email: SES sends through this configuration set; its events arrive on this queue.
        AWS_REGION: this.region,
        SES_CONFIGURATION_SET: email.configurationSetName,
        // Newsletters of publications without a verified domain: <slug>@news.<domain>.
        NEWSLETTER_FROM_DOMAIN: email.newsletterDomain,
        EMAIL_EVENTS_QUEUE_URL: email.eventsQueue.queueUrl,
        // Newsletters are rendered by the web container, next to this one in the task.
        RENDER_URL: "http://127.0.0.1:3000/internal/render-email",
        // Writers' own domains: they CNAME to sites.<domain>, the Cloudflare for SaaS fallback origin.
        CLOUDFLARE_ZONE_ID: cloudflareZoneId,
        CUSTOM_DOMAIN_TARGET: `sites.${domain}`,
        PUBLINN_PLANS_ENABLED: String(publinnPlansEnabled),
        PUBLINN_CONTACT_EMAIL: publinnContactEmail,
        READER_PAYMENT_FEE_PERCENT: String(readerPaymentFeePercent),
        AUTOMATIONS_ADMISSION_ENABLED: String(automations.admission),
        AUTOMATIONS_DISPATCH_ENABLED: String(automations.dispatch),
        AUTOMATIONS_FORM_CONFIRMATION_ENABLED: String(automations.formConfirmation),
        AUTOMATIONS_FORM_CONFIRMATION_URL: `https://app.${domain}/automations/confirm`,
      },
      secrets: {
        ...databaseSecrets,
        JWT_SECRET: ecs.Secret.fromSecretsManager(data.appSecret, "JWT_SECRET"),
        GOOGLE_CLIENT_ID: ecs.Secret.fromSecretsManager(data.appSecret, "GOOGLE_CLIENT_ID"),
        GOOGLE_CLIENT_SECRET: ecs.Secret.fromSecretsManager(data.appSecret, "GOOGLE_CLIENT_SECRET"),
        CLOUDINARY_URL: ecs.Secret.fromSecretsManager(data.appSecret, "CLOUDINARY_URL"),
        // These keys must exist in moneyvaa/app (they may be empty) or the task won't start.
        CLOUDFLARE_API_TOKEN: ecs.Secret.fromSecretsManager(data.appSecret, "CLOUDFLARE_API_TOKEN"),
        STRIPE_SECRET_KEY: ecs.Secret.fromSecretsManager(data.appSecret, "STRIPE_SECRET_KEY"),
        STRIPE_WEBHOOK_SECRET: ecs.Secret.fromSecretsManager(
          data.appSecret,
          "STRIPE_WEBHOOK_SECRET",
        ),
        STRIPE_PUBLINN_WEBHOOK_SECRET: ecs.Secret.fromSecretsManager(
          data.appSecret,
          "STRIPE_PUBLINN_WEBHOOK_SECRET",
        ),
        RENDER_TOKEN: ecs.Secret.fromSecretsManager(renderToken),
      },
      healthCheck: httpCheck(4000, "/health"),
      logging: logDriver("Api"),
    });

    const web = appTask.addContainer("web", {
      image: image("apps/web/Dockerfile", "runtime", {
        // Inlined into the browser bundle at build time.
        NEXT_PUBLIC_API_URL: `https://api.${domain}`,
        NEXT_PUBLIC_SITE_DOMAIN: domain,
        NEXT_PUBLIC_AUTOMATIONS: automations.screens ? "api" : "",
      }),
      memoryReservationMiB: 768,
      environment: {
        // Server-side rendering of public sites calls the API inside the task.
        API_INTERNAL_URL: "http://127.0.0.1:4000",
        // Fargate sets HOSTNAME to the task's private DNS name, which would make Next.js listen only
        // there; the health check and cloudflared both reach it on 127.0.0.1.
        HOSTNAME: "0.0.0.0",
      },
      secrets: {
        RENDER_TOKEN: ecs.Secret.fromSecretsManager(renderToken),
      },
      healthCheck: httpCheck(3000, "/"),
      logging: logDriver("Web"),
    });

    const tunnel = appTask.addContainer("cloudflared", {
      image: ecs.ContainerImage.fromRegistry(CLOUDFLARED_IMAGE),
      command: ["tunnel", "--no-autoupdate", "--metrics", "127.0.0.1:2000", "run"],
      memoryReservationMiB: 128,
      secrets: {
        // The tunnel's token goes into the moneyvaa/tunnel secret before this stack is deployed.
        TUNNEL_TOKEN: ecs.Secret.fromSecretsManager(data.tunnelSecret, "TUNNEL_TOKEN"),
      },
      logging: logDriver("Tunnel"),
    });
    // Join Cloudflare only once both apps answer, so a new task never receives traffic early.
    tunnel.addContainerDependencies(
      { container: api, condition: ecs.ContainerDependencyCondition.HEALTHY },
      { container: web, condition: ecs.ContainerDependencyCondition.HEALTHY },
    );

    email.grantSend(appTask.taskRole);
    email.grantManageDomains(appTask.taskRole);
    email.eventsQueue.grantConsumeMessages(appTask.taskRole);

    const appGroup = new ec2.SecurityGroup(this, "AppGroup", {
      vpc,
      description: "App task: no inbound; outbound to Cloudflare, AWS and providers",
    });
    allowDatabase("App", appGroup);

    const service = new ecs.FargateService(this, "AppService", {
      cluster,
      taskDefinition: appTask,
      desiredCount: 1,
      assignPublicIp: true, // no NAT gateway: the task reaches Cloudflare, ECR and APIs directly
      vpcSubnets: publicSubnets,
      securityGroups: [appGroup],
      // The new task starts, turns healthy and joins the tunnel before the old one stops.
      circuitBreaker: { enable: true, rollback: true },
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      enableExecuteCommand: true,
    });

    // ---- Migrations: a task definition run by scripts/migrate.sh, never a long-running service ----
    const migrateTask = new ecs.FargateTaskDefinition(this, "MigrateTask", {
      cpu: 256,
      memoryLimitMiB: 1024,
    });
    migrateTask.addContainer("migrate", {
      image: image("apps/api/Dockerfile", "migrate"),
      entryPoint: ["sh", "-c"],
      command: withDatabaseUrl("pnpm exec prisma migrate deploy"),
      secrets: databaseSecrets,
      logging: logDriver("Migrate"),
    });
    const migrateGroup = new ec2.SecurityGroup(this, "MigrateGroup", {
      vpc,
      description: "Migration tasks: no inbound",
    });
    allowDatabase("Migrate", migrateGroup);

    // ---- Outputs used by scripts/migrate.sh ----
    new CfnOutput(this, "ClusterName", { value: cluster.clusterName });
    new CfnOutput(this, "ServiceName", { value: service.serviceName });
    new CfnOutput(this, "MigrateTaskFamily", { value: migrateTask.family });
    new CfnOutput(this, "MigrateSubnets", {
      value: vpc.selectSubnets(publicSubnets).subnetIds.join(","),
    });
    new CfnOutput(this, "MigrateSecurityGroup", { value: migrateGroup.securityGroupId });
  }
}
