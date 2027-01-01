import { DeleteMessageBatchCommand, DeleteMessageCommand, ReceiveMessageCommand, type SQSClient } from '@aws-sdk/client-sqs';
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { EmailConfig } from './email.config.js';
import { EmailEventsService, type SesEvent } from './email-events.service.js';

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
    expect(send.mock.calls.some(([command]) => command instanceof DeleteMessageCommand || command instanceof DeleteMessageBatchCommand)).toBe(false);
  });

  const message = (messageId: string, eventType = 'Delivery') => ({
    Body: JSON.stringify({ eventType, mail: { messageId } }),
    ReceiptHandle: `${messageId}-${eventType}`,
  });

  /** Reads the batches, then stops. Returns the receipts of each delete request, and the log. */
  async function read(batches: object[][], record: (event: SesEvent) => Promise<void>, failedIds: string[] = []) {
    const warnings: string[] = [];
    vi.spyOn(Logger.prototype, 'warn').mockImplementation((line: unknown) => void warnings.push(String(line)));
    const service = new EmailEventsService({} as PrismaService, {} as EmailConfig);
    vi.spyOn(service, 'record').mockImplementation(record);
    const deletes: (string | undefined)[][] = [];
    const left = [...batches];
    const send = vi.fn((command: object) => {
      if (command instanceof ReceiveMessageCommand) {
        const Messages = left.shift();
        if (!Messages) void service.onApplicationShutdown();
        return Promise.resolve({ Messages });
      }
      if (!(command instanceof DeleteMessageBatchCommand)) return Promise.reject(new Error('Not a batch'));
      const entries = command.input.Entries!;
      expect(new Set(entries.map(({ Id }) => Id)).size).toBe(entries.length);
      deletes.push(entries.map(({ ReceiptHandle }) => ReceiptHandle));
      const Failed = entries.filter(({ ReceiptHandle }) => failedIds.includes(ReceiptHandle!)).map(({ Id }) => ({ Id, Code: 'InternalError', SenderFault: false }));
      return Promise.resolve(Failed.length ? { Failed } : {});
    });
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void) => queueMicrotask(run)) as unknown as typeof setTimeout);
    await (service as unknown as { poll: (url: string, sqs: SQSClient) => Promise<void> }).poll('https://sqs.test/queue', { send } as unknown as SQSClient);
    return { deletes, warnings, waits: vi.mocked(setTimeout).mock.calls.length };
  }

  it('deletes the recorded messages with one request', async () => {
    const { deletes, warnings } = await read([[message('a'), message('b'), message('c')]], () => Promise.resolve());
    expect(deletes).toEqual([['a-Delivery', 'b-Delivery', 'c-Delivery']]);
    expect(warnings).toEqual([]);
  });

  it('keeps going without a wait when one message could not be deleted', async () => {
    const { deletes, warnings, waits } = await read([[message('a'), message('b')], [message('c')]], () => Promise.resolve(), ['a-Delivery']);
    expect(deletes).toEqual([['a-Delivery', 'b-Delivery'], ['c-Delivery']]);
    expect(warnings).toEqual(["Couldn't delete 1 recorded email events: InternalError"]);
    expect(waits).toBe(0);
  });

  it('leaves a message that could not be recorded in the queue', async () => {
    const { deletes, warnings } = await read([[message('a'), message('b'), message('c')]], (event) =>
      event.mail?.messageId === 'b' ? Promise.reject(new TypeError('private')) : Promise.resolve(),
    );
    expect(deletes).toEqual([['a-Delivery', 'c-Delivery']]);
    expect(warnings).toEqual(["Couldn't record an email event: TypeError"]);
  });

  it('records a few emails at once, and the events of one email in order', async () => {
    let running = 0;
    let most = 0;
    const open = new Set<string>();
    const order: string[] = [];
    const others = Array.from({ length: 7 }, (_, i) => message(`other-${i}`));
    await read([[message('a', 'Bounce'), message('a', 'Complaint'), message('a', 'Open'), ...others]], async ({ eventType, mail }) => {
      const id = mail!.messageId!;
      expect(open.has(id)).toBe(false);
      open.add(id);
      most = Math.max(most, ++running);
      if (id === 'a') order.push(eventType!);
      await new Promise((r) => setImmediate(r));
      running--;
      open.delete(id);
    });
    expect(order).toEqual(['Bounce', 'Complaint', 'Open']);
    expect(most).toBe(5);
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
      if (command instanceof DeleteMessageBatchCommand) return Promise.resolve({});
      polls += 1;
      if (polls === 4) void service.onApplicationShutdown();
      return Promise.resolve({ Messages: polls === 1 ? [{ Body: JSON.stringify(event), ReceiptHandle: 'one' }] : [] });
    });
    await (service as unknown as { poll: (url: string, sqs: SQSClient) => Promise<void> }).poll('https://sqs.test/queue', { send } as unknown as SQSClient);
    expect(noted).toHaveBeenCalledTimes(times);
  });
});

describe('recording a newsletter event', () => {
  it("counts it without reading the send's HTML back", async () => {
    const update = vi.fn().mockResolvedValue({ id: 'send' });
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ ok: 1 }]),
      emailEvent: { findMany: vi.fn().mockResolvedValue([]), create: vi.fn().mockResolvedValue({}) },
      emailSend: { update },
    };
    const prisma = {
      emailDelivery: {
        findUnique: vi.fn().mockResolvedValue({
          sendId: 'send',
          subscriberId: 'reader',
          send: { trackOpens: true, trackClicks: true, publication: { emailSettings: null } },
        }),
      },
      $transaction: (run: (client: typeof tx) => Promise<void>) => run(tx),
    };
    const service = new EmailEventsService(prisma as unknown as PrismaService, {} as EmailConfig);
    await service.record({ eventType: 'Delivery', mail: { messageId: 'a' } });
    expect(update).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'send' },
      data: { deliveredCount: { increment: 1 } },
      select: { id: true },
    });
  });
});
