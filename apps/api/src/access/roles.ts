import type { MemberRole } from '../generated/prisma/client.js';

/** What people see for each stored role. The stored names stay as they are. */
export const ROLE_LABELS: Record<MemberRole, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  EDITOR: 'Member',
  WRITER: 'Contributor',
};

/** "an Admin", "a Member". */
export function roleWithArticle(role: MemberRole): string {
  const label = ROLE_LABELS[role];
  return `${/^[AO]/.test(label) ? 'an' : 'a'} ${label}`;
}
