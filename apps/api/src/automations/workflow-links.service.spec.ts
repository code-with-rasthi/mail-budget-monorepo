import { existsSync, globSync } from 'node:fs';
import { resolve } from 'node:path';
import { SITE_ACTIONS, SITE_PAGES } from './workflow-links.service.js';

/** The web app's own routes on every website. */
const root = resolve(import.meta.dirname, '../../../web/src/app/sites/[host]');

describe('built-in website addresses', () => {
  it('are the routes that the web app has', () => {
    expect(existsSync(root)).toBe(true);
    const paths = (file: string) => globSync(`subscribe/**/${file}`, { cwd: root }).map((path) => `/${path.replace(`/${file}`, '')}`).toSorted();
    expect([...SITE_PAGES].filter((path) => path !== '/my-account').toSorted()).toEqual(paths('page.tsx'));
    expect([...SITE_ACTIONS].toSorted()).toEqual(paths('route.ts'));
  });
});
