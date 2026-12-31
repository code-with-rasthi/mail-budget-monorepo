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
});
