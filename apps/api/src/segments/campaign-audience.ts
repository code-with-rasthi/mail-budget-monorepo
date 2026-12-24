import { apiError, type FieldError } from '../common/errors.js';
import { Prisma, type PostAudience } from '../generated/prisma/client.js';

const { sql } = Prisma;

type SegmentLookupDb = Pick<Prisma.TransactionClient, 'segment'>;

function activeSubscribersQuery(
  publicationId: string,
  audience: PostAudience,
): Prisma.Sql {
  const tier =
    audience === 'EVERYONE'
      ? Prisma.empty
      : sql`AND tier = ${audience}::"SubscriberTier"`;
  return sql`
    SELECT id
    FROM subscribers
    WHERE publication_id = ${publicationId}::uuid
      AND status = 'ACTIVE'::"SubscriberStatus"
      ${tier}
  `;
}

function segmentMembersQuery(
  publicationId: string,
  segmentIds: readonly string[],
): Prisma.Sql {
  return sql`
    SELECT subscriber_id AS id
    FROM segment_members
    WHERE publication_id = ${publicationId}::uuid
      AND segment_id = ANY(${[...segmentIds]}::uuid[])
  `;
}

/**
 * Unique IDs of active subscribers in a campaign audience. Shared by preview
 * and Send so previews, queue counts and snapshots use the same rules.
 *
 * Uses set operations (INTERSECT / EXCEPT) instead of joins or `ANY(array)`
 * subqueries so plans stay linear even right after a table or segment fills
 * before PostgreSQL has analyzed it.
 */
export function campaignAudienceQuery(
  publicationId: string,
  audience: PostAudience,
  includeSegments: readonly string[],
  excludeSegments: readonly string[],
): Prisma.Sql {
  const active = activeSubscribersQuery(publicationId, audience);
  if (!includeSegments.length && !excludeSegments.length) {
    return active;
  }
  if (!includeSegments.length) {
    return sql`
      ${active}
      EXCEPT
      ${segmentMembersQuery(publicationId, excludeSegments)}
    `;
  }
  if (!excludeSegments.length) {
    return sql`
      ${active}
      INTERSECT
      ${segmentMembersQuery(publicationId, includeSegments)}
    `;
  }
  return sql`
    ${active}
    INTERSECT
    (
      ${segmentMembersQuery(publicationId, includeSegments)}
      EXCEPT
      ${segmentMembersQuery(publicationId, excludeSegments)}
    )
  `;
}

export function campaignAudienceCountQuery(
  publicationId: string,
  audience: PostAudience,
  includeSegments: readonly string[],
  excludeSegments: readonly string[],
): Prisma.Sql {
  return sql`
    SELECT count(*)::int AS count
    FROM (${campaignAudienceQuery(publicationId, audience, includeSegments, excludeSegments)}) audience
  `;
}

export function insertSendRecipientsQuery(
  sendId: string,
  publicationId: string,
  audience: PostAudience,
  includeSegments: readonly string[],
  excludeSegments: readonly string[],
): Prisma.Sql {
  return sql`
    INSERT INTO email_send_recipients (send_id, subscriber_id)
    SELECT ${sendId}::uuid, id
    FROM (${campaignAudienceQuery(publicationId, audience, includeSegments, excludeSegments)}) audience
  `;
}

/** Saved segments (excluding presets) with their stored member counts, ordered by name. */
export function audienceSegmentsQuery(publicationId: string): Prisma.Sql {
  return sql`
    SELECT s.id, s.name, COALESCE(m.members, 0)::int AS members
    FROM segments s
    LEFT JOIN (
      SELECT segment_id, count(*)::int AS members
      FROM segment_members
      WHERE publication_id = ${publicationId}::uuid
      GROUP BY segment_id
    ) m ON m.segment_id = s.id
    WHERE s.publication_id = ${publicationId}::uuid
      AND s.system_key IS NULL
    ORDER BY s.name ASC, s.id ASC
  `;
}

function missingSegmentErrors(
  found: ReadonlySet<string>,
  includeSegments: readonly string[] | undefined,
  excludeSegments: readonly string[] | undefined,
  message: string,
): FieldError[] {
  const errors: FieldError[] = [];
  if (includeSegments?.some((id) => !found.has(id))) {
    errors.push({ path: 'emailIncludeSegments', message });
  }
  if (excludeSegments?.some((id) => !found.has(id))) {
    errors.push({ path: 'emailExcludeSegments', message });
  }
  return errors;
}

/** Keep targeted drafts out of databases that older Send workers can still use. */
export async function requireCampaignSendGuards(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  input: {
    emailAudience?: PostAudience | null;
    emailIncludeSegments?: string[];
    emailExcludeSegments?: string[];
  },
) {
  if (
    !input.emailAudience &&
    !input.emailIncludeSegments?.length &&
    !input.emailExcludeSegments?.length
  )
    return;

  const [row] = await db.$queryRaw<{ ready: boolean }[]>`
    SELECT count(*) = 2 AS ready
    FROM pg_trigger
    WHERE tgrelid = 'email_sends'::regclass
      AND tgname IN ('check_email_send_audience', 'check_segment_send_lease')
      AND tgenabled IN ('O', 'A')
  `;
  if (!row.ready)
    throw apiError(
      503,
      'audience_unavailable',
      'Email targeting is temporarily unavailable. Try again after the update finishes.',
    );
}

/** Verifies chosen segments exist in this publication and are not protected presets. */
export async function validateCampaignSegments(
  db: SegmentLookupDb,
  publicationId: string,
  includeSegments?: readonly string[],
  excludeSegments?: readonly string[],
): Promise<void> {
  const all = [
    ...new Set([...(includeSegments ?? []), ...(excludeSegments ?? [])]),
  ];
  if (!all.length) return;
  const rows = await db.segment.findMany({
    where: { publicationId, systemKey: null, id: { in: all } },
    select: { id: true },
  });
  const errors = missingSegmentErrors(
    new Set(rows.map((row) => row.id)),
    includeSegments,
    excludeSegments,
    'Choose saved segments from this publication',
  );
  if (errors.length) {
    throw apiError(400, 'invalid_segment', errors[0].message, errors);
  }
}

/**
 * Holds chosen segments during a send transaction and reports missing segments.
 */
export async function lockCampaignSegments(
  tx: Prisma.TransactionClient,
  publicationId: string,
  includeSegments: readonly string[],
  excludeSegments: readonly string[],
): Promise<FieldError[]> {
  const all = [...new Set([...includeSegments, ...excludeSegments])];
  if (!all.length) return [];
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM segments
    WHERE publication_id = ${publicationId}::uuid
      AND system_key IS NULL
      AND id = ANY(${all}::uuid[])
    ORDER BY id
    FOR KEY SHARE
  `;
  return missingSegmentErrors(
    new Set(rows.map((row) => row.id)),
    includeSegments,
    excludeSegments,
    'A chosen segment was deleted. Choose the email audience again before sending.',
  );
}
