import { checkHostname } from './hostname.js';

const check = (h: string) => checkHostname(h, 'moneyvaa.com');

describe('checkHostname', () => {
  it('accepts subdomains and normalizes them', () => {
    expect(check('news.example.com')).toEqual({ hostname: 'news.example.com' });
    expect(check('  News.Example.COM. ')).toEqual({
      hostname: 'news.example.com',
    });
    expect(check('blog.example.co.uk')).toEqual({
      hostname: 'blog.example.co.uk',
    });
  });

  it('converts international names to punycode', () => {
    expect(check('blog.bücher.de')).toEqual({
      hostname: 'blog.xn--bcher-kva.de',
    });
  });

  it('rejects root domains', () => {
    expect(check('example.com')).toEqual({ problem: 'root_domain' });
  });

  it('rejects URLs, ports, paths and bad labels', () => {
    for (const bad of [
      'https://news.example.com',
      'news.example.com/blog',
      'news.example.com:8080',
      'news..example.com',
      '-news.example.com',
      'news example.com',
      '',
      '10.0.0.1',
      'a.b',
    ])
      expect(check(bad)).toEqual({
        problem: bad === 'a.b' ? 'root_domain' : 'invalid',
      });
  });

  it('rejects the platform’s own domains and localhost', () => {
    expect(check('jane.moneyvaa.com')).toEqual({ problem: 'platform_domain' });
    expect(check('moneyvaa.com')).toEqual({ problem: 'platform_domain' });
    expect(check('app.localhost')).toEqual({ problem: 'platform_domain' });
  });

  it('rejects wildcards', () => {
    expect(check('*.example.com')).toEqual({ problem: 'wildcard' });
  });
});
