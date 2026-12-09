import {
  freePath,
  normalizePath,
  pathFromTitle,
  pathProblem,
} from './page-paths.js';

describe('page paths', () => {
  it('normalizes like the editor', () => {
    expect(normalizePath(' /About-Us/ ')).toBe('/about-us');
    expect(normalizePath('')).toBe('/');
  });

  it('keeps / for the home page only', () => {
    expect(pathProblem('/', true)).toBeNull();
    expect(pathProblem('/home', true)).toMatch(/must stay/);
    expect(pathProblem('/', false)).toMatch(/Only the home page/);
  });

  it.each([
    ['/about-us', null],
    ['/team/leaders', null],
    ['/about_us', /letters, numbers and hyphens/],
    ['/-about', /letters, numbers and hyphens/],
    ['/admin', /reserved/],
    ['/api/v2', /reserved/],
  ])('%s', (path, problem) => {
    const result = pathProblem(path, false);
    if (problem) expect(result).toMatch(problem);
    else expect(result).toBeNull();
  });

  it('makes free paths from titles', () => {
    expect(pathFromTitle('Café & Contact')).toBe('/cafe-contact');
    expect(pathFromTitle('!!!')).toBe('/new-page');
    expect(pathFromTitle('Admin')).toBe('/admin-page');
    expect(freePath('/about', new Set(['/about', '/about-2']))).toBe(
      '/about-3',
    );
  });
});
