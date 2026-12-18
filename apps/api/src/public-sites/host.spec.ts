import { normalizeHost, parseSiteHost } from './host.js';

const roots = ['mailbudget.app', 'localhost'];

describe('normalizeHost', () => {
  it('lowercases and drops the port and trailing dot', () => {
    expect(normalizeHost('News.Example.COM.:443')).toBe('news.example.com');
  });

  it('rejects IP addresses and malformed names', () => {
    expect(normalizeHost('127.0.0.1:3000')).toBeNull();
    expect(normalizeHost('[::1]:3000')).toBeNull();
    expect(normalizeHost('bad_host.com')).toBeNull();
    expect(normalizeHost('-x.com')).toBeNull();
    expect(normalizeHost('')).toBeNull();
  });
});

describe('parseSiteHost', () => {
  it('reads one label under a root as a publication slug', () => {
    expect(parseSiteHost('jane.mailbudget.app', roots)).toEqual({
      kind: 'subdomain',
      slug: 'jane',
    });
    expect(parseSiteHost('jane-weekly.localhost:3000', roots)).toEqual({
      kind: 'subdomain',
      slug: 'jane-weekly',
    });
  });

  it('is not a site for the roots, our own names or deeper subdomains', () => {
    for (const host of [
      'mailbudget.app',
      'localhost:3000',
      'app.mailbudget.app',
      'api.mailbudget.app',
      'www.mailbudget.app',
      'a.b.mailbudget.app',
      'x.mailbudget.app', // too short to be a slug
    ])
      expect(parseSiteHost(host, roots)).toBeNull();
  });

  it('treats any other dotted host as a custom domain', () => {
    expect(parseSiteHost('news.janesite.com', roots)).toEqual({
      kind: 'custom',
      hostname: 'news.janesite.com',
    });
    expect(parseSiteHost('intranet', roots)).toBeNull();
  });

  it('does not match a root that is only a suffix of another name', () => {
    expect(parseSiteHost('evilmailbudget.app', roots)).toEqual({
      kind: 'custom',
      hostname: 'evilmailbudget.app',
    });
  });
});
