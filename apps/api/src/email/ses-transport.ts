import { AsyncLocalStorage } from 'node:async_hooks';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import { SesTransport, type AwsCredentials, type MailMessage, type MailTransportSendOptions, type SesTransportOptions } from '@nestjs/mail';

type Answer = { status: number; headers: Headers; body: unknown; retryAfterMs?: number };
type Settings = SesTransportOptions & { region: string; credentials: () => Promise<AwsCredentials> };

/**
 * Nest's SES transport, which can't send `EmailTags`. SES repeats those in every event of the email.
 * The tag comes as the `idempotencyKey`, `name=value`, which SES has no other use for. Everything
 * else, such as the timeout and the errors, stays with Nest's transport.
 */
export class TaggingSesTransport extends SesTransport {
  private readonly tag = new AsyncLocalStorage<string | undefined>();
  private readonly signer: SESv2Client;

  constructor(private readonly settings: Settings) {
    super(settings);
    this.signer = new SESv2Client({ region: settings.region, credentials: settings.credentials });
  }

  override send(message: MailMessage, options: MailTransportSendOptions) {
    return this.tag.run(options.idempotencyKey, () => super.send(message, options));
  }

  protected override async request(href: string, init: { headers: Record<string, string>; body: string }, signal: AbortSignal): Promise<Answer> {
    const tag = this.tag.getStore();
    if (!tag) return super.request(href, init, signal);
    const [Name, Value] = tag.split('=');
    const body = JSON.stringify({ ...(JSON.parse(init.body) as object), EmailTags: [{ Name, Value }] });
    const { hostname, host, pathname } = new URL(href);
    const signer = await this.signer.config.signer({
      name: 'sigv4',
      signingName: 'ses',
      signingRegion: this.settings.region,
      properties: {},
    });
    const signed = await signer.sign({
      method: 'POST',
      protocol: 'https:',
      hostname,
      path: pathname,
      query: {},
      headers: { host, 'content-type': 'application/json' },
      body,
    });
    const { host: _host, ...headers } = signed.headers; // fetch sets it
    return super.request(href, { headers, body }, signal);
  }
}
