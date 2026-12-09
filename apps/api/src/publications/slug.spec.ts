import { slugify, slugProblem } from './slug.js';

describe('slugs', () => {
  it.each([
    ['Café Weekly!', 'cafe-weekly'],
    ['  The   AI  Letter ', 'the-ai-letter'],
    ['日本', ''],
    ['x'.repeat(60), 'x'.repeat(40)],
  ])('slugify(%j) = %j', (name, slug) => expect(slugify(name)).toBe(slug));

  it.each([
    ['cafe-weekly', null],
    ['abc', null],
    ['ab', 'invalid'],
    ['-abc', 'invalid'],
    ['abc-', 'invalid'],
    ['a--b', 'invalid'],
    ['Abc', 'invalid'],
    ['www', 'reserved'],
    ['admin', 'reserved'],
  ])('slugProblem(%j) = %j', (slug, problem) =>
    expect(slugProblem(slug)).toBe(problem),
  );
});
