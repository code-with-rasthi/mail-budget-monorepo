import {
  hasPermission,
  permissionsFor,
  type Permission,
} from './permissions.js';
import { ROLE_LABELS, roleWithArticle } from './roles.js';

const ROLES = ['OWNER', 'ADMIN', 'EDITOR', 'WRITER'] as const;

// Every permission: Owner, Admin, Member (EDITOR), Contributor (WRITER).
const TABLE: Record<Permission, [boolean, boolean, boolean, boolean]> = {
  'publication.read': [true, true, true, true],
  'posts.edit': [true, true, true, true],
  'templates.edit': [true, true, true, true],
  'authors.guests': [true, true, true, true],
  'assets.upload': [true, true, true, true],

  'publication.update': [true, true, true, false],
  'posts.publish': [true, true, true, false],
  'posts.delete': [true, true, true, false],
  'templates.delete': [true, true, true, false],
  'authors.manage': [true, true, true, false],
  'categories.manage': [true, true, true, false],
  'forms.read': [true, true, true, false],
  'forms.manage': [true, true, true, false],
  'website.edit': [true, true, true, false],
  'subscribers.manage': [true, true, true, false],
  'subscribers.import': [true, true, true, false],
  'analytics.read': [true, true, true, false],
  'publinnPlan.read': [true, true, true, false],

  'members.manage': [true, true, false, false],
  'imports.run': [true, true, false, false],
  'domains.manage': [true, true, false, false],
  'subscribers.suppress': [true, true, false, false],
  'subscribers.export': [true, true, false, false],
  'subscribers.exportRecords': [true, true, false, false],
  'subscribers.remove': [true, true, false, false],
  'plans.manage': [true, true, false, false],

  'publication.delete': [true, false, false, false],
  'publication.transfer': [true, false, false, false],
  'payments.connect': [true, false, false, false],
  'publinnPlan.manage': [true, false, false, false],
};

describe('permission matrix', () => {
  it.each(
    Object.entries(TABLE).flatMap(([permission, allowed]) =>
      ROLES.map(
        (role, i) => [role, permission as Permission, allowed[i]] as const,
      ),
    ),
  )('%s → %s = %s', (role, permission, expected) => {
    expect(hasPermission(role, permission)).toBe(expected);
    expect(permissionsFor(role).includes(permission)).toBe(expected);
  });

  it('covers every permission there is', () => {
    expect(permissionsFor('OWNER').sort()).toEqual(Object.keys(TABLE).sort());
  });
});

describe('role names', () => {
  it('shows the four roles people know', () => {
    expect(ROLES.map((role) => ROLE_LABELS[role])).toEqual([
      'Owner',
      'Admin',
      'Member',
      'Contributor',
    ]);
    expect(ROLES.map(roleWithArticle)).toEqual([
      'an Owner',
      'an Admin',
      'a Member',
      'a Contributor',
    ]);
  });
});
