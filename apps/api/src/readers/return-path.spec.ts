import { safeReturnPath } from './return-path.js';

describe('safeReturnPath', () => {
  it.each(['/', '/articles/a-story', '/subscribe/plan?from=x#top'])('keeps %s', (path) => {
    expect(safeReturnPath(path)).toBe(path);
  });
  it.each([
    undefined, '', 'articles', 'https://evil.test/', '//evil.test', '/\\evil.test', '/\t/evil.test',
    '/\n/evil.test', '/\r/evil.test', '/\t/[bad', '/a\u0000',
    '/a/..//evil.test', '/..//evil.test', 'javascript:alert(1)', '/' + 'a'.repeat(600),
  ])('sends %j home', (path) => {
    expect(safeReturnPath(path)).toBe('/');
  });
});
