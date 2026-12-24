import {
  receiverList,
  type ReceiverMember,
  type ReceiverRow,
} from './receiver-rules.js';

const past = new Date('2026-01-01');
const later = new Date('2026-01-02');
const member = (
  name: string,
  extra: Partial<ReceiverMember> = {},
): ReceiverMember => ({
  userId: `user-${name}`,
  email: `${name}@team.test`,
  role: 'EDITOR',
  emailVerified: true,
  ...extra,
});
const owner = member('owner', { role: 'OWNER' });
const row = (email: string, extra: Partial<ReceiverRow> = {}): ReceiverRow => ({
  id: `row-${email}`,
  email,
  userId: null,
  addedAt: past,
  removedAt: null,
  confirmedAt: null,
  stoppedAt: null,
  blockedReason: null,
  ...extra,
});
const statuses = (...args: Parameters<typeof receiverList>) =>
  receiverList(...args).map(({ email, status }) => `${email} ${status}`);

describe('receiver list', () => {
  it('starts with the Owner, without anything stored', () => {
    expect(receiverList(true, [], [owner, member('cy')])).toEqual([
      expect.objectContaining({
        id: owner.userId,
        email: owner.email,
        status: 'ACTIVE',
        owner: true,
        canManage: true,
      }),
    ]);
  });

  it('asks an Owner with an unverified address to confirm it first', () => {
    const unverified = { ...owner, emailVerified: false };
    expect(statuses(true, [], [unverified])).toEqual([
      'owner@team.test PENDING',
    ]);
    const confirmed = row(owner.email, {
      addedAt: null,
      confirmedAt: past,
      userId: owner.userId,
    });
    expect(statuses(true, [confirmed], [unverified])).toEqual([
      'owner@team.test ACTIVE',
    ]);
  });

  it('follows the ownership, unless the Owner was taken off the list', () => {
    const before = { ...owner, role: 'ADMIN' as const };
    const next = member('next', { role: 'OWNER' });
    expect(statuses(true, [], [before, next])).toEqual([
      'next@team.test ACTIVE',
    ]);
    expect(statuses(false, [], [before, next])).toEqual([]);
    // Removed as a member earlier: becoming the Owner doesn't bring them back.
    const removed = row(next.email, { addedAt: null, removedAt: past });
    expect(statuses(true, [removed], [before, next])).toEqual([]);
  });

  it('lists an Owner who was also added by hand once', () => {
    expect(receiverList(true, [row(owner.email)], [owner])).toHaveLength(1);
  });

  it('needs a confirmation from everyone but verified team members', () => {
    const rows = [
      row('stranger@else.test'),
      row('desk@else.test', { confirmedAt: past }),
      row('cy@team.test'),
      row('new@team.test'),
    ];
    const team = [member('cy'), member('new', { emailVerified: false })];
    expect(statuses(true, rows, team)).toEqual([
      'stranger@else.test PENDING',
      'desk@else.test ACTIVE',
      'cy@team.test ACTIVE',
      'new@team.test PENDING',
    ]);
  });

  it('drops a member who left, also one who confirmed while on the team', () => {
    const rows = [
      row('cy@team.test'),
      row('new@team.test', { confirmedAt: past, userId: 'user-new' }),
    ];
    expect(
      statuses(true, rows, [
        member('cy'),
        member('new', { emailVerified: false }),
      ]),
    ).toEqual(['cy@team.test ACTIVE', 'new@team.test ACTIVE']);
    expect(statuses(true, rows, [])).toEqual([
      'cy@team.test PENDING',
      'new@team.test PENDING',
    ]);
  });

  it('respects a stop, a bounce and a complaint', () => {
    const team = [member('cy', { role: 'WRITER' })];
    expect(
      statuses(true, [row('cy@team.test', { stoppedAt: later })], team),
    ).toEqual(['cy@team.test STOPPED']);
    // Added again after they stopped: they have to agree, team member or not.
    expect(
      statuses(
        true,
        [row('cy@team.test', { stoppedAt: past, addedAt: later })],
        team,
      ),
    ).toEqual(['cy@team.test PENDING']);
    for (const blockedReason of ['BOUNCED', 'COMPLAINED'] as const)
      expect(
        statuses(
          true,
          [row('cy@team.test', { confirmedAt: past, blockedReason })],
          team,
        ),
      ).toEqual([`cy@team.test ${blockedReason}`]);
  });

  it('knows who can change the list in the dashboard', () => {
    const list = receiverList(
      false,
      [row('cy@team.test'), row('dee@team.test'), row('x@else.test')],
      [member('cy'), member('dee', { role: 'WRITER' })],
    );
    expect(list.map(({ canManage }) => canManage)).toEqual([
      true,
      false,
      false,
    ]);
  });
});
