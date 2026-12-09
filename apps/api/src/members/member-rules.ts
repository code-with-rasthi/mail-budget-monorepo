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

/**
 * Who may change whom. Pure, so every rule is unit tested:
 * - anyone may leave (remove themselves)
 * - otherwise you need members.manage (owner or admin)
 * - admins can't touch owners or make anyone an owner
 * - nobody can suspend themselves
 * - the last active owner can't be demoted, suspended or removed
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
      message: 'Only owners and admins can manage members',
    };
  }
  if (actor.role !== 'OWNER' && !selfLeave) {
    if (target.role === 'OWNER') {
      return {
        status: 403,
        code: 'cannot_manage_owner',
        message: 'Only an owner can change another owner',
      };
    }
    if (change.kind === 'role' && change.to === 'OWNER') {
      return {
        status: 403,
        code: 'cannot_grant_owner',
        message: 'Only an owner can make someone an owner',
      };
    }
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
        'A publication needs at least one active owner. Make someone else an owner first.',
    };
  }
  return null;
}

/** Whether `actor` may invite someone with `role` (admins can't invite owners). */
export function canInviteAs(actorRole: MemberRole, role: MemberRole): boolean {
  return (
    hasPermission(actorRole, 'members.manage') &&
    (role !== 'OWNER' || actorRole === 'OWNER')
  );
}
