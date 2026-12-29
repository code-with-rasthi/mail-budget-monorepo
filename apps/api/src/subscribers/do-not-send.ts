import { Prisma, type SubscriberStatus } from '../generated/prisma/client.js';

export type DoNotSendReason = Exclude<SubscriberStatus, 'ACTIVE'>;

/**
 * Per-publication SHA-256 hash of a lower-cased email address, computed in
 * PostgreSQL. Including the publication id stops hashes matching across
 * publications, and avoiding JWT_SECRET keeps opt-outs intact across rotations.
 */
export function emailHashSql(
  publicationId: Prisma.Sql,
  email: Prisma.Sql,
): Prisma.Sql {
  return Prisma.sql`sha256(convert_to((${publicationId})::uuid::text || ':' || lower(${email}), 'UTF8'))`;
}

export function blockedEmailsQuery(publicationId: string, emails: string[], lock = false) {
  const publication = Prisma.sql`${publicationId}::uuid`;
  return Prisma.sql`
    SELECT e.email
    FROM unnest(${emails}::text[]) AS e(email)
    JOIN do_not_send d
      ON d.publication_id = ${publication}
     AND d.email_hash = ${emailHashSql(publication, Prisma.sql`e.email`)}
    ${lock ? Prisma.sql`FOR SHARE OF d` : Prisma.empty}
  `;
}

export function lookupDoNotSendQuery(publicationId: string, email: string) {
  const publication = Prisma.sql`${publicationId}::uuid`;
  return Prisma.sql`
    SELECT reason::text AS reason
    FROM do_not_send
    WHERE publication_id = ${publication}
      AND email_hash = ${emailHashSql(publication, Prisma.sql`${email}`)}
  `;
}

export function clearUnsubscribedDoNotSendQuery(
  publicationId: string,
  email: string,
) {
  const publication = Prisma.sql`${publicationId}::uuid`;
  return Prisma.sql`
    DELETE FROM do_not_send
    WHERE publication_id = ${publication}
      AND email_hash = ${emailHashSql(publication, Prisma.sql`${email}`)}
      AND reason = 'UNSUBSCRIBED'::"SubscriberStatus"
  `;
}
