import { Injectable, Logger } from '@nestjs/common';
import { GetAccountCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { EmailConfig } from './email.config.js';

/** How often the rate is read again: SES raises it over time, or on request. */
const REFRESH_MS = 5 * 60_000;
/** Before reading it again after a failure, doubled each time, up to REFRESH_MS. */
const RETRY_MS = 5_000;
const READ_TIMEOUT_MS = 10_000;

/**
 * Keeps everything sent to subscribers within the SES rate, however many workers send.
 * Turns are handed out in the order they are asked for, and each worker waits for one
 * email at a time: a welcome email goes out between two newsletter emails instead of
 * after the whole newsletter.
 */
@Injectable()
export class SendPacer {
  private readonly logger = new Logger(SendPacer.name);
  /** The last rate that SES gave; 1 until it gives one. Null before the first answer. */
  private rate: number | null = null;
  private reading: Promise<void> | null = null;
  private readAgainAt = 0;
  private failures = 0;
  private next = 0;

  constructor(private readonly config: EmailConfig) {}

  /** Resolves when the caller may send one email. */
  async turn() {
    const gap = 1000 / (await this.currentRate());
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + gap;
    if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
  }

  /** Only the first reading is waited for. Later ones happen while emails go out at the last rate. */
  private async currentRate() {
    if (this.config.mode !== 'ses') return 10;
    if (!this.reading && Date.now() >= this.readAgainAt)
      this.reading = this.readRate().finally(() => (this.reading = null));
    if (this.rate === null) await this.reading;
    return this.rate ?? 1;
  }

  /** SES's sending rate for this account: 1 a second in the sandbox, 14+ in production. */
  private async readRate() {
    try {
      const account = await new SESv2Client({
        region: this.config.region!,
      }).send(new GetAccountCommand({}), {
        abortSignal: AbortSignal.timeout(READ_TIMEOUT_MS),
      });
      // Leave room for sign-in and test emails sent at the same time.
      this.rate = Math.max(
        1,
        Math.floor((account.SendQuota?.MaxSendRate ?? 1) * 0.8),
      );
      this.failures = 0;
      this.readAgainAt = Date.now() + REFRESH_MS;
    } catch (err) {
      this.logger.warn(`Couldn't read the SES send rate: ${String(err)}`);
      this.rate ??= 1;
      this.readAgainAt =
        Date.now() + Math.min(REFRESH_MS, RETRY_MS * 2 ** this.failures);
      this.failures += 1;
    }
  }
}
