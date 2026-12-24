import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  checkForwarding,
  isPublicAddress,
  probe,
  type ProbeAnswer,
} from './forwarding.js';

const MAIN = 'example.com';
const SITE = 'www.example.com';
const PUBLIC = '93.184.215.14';

/** Runs the check with made-up DNS answers and responses; an Error means no connection. */
async function check(
  answers: Record<'http' | 'https', ProbeAnswer | Error>,
  addresses = [PUBLIC],
) {
  const probed: string[] = [];
  const result = await checkForwarding(MAIN, SITE, {
    resolve: () => Promise.resolve(addresses),
    probe: (scheme, _hostname, address) => {
      probed.push(`${scheme} ${address}`);
      const answer = answers[scheme];
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer);
    },
  });
  return { ...result, probed };
}
const to = (location: string | null, status = 301) => ({ status, location });
const down = new Error('ECONNREFUSED');

describe('isPublicAddress', () => {
  it('accepts ordinary internet addresses', () => {
    for (const ip of [PUBLIC, '8.8.8.8', '2606:4700::1111', '2a00:1450::1'])
      expect(isPublicAddress(ip), ip).toBe(true);
  });

  it('refuses private, loopback, link-local, metadata and special ones', () => {
    for (const ip of [
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '100.100.100.200',
      '127.0.0.1',
      '169.254.169.254', // cloud metadata
      '169.254.170.2', // ECS credentials
      '172.16.0.1',
      '192.168.1.1',
      '198.18.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::1',
      '::127.0.0.1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:8.8.8.8',
      '64:ff9b::a9fe:a9fe', // NAT64 to metadata
      '64:ff9b:1::a00:1',
      '2002:7f00:1::', // 6to4 to loopback
      '2001:db8::1',
      'fe80::1',
      'fe80::1%eth0',
      'fec0::1',
      'fc00::1',
      'fd00:ec2::254', // AWS metadata
      'ff02::1',
      'not-an-ip',
      '',
    ])
      expect(isPublicAddress(ip), ip).toBe(false);
  });
});

describe('checkForwarding', () => {
  it('reports working http and https', async () => {
    const r = await check({
      http: to('https://www.example.com/'),
      https: to('https://WWW.example.com:443/x', 308),
    });
    expect(r.http).toEqual({ status: 'working', message: 'Working.' });
    expect(r.https).toEqual({ status: 'working', message: 'Working.' });
  });

  it('reports them separately', async () => {
    const r = await check({ http: to('https://www.example.com'), https: down });
    expect(r.http.status).toBe('working');
    expect(r.https.status).toBe('not_working');
    expect(r.https.message).toContain('No secure answer');
  });

  it('counts temporary and http:// targets as working, with advice', async () => {
    const r = await check({
      http: to('http://www.example.com/'),
      https: to('https://www.example.com/', 302),
    });
    expect(r.http.status).toBe('working');
    expect(r.http.message).toContain('http://');
    expect(r.https.status).toBe('working');
    expect(r.https.message).toContain('301');
  });

  it('accepts http → https on the main domain only if https then works', async () => {
    const step = to('https://example.com/');
    expect(
      (await check({ http: step, https: to('https://www.example.com/') })).http
        .status,
    ).toBe('working');
    expect((await check({ http: step, https: down })).http.status).toBe(
      'not_working',
    );
    // Each scheme pointing at the other is a loop.
    const loop = await check({ http: step, https: to('http://example.com/') });
    expect(loop.http.status).toBe('not_working');
    expect(loop.https.status).toBe('not_working');
  });

  it('refuses redirects elsewhere, odd ones and plain pages', async () => {
    for (const answer of [
      to('https://other.example/'),
      to('https://www.example.com.evil.test/'),
      to('https://www.example.com:8443/'),
      to('/home'),
      to('ftp://www.example.com/'),
      to('https://['),
      to(null),
      { status: 200, location: 'https://www.example.com/' },
    ])
      expect(
        (await check({ http: answer, https: down })).http.status,
        answer.location ?? 'none',
      ).toBe('not_working');
  });

  it('never connects when any address is not public', async () => {
    for (const addresses of [
      ['127.0.0.1'],
      ['::1'],
      ['169.254.169.254'],
      [PUBLIC, '10.0.0.5'],
      [PUBLIC, 'fd00:ec2::254'],
    ]) {
      const site = to('https://www.example.com/');
      const r = await check({ http: site, https: site }, addresses);
      expect(r.probed).toEqual([]);
      expect(r.http.status).toBe('not_working');
      expect(r.https.status).toBe('not_working');
    }
  });

  it('connects to the addresses it checked, trying at most two', async () => {
    const r = await check({ http: down, https: down }, [
      PUBLIC,
      '8.8.8.8',
      '1.1.1.1',
    ]);
    expect(r.probed.sort()).toEqual([
      'http 8.8.8.8',
      `http ${PUBLIC}`,
      'https 8.8.8.8',
      `https ${PUBLIC}`,
    ]);
  });

  it('reports a domain without an address, or a failed lookup', async () => {
    const none = await check({ http: down, https: down }, []);
    expect(none.http.message).toContain('doesn’t point anywhere');
    const failed = await checkForwarding(MAIN, SITE, {
      resolve: () => Promise.reject(new Error('SERVFAIL')),
      probe: () => Promise.reject(down),
    });
    expect(failed.http.status).toBe('not_working');
  });
});

describe('probe', () => {
  const requests: { host?: string; url?: string }[] = [];
  let port = 0;
  const server = http.createServer((req, res) => {
    requests.push({ host: req.headers.host, url: req.url });
    if (req.headers.host === 'slow.example') return; // never answers
    res.writeHead(301, { Location: `http://127.0.0.1:${port}/followed` });
    res.write('a body that never ends');
  });
  beforeAll(async () => {
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  it('asks the given address for the hostname, and does not follow the redirect', async () => {
    // example.com is never looked up: the request lands on this local server.
    const answer = await probe(
      'http',
      MAIN,
      '127.0.0.1',
      AbortSignal.timeout(2_000),
      port,
    );
    expect(answer).toEqual({
      status: 301,
      location: `http://127.0.0.1:${port}/followed`,
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(requests).toEqual([{ host: MAIN, url: '/' }]);
  });

  it('gives up at the timeout', async () => {
    await expect(
      probe(
        'http',
        'slow.example',
        '127.0.0.1',
        AbortSignal.timeout(100),
        port,
      ),
    ).rejects.toThrow();
  });
});
