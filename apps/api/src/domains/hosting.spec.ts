import {
  CloudflareHosting,
  DomainTakenError,
  fromCloudflare,
} from './hosting.js';

describe('fromCloudflare', () => {
  const base = {
    id: 'h1',
    status: 'pending',
    ssl: { status: 'pending_validation' },
  };

  it('is active only when the hostname and certificate are both active', () => {
    expect(fromCloudflare({ ...base, status: 'active' }).state).toBe('pending');
    expect(
      fromCloudflare({ ...base, status: 'active', ssl: { status: 'active' } })
        .state,
    ).toBe('active');
  });

  it('fails on blocked or moved hostnames and timed-out certificates', () => {
    expect(fromCloudflare({ ...base, status: 'moved' }).state).toBe('failed');
    expect(fromCloudflare({ ...base, status: 'blocked' }).state).toBe('failed');
    expect(
      fromCloudflare({ ...base, ssl: { status: 'validation_timed_out' } })
        .state,
    ).toBe('failed');
  });

  it('collects errors and the ownership TXT record', () => {
    const d = fromCloudflare({
      ...base,
      verification_errors: ['custom hostname does not CNAME to this zone.'],
      ssl: {
        status: 'pending_validation',
        validation_errors: [{ message: 'CAA blocks issuance' }, {}],
      },
      ownership_verification: {
        type: 'txt',
        name: '_cf-custom-hostname.news.example.com',
        value: 'abc',
      },
    });
    expect(d.errors).toEqual([
      'custom hostname does not CNAME to this zone.',
      'CAA blocks issuance',
    ]);
    expect(d.ownership).toEqual({
      name: '_cf-custom-hostname.news.example.com',
      value: 'abc',
    });
  });
});

describe('CloudflareHosting', () => {
  const reply = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

  it('creates a hostname with HTTP validation and the bearer token', async () => {
    const fetchImpl = vi.fn(() =>
      reply(200, {
        success: true,
        errors: [],
        result: {
          id: 'h1',
          status: 'pending',
          ssl: { status: 'initializing' },
        },
      }),
    );
    const cf = new CloudflareHosting(
      'tok',
      'zone1',
      fetchImpl as unknown as typeof fetch,
    );
    await expect(cf.create('news.example.com')).resolves.toMatchObject({
      id: 'h1',
      state: 'pending',
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      'https://api.cloudflare.com/client/v4/zones/zone1/custom_hostnames',
    );
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer tok',
    );
    expect(JSON.parse(init.body as string)).toMatchObject({
      hostname: 'news.example.com',
      ssl: { method: 'http', type: 'dv' },
    });
  });

  it('reports a hostname taken elsewhere', async () => {
    const fetchImpl = vi.fn(() =>
      reply(409, {
        success: false,
        errors: [{ code: 1406, message: 'Duplicate custom hostname found.' }],
      }),
    );
    const cf = new CloudflareHosting(
      'tok',
      'zone1',
      fetchImpl as unknown as typeof fetch,
    );
    await expect(cf.create('news.example.com')).rejects.toBeInstanceOf(
      DomainTakenError,
    );
  });

  it('treats a missing hostname as gone, and removing it as done', async () => {
    const fetchImpl = vi.fn(() =>
      reply(404, {
        success: false,
        errors: [{ code: 1436, message: 'not found' }],
      }),
    );
    const cf = new CloudflareHosting(
      'tok',
      'zone1',
      fetchImpl as unknown as typeof fetch,
    );
    await expect(cf.get('h1')).resolves.toBeNull();
    await expect(cf.remove('h1')).resolves.toBeUndefined();
  });
});
