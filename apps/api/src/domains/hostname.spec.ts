import { checkHostname, mainDomainOf } from './hostname.js';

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

  it('turns a main domain into its www. address', () => {
    for (const [typed, hostname] of [
      ['example.com', 'www.example.com'],
      [' Example.COM. ', 'www.example.com'],
      ['bücher.de', 'www.xn--bcher-kva.de'],
      ['example.co.uk', 'www.example.co.uk'],
      ['example.com.au', 'www.example.com.au'],
      ['example.uk.com', 'www.example.uk.com'], // names sold under a private suffix
      ['a.b', 'www.a.b'], // an ending the list doesn't know
    ])
      expect(check(typed)).toEqual({ hostname });
  });

  it('keeps www. addresses as typed', () => {
    for (const hostname of [
      'www.example.com',
      'www.example.co.uk',
      'www.github.io', // for the owner of a private suffix
    ])
      expect(check(hostname)).toEqual({ hostname });
  });

  it('rejects shared endings', () => {
    for (const ending of [
      'co.uk',
      'www.co.uk',
      'com.au',
      'uk.com',
      'github.io',
    ])
      expect(check(ending)).toEqual({ problem: 'public_suffix' });
  });

  it('leaves main domains alone for email sending', () => {
    for (const hostname of [
      'example.com',
      'example.co.uk',
      'news.example.com',
    ])
      expect(
        checkHostname(hostname, 'moneyvaa.com', { allowRoot: true }),
      ).toEqual({ hostname });
  });

  it.each(['co.uk', 'github.io'])('rejects %s for email sending', (hostname) => {
    expect(checkHostname(hostname, 'moneyvaa.com', { allowRoot: true })).toEqual({
      problem: 'public_suffix',
    });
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
      'localdomain',
    ])
      expect(check(bad)).toEqual({ problem: 'invalid' });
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

describe('mainDomainOf', () => {
  it('finds the main domain behind a www. site only', () => {
    for (const [hostname, main] of [
      ['www.example.com', 'example.com'],
      ['www.example.co.uk', 'example.co.uk'],
      ['www.example.uk.com', 'example.uk.com'],
      ['www.github.io', 'github.io'],
      ['news.example.com', null],
      ['www.news.example.com', null],
      ['example.co.uk', null], // added before main domains were recognised
      ['www.co.uk', null],
    ] as const)
      expect(mainDomainOf(hostname)).toBe(main);
  });
});
