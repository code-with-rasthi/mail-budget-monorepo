import { DeleteMessageCommand, type SQSClient } from '@aws-sdk/client-sqs';
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { EmailConfig } from './email.config.js';
import { EmailEventsService } from './email-events.service.js';

afterEach(() => vi.restoreAllMocks());

describe('reading email events', () => {
  it('leaves a malformed message in the queue, and nothing of it in the log', async () => {
    const lines: string[] = [];
    for (const level of ['log', 'warn', 'error'] as const)
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' ')));
    const service = new EmailEventsService({} as PrismaService, {} as EmailConfig);
    const send = vi.fn((_command: object) => {
      if (send.mock.calls.length > 1) void service.onApplicationShutdown();
      return Promise.resolve({ Messages: send.mock.calls.length > 1 ? [] : [{ Body: 'ada@private.test', ReceiptHandle: 'one' }] });
    });
    await (service as unknown as { poll: (url: string, sqs: SQSClient) => Promise<void> }).poll('https://sqs.test/queue', { send } as unknown as SQSClient);
    expect(lines).toEqual(["Couldn't record an email event: SyntaxError"]);
    expect(send.mock.calls.some(([command]) => command instanceof DeleteMessageCommand)).toBe(false);
  });

  it.each([
    ['once a minute', 'Send', 1],
    ['not while an event that failed waits to be retried', 'Click', 0],
  ])('notes that the queue was empty: %s', async (_, eventType, times) => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const noted = vi.fn(() => Promise.resolve(1));
    const prisma = {
      $executeRaw: noted,
      emailDelivery: { findUnique: () => Promise.reject(new Error('down')) },
    } as unknown as PrismaService;
    const service = new EmailEventsService(prisma, {} as EmailConfig);
    const event = { eventType, mail: eventType === 'Click' ? { messageId: 'one' } : {} };
    let polls = 0;
    const send = vi.fn((command: object) => {
      if (command instanceof DeleteMessageCommand) return Promise.resolve({});
      polls += 1;
      if (polls === 4) void service.onApplicationShutdown();
      return Promise.resolve({ Messages: polls === 1 ? [{ Body: JSON.stringify(event), ReceiptHandle: 'one' }] : [] });
    });
    await (service as unknown as { poll: (url: string, sqs: SQSClient) => Promise<void> }).poll('https://sqs.test/queue', { send } as unknown as SQSClient);
    expect(noted).toHaveBeenCalledTimes(times);
  });
});
