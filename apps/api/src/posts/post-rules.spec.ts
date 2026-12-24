import {
  byline,
  canAssignAuthor,
  canEditPost,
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

  it('editors edit anything; writers only their own never-published drafts', () => {
    expect(
      canEditPost(m('EDITOR'), { createdById: 'other', status: 'PUBLISHED' }),
    ).toBe(true);
    expect(
      canEditPost(m('WRITER'), { createdById: 'me', status: 'DRAFT' }),
    ).toBe(true);
    expect(
      canEditPost(m('WRITER'), { createdById: 'other', status: 'DRAFT' }),
    ).toBe(false);
    expect(
      canEditPost(m('WRITER'), { createdById: 'me', status: 'PUBLISHED' }),
    ).toBe(false);
    expect(
      canEditPost(m('WRITER'), { createdById: 'me', status: 'ARCHIVED' }),
    ).toBe(false);
  });

  it('writers can only add their own active profile as an author', () => {
    expect(
      canAssignAuthor(m('WRITER'), { userId: 'me', status: 'ACTIVE' }),
    ).toBe(true);
    expect(
      canAssignAuthor(m('WRITER'), { userId: 'x', status: 'ACTIVE' }),
    ).toBe(false);
    expect(
      canAssignAuthor(m('WRITER'), { userId: null, status: 'ACTIVE' }),
    ).toBe(false);
    expect(
      canAssignAuthor(m('EDITOR'), { userId: null, status: 'ACTIVE' }),
    ).toBe(true);
    expect(
      canAssignAuthor(m('OWNER'), { userId: null, status: 'ARCHIVED' }),
    ).toBe(false);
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
