import { Injectable, Logger } from '@nestjs/common';
import { GetAccountCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { EmailConfig } from './email.config.js';

/**
 * Keeps everything sent to subscribers within the SES rate, however many workers send.
 * Turns are handed out in the order they are asked for, and each worker waits for one
 * email at a time: a welcome email goes out between two newsletter emails instead of
 * after the whole newsletter.
 */
@Injectable()
export class SendPacer {
  private readonly logger = new Logger(SendPacer.name);
  private rate: Promise<number> | null = null;
  private next = 0;

  constructor(private readonly config: EmailConfig) {}

  /** Resolves when the caller may send one email. */
  async turn() {
    const gap = 1000 / (await (this.rate ??= this.readRate()));
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + gap;
    if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
  }

  /** SES's sending rate for this account: 1 a second in the sandbox, 14+ in production. */
  private async readRate() {
    if (this.config.mode !== 'ses') return 10;
    try {
      const account = await new SESv2Client({
        region: this.config.region!,
      }).send(new GetAccountCommand({}));
      // Leave room for sign-in and test emails sent at the same time.
      return Math.max(
        1,
        Math.floor((account.SendQuota?.MaxSendRate ?? 1) * 0.8),
      );
    } catch (err) {
      this.logger.warn(`Couldn't read the SES send rate: ${String(err)}`);
      return 1;
    }
  }
}
