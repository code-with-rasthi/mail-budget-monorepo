import { Injectable } from '@nestjs/common';
import { AssetsService } from '../assets/assets.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { EmailConfig } from './email.config.js';
import { NewsletterRenderer } from './newsletter-renderer.js';
import { SendPacer } from './send-pacer.js';
import { SenderDomainsService, type Sender } from './sender-domains.service.js';
import { siteAddress } from './site-address.js';
import { SubscriberMailer, type ReaderMessage, type Recipient } from './subscriber-mailer.js';

/** A worker delayed after the final send gate may no longer hand over the email. */
export const MAIL_HANDOVER_MS = 30_000;

/** What automations need to email one reader, with the newsletters' sender, pace and transport. */
@Injectable()
export class PublicationMailService {
  constructor(
    private readonly config: EmailConfig,
    private readonly renderer: NewsletterRenderer,
    private readonly senders: SenderDomainsService,
    private readonly mailer: SubscriberMailer,
    private readonly pacer: SendPacer,
    private readonly assets: AssetsService,
  ) {}

  /** A design that stands on its own, without a post. The placeholders stay in. */
  render(
    email: { subject: string; design: unknown },
    publication: { name: string; slug: string; domains: { hostname: string }[]; logoKey: string | null; mailingAddress: string | null },
  ) {
    return this.renderer.renderWelcome({
      welcome: { subject: email.subject, body: '', design: email.design },
      publication: {
        name: publication.name,
        logoUrl: publication.logoKey ? this.assets.urlFor(publication.logoKey) : null,
        mailingAddress: publication.mailingAddress,
      },
      siteUrl: siteAddress(publication, this.config.platformDomain),
      baseUrl: this.config.webOrigin,
    });
  }

  senderFor(publicationId: string, db?: Prisma.TransactionClient) {
    return this.senders.senderFor(publicationId, db);
  }

  /** Resolves when the caller may send one email. */
  turn() {
    return this.pacer.turn();
  }

  /** Fills in everything about the reader. */
  prepare(publicationId: string, sender: Sender, email: { subject: string; html: string }, reader: Recipient) {
    return this.mailer.prepare(
      { publicationId, from: { name: sender.name, address: sender.address }, replyTo: sender.replyTo, ...email },
      reader,
      { wholeLinksOnly: true },
    );
  }

  /** One attempt, never repeated here. SES repeats the `tag`, `name=value`, in every event. Returns the provider's message id. */
  async send(message: ReaderMessage, signal: AbortSignal, tag: string) {
    const { providerMessageId, messageId } = await this.mailer.handOver(message, { retry: false, signal, idempotencyKey: tag });
    if (providerMessageId) return providerMessageId;
    // Our own id would never match an event from SES, so what became of the email is unknown.
    if (this.config.mode === 'ses') throw new Error('SES gave no message id.');
    return messageId;
  }
}
