import { CfnOutput, Duration, Stack, type StackProps } from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import * as ses from "aws-cdk-lib/aws-ses";
import * as sns from "aws-cdk-lib/aws-sns";
import * as subscriptions from "aws-cdk-lib/aws-sns-subscriptions";
import * as sqs from "aws-cdk-lib/aws-sqs";
import type { Construct } from "constructs";

export interface EmailStackProps extends StackProps {
  /** The platform's own sending domain, e.g. moneyvaa.com. */
  readonly domain: string;
}

/**
 * Email sending with Amazon SES, and its events through SNS.
 *
 * Two kinds of sending domain share one SES account and one configuration set:
 *  - the platform domain (defined here): sign-in and invitation emails, and newsletters of
 *    publications that haven't connected a domain of their own;
 *  - writers' own domains (e.g. penflect.com): created and checked by the API at run time
 *    through the SES API when a writer adds one on the Domains screen, never in this code.
 *
 *   API ──SendEmail(From: any verified domain)──▶ SES ── configuration set "moneyvaa"
 *        └─ delivery / bounce / complaint / open / click events
 *             ──▶ SNS topic ──▶ SQS queue ──▶ API records them in email_events
 *
 * The API, not IAM, decides which publication may use which domain: it only sends from a domain
 * that the publication itself verified. The queue keeps events safe while the API restarts;
 * messages that keep failing move to a dead-letter queue instead of being lost.
 */
export class EmailStack extends Stack {
  readonly configurationSetName: string;
  /** Newsletters of publications without a verified domain go out from <slug>@<this>. */
  readonly newsletterDomain: string;
  readonly eventsQueue: sqs.Queue;
  private readonly identity: ses.EmailIdentity;
  private readonly newsletterIdentity: ses.EmailIdentity;
  private readonly configurationSet: ses.ConfigurationSet;

  constructor(scope: Construct, id: string, props: EmailStackProps) {
    super(scope, id, props);
    const { domain } = props;

    this.configurationSet = new ses.ConfigurationSet(this, "ConfigurationSet", {
      configurationSetName: "moneyvaa",
      reputationMetrics: true,
      // Addresses that bounce or complain are never emailed again, across the whole account.
      suppressionReasons: ses.SuppressionReasons.BOUNCES_AND_COMPLAINTS,
    });
    this.configurationSetName = this.configurationSet.configurationSetName;

    this.identity = new ses.EmailIdentity(this, "DomainIdentity", {
      identity: ses.Identity.domain(domain),
      configurationSet: this.configurationSet,
      // Bounces return to mail.<domain>, so SPF passes for our own domain (better delivery).
      mailFromDomain: `mail.${domain}`,
    });

    // Newsletters get their own subdomain, so their reputation (complaints, bounces) can't
    // hurt sign-in and invitation emails from the root domain.
    this.newsletterDomain = `news.${domain}`;
    this.newsletterIdentity = new ses.EmailIdentity(this, "NewsletterIdentity", {
      identity: ses.Identity.domain(this.newsletterDomain),
      configurationSet: this.configurationSet,
      mailFromDomain: `mail.${this.newsletterDomain}`,
    });

    const topic = new sns.Topic(this, "EmailEvents", {
      displayName: "SES email events",
      enforceSSL: true,
    });
    const deadLetters = new sqs.Queue(this, "EmailEventsDeadLetters", {
      retentionPeriod: Duration.days(14),
      enforceSSL: true,
    });
    this.eventsQueue = new sqs.Queue(this, "EmailEventsQueue", {
      visibilityTimeout: Duration.seconds(60),
      retentionPeriod: Duration.days(4),
      deadLetterQueue: { queue: deadLetters, maxReceiveCount: 5 },
      enforceSSL: true,
    });
    topic.addSubscription(
      new subscriptions.SqsSubscription(this.eventsQueue, { rawMessageDelivery: true }),
    );

    this.configurationSet.addEventDestination("ToSns", {
      destination: ses.EventDestination.snsTopic(topic),
      events: [
        ses.EmailSendingEvent.SEND,
        ses.EmailSendingEvent.DELIVERY,
        ses.EmailSendingEvent.DELIVERY_DELAY,
        ses.EmailSendingEvent.BOUNCE,
        ses.EmailSendingEvent.COMPLAINT,
        ses.EmailSendingEvent.REJECT,
        ses.EmailSendingEvent.RENDERING_FAILURE,
        ses.EmailSendingEvent.OPEN,
        ses.EmailSendingEvent.CLICK,
      ],
    });

    // ---- DNS records to add in Cloudflare (all "DNS only", grey cloud) ----
    this.identity.dkimRecords.forEach((record, i) => {
      new CfnOutput(this, `DkimRecord${i + 1}`, {
        description: "CNAME (DKIM signing)",
        value: `${record.name} -> ${record.value}`,
      });
    });
    new CfnOutput(this, "MailFromMx", {
      description: "MX, priority 10 (bounce handling for the MAIL FROM domain)",
      value: `mail.${domain} -> feedback-smtp.${this.region}.amazonses.com`,
    });
    new CfnOutput(this, "MailFromSpf", {
      description: "TXT (SPF for the MAIL FROM domain)",
      value: `mail.${domain} -> v=spf1 include:amazonses.com ~all`,
    });
    new CfnOutput(this, "Dmarc", {
      description: "TXT (DMARC policy; start with p=none and tighten once reports look clean)",
      value: `_dmarc.${domain} -> v=DMARC1; p=none;`,
    });
    this.newsletterIdentity.dkimRecords.forEach((record, i) => {
      new CfnOutput(this, `NewsletterDkimRecord${i + 1}`, {
        description: "CNAME (DKIM signing for newsletters)",
        value: `${record.name} -> ${record.value}`,
      });
    });
    new CfnOutput(this, "NewsletterMailFromMx", {
      description: "MX, priority 10 (bounce handling for newsletters)",
      value: `mail.${this.newsletterDomain} -> feedback-smtp.${this.region}.amazonses.com`,
    });
    new CfnOutput(this, "NewsletterMailFromSpf", {
      description: "TXT (SPF for the newsletters' MAIL FROM domain)",
      value: `mail.${this.newsletterDomain} -> v=spf1 include:amazonses.com ~all`,
    });
    new CfnOutput(this, "EventsQueueUrl", { value: this.eventsQueue.queueUrl });
    new CfnOutput(this, "DeadLetterQueueUrl", { value: deadLetters.queueUrl });
  }

