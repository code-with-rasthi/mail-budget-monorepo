import type { Request, Response } from 'express';
import { useVisitorIp } from './visitor-ip.js';

/** `req.ip` after the middleware, for a connection from `remoteAddress`. */
function ipFor(remoteAddress: string | undefined, header?: string) {
  const req = {
    headers: header === undefined ? {} : { 'cf-connecting-ip': header },
    socket: { remoteAddress },
    get ip() {
      return remoteAddress;
    },
  } as unknown as Request;
  const next = vi.fn();
  useVisitorIp(req, {} as Response, next);
  expect(next).toHaveBeenCalledOnce();
  return req.ip;
}

describe('useVisitorIp', () => {
  it.each(['127.0.0.1', '::ffff:127.0.0.1', '::1'])(
    'reads the visitor address from the tunnel on %s',
    (tunnel) => {
      expect(ipFor(tunnel, '203.0.113.1')).toBe('203.0.113.1');
      expect(ipFor(tunnel, '2001:db8::1')).toBe('2001:db8::1');
    },
  );

  it.each(['203.0.113.9', '10.0.0.5', '::ffff:172.18.0.3', '2001:db8::9'])(
    'ignores the header on a direct connection from %s',
    (remote) => {
      expect(ipFor(remote, '198.51.100.1')).toBe(remote);
    },
  );

  it.each([undefined, '', 'unknown', '203.0.113.1, 198.51.100.1'])(
    'keeps the connection address when the header is %j',
    (header) => {
      expect(ipFor('127.0.0.1', header)).toBe('127.0.0.1');
    },
  );

  it('copes with a connection that already closed', () => {
    expect(ipFor(undefined, '203.0.113.1')).toBeUndefined();
  });
});
