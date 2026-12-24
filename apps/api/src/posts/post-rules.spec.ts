import {
  byline,
  canAssignAuthor,
  canDeletePost,
  canEditPost,
  deletablePostScope,
  editablePostScope,
  newlyAdded,
  postEmailFields,
  publishProblems,
} from './post-rules.js';

const m = (role: 'OWNER' | 'ADMIN' | 'EDITOR' | 'WRITER', userId = 'me') => ({
  publicationId: 'p',
  userId,
  role,
});

describe('post rules', () => {
  it('uses explicit email overrides and keeps legacy drafts automatic', () => {
    const post = { title: 'Website title', excerpt: 'Website excerpt' };
    const emailLayout = { root: { props: { subjectOverride: ' In the inbox\nthis week ', preheaderOverride: '' } } };
    expect(postEmailFields({ ...post, emailLayout })).toEqual({ emailSubject: 'In the inbox this week', emailPreheader: '' });
    expect(postEmailFields({ ...post, emailLayout: { root: { props: { subject: 'Old template subject' } } } }))
      .toEqual({ emailSubject: 'Website title', emailPreheader: 'Website excerpt' });
  });

  const draft = { createdById: 'me', status: 'DRAFT', publishedAt: null } as const;
  const live = new Date(0);

  // Whose post and in what state, then whether a contributor may edit / delete it.
  it.each([
    ['own draft', draft, true, true],
    ["someone else's draft", { ...draft, createdById: 'other' }, true, false],
    ['a draft whose author left', { ...draft, createdById: null }, true, false],
    ['own published post', { ...draft, status: 'PUBLISHED', publishedAt: live }, false, false],
    ['own unpublished post', { ...draft, status: 'ARCHIVED', publishedAt: live }, false, false],
    ['own scheduled post', { ...draft, status: 'SCHEDULED' }, false, false],
    ['a draft that was live once', { ...draft, publishedAt: live }, false, false],
  ] as const)('contributor and %s', (_name, post, edit, remove) => {
    expect(canEditPost(m('WRITER'), post)).toBe(edit);
    expect(canDeletePost(m('WRITER'), post)).toBe(remove);
    for (const role of ['OWNER', 'ADMIN', 'EDITOR'] as const) {
      expect(canEditPost(m(role), post)).toBe(true);
      expect(canDeletePost(m(role), post)).toBe(true);
    }
  });

  it('filters writes the same way', () => {
    expect(editablePostScope(m('WRITER'))).toEqual({ status: 'DRAFT', publishedAt: null });
    expect(deletablePostScope(m('WRITER'))).toEqual({
      createdById: 'me', status: 'DRAFT', publishedAt: null,
    });
    for (const role of ['OWNER', 'ADMIN', 'EDITOR'] as const) {
      expect(editablePostScope(m(role))).toEqual({});
      expect(deletablePostScope(m(role))).toEqual({});
    }
  });

  it('only active authors can be credited', () => {
    expect(canAssignAuthor({ status: 'ACTIVE' })).toBe(true);
    expect(canAssignAuthor({ status: 'ARCHIVED' })).toBe(false);
  });

  it('only new authors need to be assignable', () => {
    expect(newlyAdded(['a', 'b'], ['b', 'c', 'a'])).toEqual(['c']);
  });

  it('lists what blocks publishing', () => {
    const ok = {
      title: 'T',
      body: { content: [{}] },
      authors: [{ status: 'ACTIVE' as const, displayName: 'Ada' }],
    };
    expect(publishProblems(ok)).toEqual([]);
    expect(
      publishProblems({
        title: ' ',
        body: { content: [] },
        authors: [{ status: 'ARCHIVED', displayName: 'Old' }],
      }).map((p) => p.path),
    ).toEqual(['title', 'body', 'authorIds']);
    expect(publishProblems({ ...ok, authors: [] })[0].message).toBe(
      'Add at least one author',
    );
  });

  it('formats bylines', () => {
    expect(byline([])).toBe('');
    expect(byline(['Ada'])).toBe('Ada');
    expect(byline(['Ada', 'Bob'])).toBe('Ada & Bob');
    expect(byline(['Ada', 'Bob', 'Cy'])).toBe('Ada, Bob & Cy');
  });
});