  /**
   * Lets a role send from any verified domain in the account (the platform's and writers'),
   * through the configuration set so every email's events are recorded.
   */
  grantSend(grantee: iam.IGrantable) {
    iam.Grant.addToPrincipal({
      grantee,
      actions: ["ses:SendEmail", "ses:SendRawEmail"],
      resourceArns: [
        this.formatArn({ service: "ses", resource: "identity", resourceName: "*" }),
        this.formatArn({
          service: "ses",
          resource: "configuration-set",
          resourceName: this.configurationSetName,
        }),
      ],
    });
    // Read only: the account's sending rate, so newsletters go out as fast as SES allows.
    // This action doesn't support resource-level permissions.
    iam.Grant.addToPrincipal({
      grantee,
      actions: ["ses:GetAccount"],
      resourceArns: ["*"],
    });
  }

  /**
   * Lets a role add, check and remove writers' sending domains in SES. The platform's own
   * domains are excluded from changes, so a bug in the API can't break platform email.
   */
  grantManageDomains(grantee: iam.IGrantable) {
    const identities = this.formatArn({ service: "ses", resource: "identity", resourceName: "*" });
    iam.Grant.addToPrincipal({
      grantee,
      actions: [
        "ses:CreateEmailIdentity",
        "ses:GetEmailIdentity",
        "ses:DeleteEmailIdentity",
        "ses:PutEmailIdentityDkimAttributes",
        "ses:PutEmailIdentityMailFromAttributes",
        "ses:PutEmailIdentityConfigurationSetAttributes",
        "ses:TagResource",
      ],
      resourceArns: [identities],
    });
    // CreateEmailIdentity with a configuration set also checks access to the set.
    iam.Grant.addToPrincipal({
      grantee,
      actions: ["ses:CreateEmailIdentity"],
      resourceArns: [
        this.formatArn({
          service: "ses",
          resource: "configuration-set",
          resourceName: this.configurationSetName,
        }),
      ],
    });
    grantee.grantPrincipal.addToPrincipalPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.DENY,
        actions: [
          "ses:DeleteEmailIdentity",
          "ses:PutEmailIdentityDkimAttributes",
          "ses:PutEmailIdentityMailFromAttributes",
          "ses:PutEmailIdentityConfigurationSetAttributes",
        ],
        resources: [this.identity.emailIdentityArn, this.newsletterIdentity.emailIdentityArn],
      }),
    );
  }
}
