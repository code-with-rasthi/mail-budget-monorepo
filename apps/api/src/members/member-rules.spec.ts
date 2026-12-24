import {
  checkMemberChange,
  invitedRole,
  type MemberChange,
} from './member-rules.js';

type Role = 'OWNER' | 'ADMIN' | 'EDITOR' | 'WRITER';
const actor = (role: Role) => ({ userId: 'me', role });
const other = (role: Role, status: 'ACTIVE' | 'SUSPENDED' = 'ACTIVE') => ({
  userId: 'other',
  role,
  status,
});
const self = (role: Role) => ({
  userId: 'me',
  role,
  status: 'ACTIVE' as const,
});
const check = (
  who: Role,
  target: ReturnType<typeof other>,
  change: MemberChange,
  activeOwners = 1,
) => checkMemberChange(actor(who), target, change, activeOwners)?.code ?? null;

const toAdmin = { kind: 'role', to: 'ADMIN' } as const;
const toMember = { kind: 'role', to: 'EDITOR' } as const;
const toOwner = { kind: 'role', to: 'OWNER' } as const;
const suspend = { kind: 'status', to: 'SUSPENDED' } as const;
const remove = { kind: 'remove' } as const;

describe('checkMemberChange', () => {
  // who, whose role, what the rule says for: make admin, make member, suspend, remove
  it.each([
    ['OWNER', 'ADMIN', null],
    ['OWNER', 'EDITOR', null],
    ['OWNER', 'WRITER', null],
    ['ADMIN', 'OWNER', 'cannot_manage_owner'],
    ['ADMIN', 'ADMIN', null],
    ['ADMIN', 'EDITOR', null],
    ['ADMIN', 'WRITER', null],
    ['EDITOR', 'OWNER', 'forbidden'],
    ['EDITOR', 'ADMIN', 'forbidden'],
    ['EDITOR', 'EDITOR', 'forbidden'],
    ['EDITOR', 'WRITER', 'forbidden'],
    ['WRITER', 'OWNER', 'forbidden'],
    ['WRITER', 'ADMIN', 'forbidden'],
    ['WRITER', 'EDITOR', 'forbidden'],
    ['WRITER', 'WRITER', 'forbidden'],
  ] as const)('%s changing %s → %s', (who, target, expected) => {
    for (const change of [toAdmin, toMember, suspend, remove])
      expect(check(who, other(target), change, 2)).toBe(expected);
  });

  it.each(['OWNER', 'ADMIN'] as const)(
    'does not let %s make someone an owner',
    (who) => {
      for (const target of ['ADMIN', 'EDITOR', 'WRITER'] as const)
        expect(check(who, other(target), toOwner)).toBe('cannot_grant_owner');
    },
  );

  it('lets anyone leave except the last owner', () => {
    for (const role of ['ADMIN', 'EDITOR', 'WRITER'] as const)
      expect(check(role, self(role), remove)).toBeNull();
    expect(check('OWNER', self('OWNER'), remove, 1)).toBe('last_owner');
    expect(check('OWNER', self('OWNER'), remove, 2)).toBeNull();
  });

  it('protects the last active owner', () => {
    for (const change of [toAdmin, remove])
      expect(check('OWNER', self('OWNER'), change)).toBe('last_owner');
  });

  it('keeps publications with several owners working', () => {
    expect(check('OWNER', other('OWNER'), toAdmin, 2)).toBeNull();
    expect(check('OWNER', self('OWNER'), toAdmin, 2)).toBeNull();
    // A suspended owner doesn't count as the last one.
    expect(check('OWNER', other('OWNER', 'SUSPENDED'), remove, 1)).toBeNull();
  });

  it('does not let anyone suspend themselves', () => {
    expect(check('ADMIN', self('ADMIN'), suspend)).toBe('cannot_suspend_self');
  });

  it('does not let people raise their own role', () => {
    expect(check('WRITER', self('WRITER'), toAdmin)).toBe('forbidden');
    expect(check('EDITOR', self('EDITOR'), toAdmin)).toBe('forbidden');
    expect(check('ADMIN', self('ADMIN'), toOwner)).toBe('cannot_grant_owner');
  });
});

describe('invitedRole', () => {
  it('turns an old owner invitation into an admin one', () => {
    expect(invitedRole('OWNER')).toBe('ADMIN');
    for (const role of ['ADMIN', 'EDITOR', 'WRITER'] as const)
      expect(invitedRole(role)).toBe(role);
  });
});
