import { Logger } from '@nestjs/common';
import type { Mailer } from '@nestjs/mail';
import type { EmailConfig } from '../email/email.config.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PasswordResetService } from './password-reset.service.js';
import type { TokenService } from './token.service.js';

function setup(mode: EmailConfig['mode'] = 'test') {
  const findUser = vi.fn(async (): Promise<{ id: string } | null> => ({
    id: 'u1',
  }));
  const send = vi.fn(async (_message: { text: string }) => {});
  const passwordReset = {
    updateMany: vi.fn(async () => ({ count: 1 })),
    createMany: vi.fn(async () => ({ count: 0 })),
    deleteMany: vi.fn(async () => ({ count: 1 })),
  };
  const service = new PasswordResetService(
    {
      user: { findUnique: findUser },
      passwordReset,
    } as unknown as PrismaService,
    { hash: () => 'hashed' } as unknown as TokenService,
    { send } as unknown as Mailer,
    {
      mode,
      webOrigin: 'https://app.test',
      platformDomain: 'app.test',
    } as EmailConfig,
  );
  return { service, findUser, send, passwordReset };
}

describe('PasswordResetService.request', () => {
  afterEach(() => vi.restoreAllMocks());

  it('puts the token in the link fragment, in a text-only email', async () => {
    const { service, send } = setup();
    service.request('ada@app.test');
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    const message = send.mock.calls[0][0];
    expect(message.text).toMatch(
      /https:\/\/app\.test\/reset-password#token=[\w-]{43}\n/,
    );
    expect(message).not.toHaveProperty('html');
  });

  it('answers before the account lookup finishes', () => {
    const { service, findUser } = setup();
    findUser.mockReturnValue(new Promise(() => {}));
    expect(service.request('ada@app.test')).toBeUndefined();
  });

  it('says so for everyone when email is off, without looking up the account', () => {
    const { service, findUser } = setup('off');
    expect(() => service.request('ada@app.test')).toThrow(/unavailable/);
    expect(findUser).not.toHaveBeenCalled();
  });

  it('sends nothing when a link was requested moments ago', async () => {
    const { service, send, passwordReset } = setup();
    passwordReset.updateMany.mockResolvedValue({ count: 0 });
    service.request('ada@app.test');
    await vi.waitFor(() =>
      expect(passwordReset.createMany).toHaveBeenCalledOnce(),
    );
    await new Promise(setImmediate);
    expect(send).not.toHaveBeenCalled();
  });

  it('drops the unsent link and logs a failure without the email or the link', async () => {
    const { service, send, passwordReset } = setup();
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    send.mockImplementation(async ({ text }) => {
      throw new Error(`rejected ada@app.test: ${text}`);
    });
    service.request('ada@app.test');
    await vi.waitFor(() => expect(log).toHaveBeenCalledOnce());
    expect(passwordReset.deleteMany).toHaveBeenCalledWith({
      where: { tokenHash: 'hashed' },
    });
    expect(log.mock.calls).toEqual([['Password reset email failed: Error']]);
  });
});
