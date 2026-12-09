import { canInviteAs, checkMemberChange } from './member-rules.js';

const owner = { userId: 'o1', role: 'OWNER' as const };
const admin = { userId: 'a1', role: 'ADMIN' as const };
const writer = { userId: 'w1', role: 'WRITER' as const };
const active = (
  userId: string,
  role: 'OWNER' | 'ADMIN' | 'EDITOR' | 'WRITER',
) => ({ userId, role, status: 'ACTIVE' as const });

describe('checkMemberChange', () => {
  it('lets an owner change anyone, including other owners', () => {
    expect(
      checkMemberChange(
        owner,
        active('o2', 'OWNER'),
        { kind: 'role', to: 'EDITOR' },
        2,
      ),
    ).toBeNull();
    expect(
      checkMemberChange(
        owner,
        active('e1', 'EDITOR'),
        { kind: 'role', to: 'OWNER' },
        1,
      ),
    ).toBeNull();
  });

  it('lets an admin manage non-owners but not owners', () => {
    expect(
      checkMemberChange(
        admin,
        active('e1', 'EDITOR'),
        { kind: 'role', to: 'ADMIN' },
        1,
      ),
    ).toBeNull();
    expect(
      checkMemberChange(admin, active('o1', 'OWNER'), { kind: 'remove' }, 2)
        ?.code,
    ).toBe('cannot_manage_owner');
    expect(
      checkMemberChange(
        admin,
        active('e1', 'EDITOR'),
        { kind: 'role', to: 'OWNER' },
        1,
      )?.code,
    ).toBe('cannot_grant_owner');
  });

  it('stops writers and editors managing others, but lets anyone leave', () => {
    expect(
      checkMemberChange(writer, active('e1', 'EDITOR'), { kind: 'remove' }, 1)
        ?.code,
    ).toBe('forbidden');
    expect(
      checkMemberChange(
        writer,
        active('w1', 'WRITER'),
        { kind: 'role', to: 'ADMIN' },
        1,
      )?.code,
    ).toBe('forbidden');
    expect(
      checkMemberChange(writer, active('w1', 'WRITER'), { kind: 'remove' }, 1),
    ).toBeNull();
  });

  it('protects the last active owner', () => {
    for (const change of [
      { kind: 'role', to: 'ADMIN' },
      { kind: 'status', to: 'SUSPENDED' },
      { kind: 'remove' },
    ] as const) {
      expect(
        checkMemberChange(owner, active('o1', 'OWNER'), change, 1)?.code,
      ).not.toBeNull();
    }
    expect(
      checkMemberChange(owner, active('o1', 'OWNER'), { kind: 'remove' }, 1)
        ?.code,
    ).toBe('last_owner');
    expect(
      checkMemberChange(owner, active('o1', 'OWNER'), { kind: 'remove' }, 2),
    ).toBeNull();
    // A suspended owner doesn't count, and changing them doesn't hit the rule.
    expect(
      checkMemberChange(
        owner,
        { userId: 'o2', role: 'OWNER', status: 'SUSPENDED' },
        { kind: 'remove' },
        1,
      ),
    ).toBeNull();
  });

  it('does not let anyone suspend themselves', () => {
    expect(
      checkMemberChange(
        admin,
        active('a1', 'ADMIN'),
        { kind: 'status', to: 'SUSPENDED' },
        1,
      )?.code,
    ).toBe('cannot_suspend_self');
  });
});

describe('canInviteAs', () => {
  it('lets owners invite anyone and admins anyone but owners', () => {
    expect(canInviteAs('OWNER', 'OWNER')).toBe(true);
    expect(canInviteAs('ADMIN', 'ADMIN')).toBe(true);
    expect(canInviteAs('ADMIN', 'OWNER')).toBe(false);
    expect(canInviteAs('EDITOR', 'WRITER')).toBe(false);
  });
});
