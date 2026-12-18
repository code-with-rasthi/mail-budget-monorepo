import type { ArticleDocument, AuthorProfile, ContentLibrary } from "./model";

export function authorImageUrl(value: string): string | undefined {
  if (!value || /[\s\\\u0000-\u001f\u007f]/.test(value)) return undefined;
  if (/^\/(?!\/)/.test(value)) return value;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}
export function validAuthor(value: unknown): value is AuthorProfile {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const p = value as AuthorProfile;
  return (
    typeof p.id === "string" &&
    p.id.length > 0 &&
    p.id.length <= 2048 &&
    typeof p.publicationId === "string" &&
    !!p.publicationId &&
    typeof p.displayName === "string" &&
    !!p.displayName.trim() &&
    p.displayName.length <= 100 &&
    typeof p.avatarUrl === "string" &&
    p.avatarUrl.length <= 2048 &&
    (!p.avatarUrl || !!authorImageUrl(p.avatarUrl)) &&
    typeof p.bio === "string" &&
    p.bio.length <= 1000 &&
    (p.userId === undefined || typeof p.userId === "string")
  );
}
export function authorInitials(displayName: string): string {
  return displayName.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0] ?? "").join("").toUpperCase();
}

export function authorNames(profiles: Pick<AuthorProfile, "displayName">[]): string {
  const names = profiles.map((p) => p.displayName);
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} & ${names.at(-1)}`;
}
function legacyAuthors(
  article: Pick<ArticleDocument, "author" | "publicationId">,
): AuthorProfile[] {
  return article.author
    .split(/\s*(?:\/|&|,)\s*/)
    .filter((name) => name.trim())
    .slice(0, 10)
    .map((name) => {
      const displayName = name.trim().slice(0, 100);
      return {
        id: `legacy-${encodeURIComponent(article.publicationId)}-${encodeURIComponent(displayName.toLowerCase())}`,
        publicationId: article.publicationId,
        displayName,
        avatarUrl: "",
        bio: "",
      };
    })
    .filter((profile, index, profiles) => profiles.findIndex((p) => p.id === profile.id) === index);
}
export function resolveAuthors(
  article: ArticleDocument,
  profiles: AuthorProfile[] = [],
): AuthorProfile[] {
  const available = profiles.filter((p) => p.publicationId === article.publicationId);
  const snapshots = (article.authors ?? []).filter(
    (p) => p.publicationId === article.publicationId,
  );
  if (article.authorIds)
    return article.authorIds.flatMap((id) => {
      const profile = available.find((p) => p.id === id) ?? snapshots.find((p) => p.id === id);
      return profile ? [profile] : [];
    });
  return snapshots.length ? snapshots : legacyAuthors(article);
}
export function withArticleAuthors(
  article: ArticleDocument,
  profiles: AuthorProfile[] = [],
): ArticleDocument {
  const authors = resolveAuthors(article, profiles);
  return { ...article, authors, author: authorNames(authors) };
}
/** Add profile references without replacing article bodies, layouts or published copies. */
export function upgradeAuthors(library: ContentLibrary): ContentLibrary {
  const profiles = [...(library.authors ?? [])];
  let changed = library.authors === undefined;
  const upgrade = (article: ArticleDocument) => {
    if (article.authorIds !== undefined) return article;
    const authors = legacyAuthors(article).map((p) => {
      const match = profiles.find(
        (other) =>
          other.publicationId === p.publicationId &&
          other.displayName.toLowerCase() === p.displayName.toLowerCase(),
      );
      if (match) return match;
      profiles.push(p);
      return p;
    });
    changed = true;
    return {
      ...article,
      authorIds: authors.map((p) => p.id),
      authors: structuredClone(authors),
    };
  };
  const records = library.records.map((record) => ({
    ...record,
    draft: upgrade(record.draft),
    ...(record.published ? { published: upgrade(record.published) } : {}),
  }));
  return changed ? { ...library, authors: profiles, records } : library;
}
export function saveAuthorProfile(library: ContentLibrary, profile: AuthorProfile): ContentLibrary {
  if (!validAuthor(profile) || profile.publicationId !== "flywill")
    throw new Error("Enter a name and a valid image URL (or leave the image empty).");
  const current = upgradeAuthors(library);
  if (!current.authors!.some((p) => p.id === profile.id) && current.authors!.length >= 100)
    throw new Error("This publication has reached the prototype limit of 100 authors.");
  return {
    ...current,
    authors: [...current.authors!.filter((p) => p.id !== profile.id), structuredClone(profile)],
  };
}
export function selectArticleAuthors(
  article: ArticleDocument,
  ids: string[],
  profiles: AuthorProfile[],
) {
  if (
    ids.length > 10 ||
    new Set(ids).size !== ids.length ||
    ids.some(
      (id) => !profiles.some((p) => p.id === id && p.publicationId === article.publicationId),
    )
  )
    throw new Error("Choose up to ten authors from this publication.");
  const selected = ids.map((id) =>
    profiles.find((p) => p.id === id && p.publicationId === article.publicationId)!,
  );
  return {
    ...article,
    authorIds: ids,
    authors: structuredClone(selected),
    author: authorNames(selected),
  };
}
