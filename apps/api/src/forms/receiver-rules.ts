import { hasPermission } from '../access/permissions.js';
import type {
  FormReceiverBlock,
  MemberRole,
} from '../generated/prisma/client.js';

export const MAX_RECEIVERS = 10;

/** An active team member. */
export interface ReceiverMember {
  userId: string;
  email: string;
  role: MemberRole;
  emailVerified: boolean;
}

/** What is stored about one address (see FormReceiver in the schema). */
export interface ReceiverRow {
  id: string;
  email: string;
  userId: string | null;
  addedAt: Date | null;
  removedAt: Date | null;
  confirmedAt: Date | null;
  stoppedAt: Date | null;
  blockedReason: FormReceiverBlock | null;
}

/** Only ACTIVE receivers are emailed. */
export type ReceiverStatus =
  'ACTIVE' | 'PENDING' | 'STOPPED' | FormReceiverBlock;

export interface Receiver {
  /** The stored row's id, or the user id for the Owner, who needs no row. */
  id: string;
  email: string;
  status: ReceiverStatus;
  /** On the list because they own the publication. */
  owner: boolean;
  /** The active team member with this address, if any. */
  member: ReceiverMember | null;
  /** The stored row, which the link to stop these emails names. */
  rowId: string | null;
  /** Can read messages and change this list in the dashboard, so needs no link to stop. */
  canManage: boolean;
}

/**
 * The receiver list, worked out from who is on the team right now. That is why nothing
 * has to be updated when someone leaves or the publication changes hands:
 *  - the current Owner is on it unless they, or the Owner entry, were removed;
 *  - a team member's address counts only while they are active and verified;
 *  - any other address counts only once it was confirmed through an emailed link.
 */
export function receiverList(
  includeOwner: boolean,
  rows: ReceiverRow[],
  members: ReceiverMember[],
): Receiver[] {
  const rowOf = new Map(rows.map((row) => [row.email, row]));
  const memberOf = new Map(members.map((member) => [member.email, member]));
  const owners = members.filter(
    ({ role, email }) =>
      includeOwner && role === 'OWNER' && !rowOf.get(email)?.removedAt,
  );
  const added = rows
    .filter(
      ({ addedAt, email }) =>
        addedAt && !owners.some((owner) => owner.email === email),
    )
    .sort((a, b) => a.addedAt!.getTime() - b.addedAt!.getTime());

  const entry = (
    id: string,
    email: string,
    owner: boolean,
    row: ReceiverRow | undefined,
  ): Receiver => {
    const member = memberOf.get(email) ?? null;
    return {
      id,
      email,
      status: statusOf(row, member),
      owner,
      member,
      rowId: row?.id ?? null,
      canManage: !!member && hasPermission(member.role, 'forms.read'),
    };
  };
  return [
    ...owners.map((o) => entry(o.userId, o.email, true, rowOf.get(o.email))),
    ...added.map((row) => entry(row.id, row.email, false, row)),
  ];
}

function statusOf(
  row: ReceiverRow | undefined,
  member: ReceiverMember | null,
): ReceiverStatus {
  if (row?.blockedReason) return row.blockedReason;
  // They asked us to stop. Being added again isn't enough: they have to confirm.
  if (row?.stoppedAt)
    return row.addedAt && row.addedAt > row.stoppedAt ? 'PENDING' : 'STOPPED';
  if (member?.emailVerified) return 'ACTIVE';
  // Confirmed as a member: that ends with their membership.
  const confirmed =
    !!row?.confirmedAt && (!row.userId || row.userId === member?.userId);
  return confirmed ? 'ACTIVE' : 'PENDING';
}
