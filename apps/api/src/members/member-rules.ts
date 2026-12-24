import type { MemberRole, MemberStatus } from '../generated/prisma/client.js';
import { hasPermission } from '../access/permissions.js';

export type MemberChange =
  | { kind: 'role'; to: MemberRole }
  | { kind: 'status'; to: MemberStatus }
  | { kind: 'remove' };

export interface MemberRuleError {
  status: 403 | 409;
  code: string;
  message: string;
}

export const CANNOT_GRANT_OWNER = {
  status: 403,
  code: 'cannot_grant_owner',
  message:
    'A publication has one Owner. The Owner can transfer ownership to an active team member.',
} as const satisfies MemberRuleError;

/**
 * Who may change whom. Pure, so every rule is unit tested:
 * - anyone may leave (remove themselves)
 * - otherwise you need members.manage (owner or admin)
 * - admins change and remove anyone except an owner
 * - nobody is made an owner here: ownership moves with MembersService.transferOwnership
 * - nobody can suspend themselves
 * - the last active owner can't be demoted, suspended or removed
 * A publication that already had several owners keeps them: they can change each
 * other or step down until one is left.
 */
export function checkMemberChange(
  actor: { userId: string; role: MemberRole },
  target: { userId: string; role: MemberRole; status: MemberStatus },
  change: MemberChange,
  activeOwners: number,
): MemberRuleError | null {
  const isSelf = actor.userId === target.userId;
  const selfLeave = isSelf && change.kind === 'remove';

  if (!selfLeave && !hasPermission(actor.role, 'members.manage')) {
    return {
      status: 403,
      code: 'forbidden',
      message: 'Only the Owner and Admins can manage the team',
    };
  }
  if (actor.role !== 'OWNER' && !selfLeave) {
    if (target.role === 'OWNER') {
      return {
        status: 403,
        code: 'cannot_manage_owner',
        message: 'Admins can’t change or remove the Owner',
      };
    }
  }
  if (
    change.kind === 'role' &&
    change.to === 'OWNER' &&
    target.role !== 'OWNER'
  ) {
    return CANNOT_GRANT_OWNER;
  }
  if (isSelf && change.kind === 'status' && change.to === 'SUSPENDED') {
    return {
      status: 403,
      code: 'cannot_suspend_self',
      message: "You can't suspend yourself",
    };
  }

  const losesOwnership =
    (change.kind === 'role' && change.to !== 'OWNER') ||
    (change.kind === 'status' && change.to === 'SUSPENDED') ||
    change.kind === 'remove';
  if (
    target.role === 'OWNER' &&
    target.status === 'ACTIVE' &&
    losesOwnership &&
    activeOwners <= 1
  ) {
    return {
      status: 409,
      code: 'last_owner',
      message:
        'A publication needs an active Owner. Transfer ownership to someone else first.',
    };
  }
  return null;
}

/**
 * The role an invitation gives. Nobody can be invited as an owner any more; an
 * owner invitation sent before that rule joins as an admin.
 */
export function invitedRole(role: MemberRole): Exclude<MemberRole, 'OWNER'> {
  return role === 'OWNER' ? 'ADMIN' : role;
}
