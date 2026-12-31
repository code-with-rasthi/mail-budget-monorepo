import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import {
  InMemoryMailTransport,
  LogMailTransport,
  type MailTransport,
} from '@nestjs/mail';
import type { Env } from '../config/env.js';
import {
  SesIdentities,
  SimulatedIdentities,
  type SenderIdentities,
} from './sender-identities.js';
import { TaggingSesTransport } from './ses-transport.js';

export function emailMode(config: ConfigService<Env, true>) {
  const env = config.get('NODE_ENV', { infer: true });
  if (env === 'test') return 'test';
  if (config.get('SES_CONFIGURATION_SET', { infer: true })) return 'ses';
  return env === 'production' ? 'off' : 'log';
}

/** False when nothing reads what SES reports: its queue isn't set, or in production SES isn't. */
export function receivesEmailEvents(config: ConfigService<Env, true>) {
  const mode = emailMode(config);
  if (mode === 'ses')
    return !!config.get('EMAIL_EVENTS_QUEUE_URL', { infer: true });
  return mode !== 'off';
}

/**
 * How email leaves the API, decided once from the environment:
 *  - ses:  SES_CONFIGURATION_SET is set. Credentials come from the task role.
 *  - log:  development without SES. Emails are logged, and sending domains are simulated.
 *  - test: the e2e tests read sent emails from the in-memory transport.
 *  - off:  production without SES. Newsletters fail with a clear message.
 */
@Injectable()
export class EmailConfig {
  readonly mode: 'ses' | 'log' | 'test' | 'off';
  /** Newsletters without a verified domain go out from <slug>@<newsletterDomain>. */
  readonly newsletterDomain: string;
  /** Root of public sites; a writer can't register it, or a subdomain of it, as their own. */
  readonly platformDomain: string;
  readonly identities: SenderIdentities | null;
  readonly transport: MailTransport;
  readonly webOrigin: string;
  readonly apiUrl: string;
  readonly eventsQueueUrl: string | null;
  readonly region: string | null;

  constructor(config: ConfigService<Env, true>) {
    const configurationSet = config.get('SES_CONFIGURATION_SET', {
      infer: true,
    });
    this.platformDomain = config.get('SITE_DOMAIN', { infer: true });
    this.newsletterDomain =
      config.get('NEWSLETTER_FROM_DOMAIN', { infer: true }) ??
      `news.${this.platformDomain}`;
    this.webOrigin = config.get('WEB_ORIGIN', { infer: true });
    this.apiUrl = config.get('API_URL', { infer: true });
    this.region = config.get('AWS_REGION', { infer: true }) ?? null;
    this.mode = emailMode(config);

    if (this.mode === 'ses') {
      if (!this.region)
        throw new Error(
          'AWS_REGION is required when SES_CONFIGURATION_SET is set',
        );
      this.transport = new TaggingSesTransport({
        region: this.region,
        configurationSetName: configurationSet,
        credentials: fromNodeProviderChain(),
      });
      this.identities = new SesIdentities(this.region, configurationSet!);
    } else {
      this.transport =
        this.mode === 'test'
          ? new InMemoryMailTransport()
          : new LogMailTransport();
      this.identities = this.mode === 'off' ? null : new SimulatedIdentities();
    }
    this.eventsQueueUrl =
      this.mode === 'ses'
        ? (config.get('EMAIL_EVENTS_QUEUE_URL', { infer: true }) ?? null)
        : null;
  }
}
