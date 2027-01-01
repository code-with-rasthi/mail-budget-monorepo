import {
  AlreadyExistsException,
  CreateEmailIdentityCommand,
  DeleteEmailIdentityCommand,
  GetEmailIdentityCommand,
  NotFoundException,
  PutEmailIdentityMailFromAttributesCommand,
  SESv2Client,
  type GetEmailIdentityCommandOutput,
} from '@aws-sdk/client-sesv2';

const PUBLICATION_TAG = 'publinn:publication-id';

/** A writer's sending domain as SES sees it. */
export interface SenderIdentity {
  /** SES may send From this domain: DKIM is verified. */
  verified: boolean;
  dkim: 'pending' | 'verified' | 'failed';
  /** The three DKIM tokens: <token>._domainkey.<domain> CNAME <token>.dkim.amazonses.com. */
  dkimTokens: string[];
  /** Bounces return to mail.<domain>. Optional: without it SES uses amazonses.com. */
  mailFrom: 'pending' | 'verified' | 'failed';
}

/**
 * Registers writers' sending domains (example.com) with SES. Easy DKIM signs every
 * email with the writer's domain once their DKIM CNAMEs are in place, and a custom
 * MAIL FROM (mail.<domain>) aligns SPF, so DMARC passes on both.
 */
export interface SenderIdentities {
  readonly simulated: boolean;
  /** For the MX record of mail.<domain>: feedback-smtp.<region>.amazonses.com. */
  readonly region: string;
  create(domain: string, publicationId: string): Promise<SenderIdentity>;
  get(domain: string): Promise<SenderIdentity | null>;
  remove(domain: string): Promise<void>;
}

export class SesIdentities implements SenderIdentities {
  readonly simulated = false;

  constructor(
    readonly region: string,
    private readonly configurationSetName: string,
    private readonly client = new SESv2Client({ region }),
  ) {}

  async create(domain: string, publicationId: string): Promise<SenderIdentity> {
    const options = { abortSignal: AbortSignal.timeout(15_000) };
    try {
      await this.client.send(
        new CreateEmailIdentityCommand({
          EmailIdentity: domain,
          ConfigurationSetName: this.configurationSetName,
          DkimSigningAttributes: { NextSigningKeyLength: 'RSA_2048_BIT' },
          Tags: [{ Key: PUBLICATION_TAG, Value: publicationId }],
        }),
        options,
      );
    } catch (err) {
      if (!(err instanceof AlreadyExistsException)) throw err;
      // A retry can resume only an identity created for this publication.
      const existing = await this.read(domain, options);
      if (!existing?.Tags?.some(
        (tag) => tag.Key === PUBLICATION_TAG && tag.Value === publicationId,
      ))
        throw err;
    }
    await this.client.send(
      new PutEmailIdentityMailFromAttributesCommand({
        EmailIdentity: domain,
        MailFromDomain: `mail.${domain}`,
        // Until the MX record exists, bounces use SES's own domain instead of failing.
        BehaviorOnMxFailure: 'USE_DEFAULT_VALUE',
      }),
      options,
    );
    const identity = await this.read(domain, options);
    if (!identity) throw new Error(`SES lost the identity ${domain}`);
    return fromSes(identity);
  }

  async get(domain: string): Promise<SenderIdentity | null> {
    const identity = await this.read(domain);
    return identity ? fromSes(identity) : null;
  }

  private async read(domain: string, options?: { abortSignal: AbortSignal }) {
    try {
      return await this.client.send(
        new GetEmailIdentityCommand({ EmailIdentity: domain }),
        options,
      );
    } catch (err) {
      if (err instanceof NotFoundException) return null;
      throw err;
    }
  }

  async remove(domain: string) {
    try {
      await this.client.send(
        new DeleteEmailIdentityCommand({ EmailIdentity: domain }),
      );
    } catch (err) {
      if (!(err instanceof NotFoundException)) throw err;
    }
  }
}

export function fromSes(out: GetEmailIdentityCommandOutput): SenderIdentity {
  const dkim = out.DkimAttributes?.Status;
  const mailFrom = out.MailFromAttributes?.MailFromDomainStatus;
  return {
    verified: out.VerifiedForSendingStatus === true,
    dkim:
      dkim === 'SUCCESS'
        ? 'verified'
        : dkim === 'FAILED'
          ? 'failed'
          : 'pending', // NOT_STARTED, PENDING, TEMPORARY_FAILURE
    dkimTokens: out.DkimAttributes?.Tokens ?? [],
    mailFrom:
      mailFrom === 'SUCCESS'
        ? 'verified'
        : mailFrom === 'FAILED'
          ? 'failed'
          : 'pending',
  };
}

/**
 * Without SES outside production: pending when added, verified on the first check,
 * so the whole flow can be tried locally.
 */
export class SimulatedIdentities implements SenderIdentities {
  readonly simulated = true;
  readonly region = 'local';

  create(domain: string): Promise<SenderIdentity> {
    return Promise.resolve(this.state(domain, false));
  }

  get(domain: string): Promise<SenderIdentity | null> {
    return Promise.resolve(this.state(domain, true));
  }

  remove() {
    return Promise.resolve();
  }

  private state(domain: string, verified: boolean): SenderIdentity {
    const token = domain.replace(/[^a-z0-9]/g, '');
    return {
      verified,
      dkim: verified ? 'verified' : 'pending',
      dkimTokens: [1, 2, 3].map((n) => `simulated${n}${token}`.slice(0, 32)),
      mailFrom: verified ? 'verified' : 'pending',
    };
  }
}
