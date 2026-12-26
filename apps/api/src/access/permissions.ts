import type { MemberRole } from '../generated/prisma/client.js';

const EVERYONE = ['OWNER', 'ADMIN', 'EDITOR', 'WRITER'] as const;
const MEMBERS = ['OWNER', 'ADMIN', 'EDITOR'] as const;
const ADMINS = ['OWNER', 'ADMIN'] as const;
const OWNER = ['OWNER'] as const;

/**
 * The permission matrix from docs/backend.md. Routes ask for a permission,
 * never a role, so changing who can do what is a one-line edit here.
 * People see EDITOR as "Member" and WRITER as "Contributor" (see roles.ts).
 * Rules that depend on the target (a contributor and a published post, an
 * admin and the owner) are checked in the service.
 */
const MATRIX = {
  'publication.read': EVERYONE,
  'posts.edit': EVERYONE, // contributors: only posts that were never published
  'templates.edit': EVERYONE, // email templates; website templates need website.edit
  'authors.guests': EVERYONE, // add and edit guest authors (no login)
  'assets.upload': EVERYONE, // logos, covers, avatars

  'publication.update': MEMBERS,
  'posts.publish': MEMBERS,
  'posts.delete': MEMBERS, // any post; contributors delete their own unpublished drafts
  'templates.delete': MEMBERS, // removing the default template changes the email settings
  'authors.manage': MEMBERS, // any profile, and linking one to a team member
  'categories.manage': MEMBERS,
  'forms.read': MEMBERS, // responses contain visitors' personal data
  'forms.manage': MEMBERS,
  'website.edit': MEMBERS,
  'subscribers.manage': MEMBERS,
  'subscribers.import': MEMBERS,
  'analytics.read': MEMBERS,
  'publinnPlan.read': MEMBERS, // what the owner's Publinn plan allows here

  'members.manage': ADMINS, // never the owner
  'imports.run': ADMINS,
  'domains.manage': ADMINS,
  'subscribers.suppress': ADMINS, // import a do-not-send list
  'subscribers.export': ADMINS,
  'subscribers.exportRecords': ADMINS,
  'subscribers.remove': ADMINS, // bulk-unsubscribe or permanently delete subscribers
  'plans.manage': ADMINS, // paid plans, and seeing whether Stripe is connected

  'publication.delete': OWNER,
  'publication.transfer': OWNER,
  'payments.connect': OWNER, // their own Stripe account receives the money
  'publinnPlan.manage': OWNER, // their account's Publinn plan, and how much of it is used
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
