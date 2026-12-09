import { hasPermission, permissionsFor } from './permissions.js';

describe('permission matrix', () => {
  it.each([
    ['OWNER', 'publication.delete', true],
    ['ADMIN', 'publication.delete', false],
    ['ADMIN', 'members.manage', true],
    ['EDITOR', 'members.manage', false],
    ['EDITOR', 'posts.publish', true],
    ['WRITER', 'posts.publish', false],
    ['WRITER', 'posts.edit', true],
    ['WRITER', 'authors.manage', false],
    ['EDITOR', 'domains.manage', false],
  ] as const)('%s → %s = %s', (role, permission, expected) => {
    expect(hasPermission(role, permission)).toBe(expected);
  });

  it('every role can read the workspace', () => {
    for (const role of ['OWNER', 'ADMIN', 'EDITOR', 'WRITER'] as const) {
      expect(permissionsFor(role)).toContain('publication.read');
    }
  });
});
