import { MemberRole } from '../generated/prisma/client.js';

/**
 * The permission matrix from docs/backend.md. Routes ask for a permission,
 * never a role, so changing who can do what is a one-line edit here.
 * Rules that depend on the target (a writer editing only their own drafts or
 * byline, an admin not touching owners) are checked in the service.
 */
const MATRIX = {
  'publication.read': ['OWNER', 'ADMIN', 'EDITOR', 'WRITER'],
  'publication.update': ['OWNER', 'ADMIN'],
  'publication.delete': ['OWNER'],
  'members.manage': ['OWNER', 'ADMIN'], // admins: non-owner roles only
  'authors.manage': ['OWNER', 'ADMIN', 'EDITOR'], // writers: own linked profile only
  'posts.edit': ['OWNER', 'ADMIN', 'EDITOR', 'WRITER'], // writers: own drafts only
  'posts.publish': ['OWNER', 'ADMIN', 'EDITOR'], // writers submit for review
  'categories.manage': ['OWNER', 'ADMIN', 'EDITOR'],
  'forms.read': ['OWNER', 'ADMIN', 'EDITOR'], // responses contain visitors' personal data
  'forms.manage': ['OWNER', 'ADMIN'],
  'imports.run': ['OWNER', 'ADMIN'],
  'website.edit': ['OWNER', 'ADMIN', 'EDITOR'],
  'templates.edit': ['OWNER', 'ADMIN', 'EDITOR'],
  'subscribers.manage': ['OWNER', 'ADMIN'],
  'subscribers.transfer': ['OWNER', 'ADMIN'],
  'subscribers.exportRecords': ['OWNER', 'ADMIN'],
  'analytics.read': ['OWNER', 'ADMIN', 'EDITOR'],
  'domains.manage': ['OWNER', 'ADMIN'],
  'assets.upload': ['OWNER', 'ADMIN', 'EDITOR', 'WRITER'], // logos, covers, avatars
} as const satisfies Record<string, readonly MemberRole[]>;

export type Permission = keyof typeof MATRIX;

export function hasPermission(
  role: MemberRole,
  permission: Permission,
): boolean {
  return (MATRIX[permission] as readonly MemberRole[]).includes(role);
}

export function permissionsFor(role: MemberRole): Permission[] {
  return (Object.keys(MATRIX) as Permission[]).filter((p) =>
    hasPermission(role, p),
  );
}
