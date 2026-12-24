import { randomUUID } from 'node:crypto';
import {
  audiencePreviewSchema,
  createPostSchema,
  updatePostSchema,
} from './posts.schemas.js';

describe('post audience schemas', () => {
  const idA = randomUUID();
  const idB = randomUUID();

  it('lowercases segment ids and accepts null emailAudience on create and update', () => {
    const created = createPostSchema.parse({
      emailAudience: null,
      emailIncludeSegments: [idA.toUpperCase()],
      emailExcludeSegments: [idA.toUpperCase(), idB.toUpperCase()],
    });
    expect(created).toEqual({
      emailAudience: null,
      emailIncludeSegments: [idA],
      emailExcludeSegments: [idA, idB],
    });

    const updated = updatePostSchema.parse({
      version: 2,
      emailAudience: 'PAID',
      emailIncludeSegments: [],
      emailExcludeSegments: [idB.toUpperCase()],
    });
    expect(updated).toEqual({
      version: 2,
      emailAudience: 'PAID',
      emailIncludeSegments: [],
      emailExcludeSegments: [idB],
    });
  });

  it('rejects duplicates (case-insensitively), over 20 ids, bad uuids and unknown keys', () => {
    expect(
      createPostSchema.safeParse({
        emailIncludeSegments: [idA, idA.toUpperCase()],
      }).success,
    ).toBe(false);
    expect(
      createPostSchema.safeParse({
        emailExcludeSegments: Array.from({ length: 21 }, () => randomUUID()),
      }).success,
    ).toBe(false);
    expect(
      createPostSchema.safeParse({
        emailIncludeSegments: ['not-a-uuid'],
      }).success,
    ).toBe(false);
    expect(createPostSchema.safeParse({ emailAudience: 'VIP' }).success).toBe(
      false,
    );
    expect(createPostSchema.safeParse({ extraField: true }).success).toBe(
      false,
    );
  });

  it('requires all strict fields on audiencePreviewSchema', () => {
    const ok = audiencePreviewSchema.parse({
      audience: 'FREE',
      emailIncludeSegments: [idA.toUpperCase()],
      emailExcludeSegments: [idA],
    });
    expect(ok).toEqual({
      audience: 'FREE',
      emailIncludeSegments: [idA],
      emailExcludeSegments: [idA],
    });

    expect(
      audiencePreviewSchema.safeParse({
        audience: null,
        emailIncludeSegments: [],
        emailExcludeSegments: [],
      }).success,
    ).toBe(false);
    expect(
      audiencePreviewSchema.safeParse({
        audience: 'EVERYONE',
        emailIncludeSegments: [],
      }).success,
    ).toBe(false);
    expect(
      audiencePreviewSchema.safeParse({
        audience: 'EVERYONE',
        emailIncludeSegments: [],
        emailExcludeSegments: [],
        extra: 1,
      }).success,
    ).toBe(false);
  });
});
