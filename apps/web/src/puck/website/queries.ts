export type Article = {
  id: string;
  publicationId: string;
  title: string;
  image: string;
  href: string;
  publishedAt: string;
  author: string;
  readingMinutes: number;
  category: string;
  featured: boolean;
  status: "published" | "draft";
};
export type PostQuery = {
  source: "latest" | "featured" | "manual";
  count: number;
  order: "newest" | "oldest";
  category: string;
  ids: string[];
};
// The API adapter can implement this same query contract once articles exist in Nest.
export function queryArticles(
  articles: Article[],
  query: PostQuery,
  publicationId: string,
): Article[] {
  const available = articles.filter(
    (post) =>
      post.publicationId === publicationId &&
      post.status === "published" &&
      (query.source !== "featured" || post.featured) &&
      (!query.category || post.category === query.category),
  );
  const ordered =
    query.source === "manual"
      ? [...new Set(query.ids)].flatMap((id) => available.filter((post) => post.id === id))
      : [...available].sort(
          (a, b) =>
            (query.order === "oldest" ? 1 : -1) *
            (Date.parse(a.publishedAt) - Date.parse(b.publishedAt)),
        );
  return ordered.slice(0, Math.max(0, Math.min(24, Math.floor(query.count) || 0)));
}
export function safeWebsiteLink(url: string) {
  return /^(https?:\/\/|mailto:|tel:|\/(?!\/)|#)/i.test(url) ? url : "#";
}

export function isCurrentPageLink(href: string, pagePath: string) {
  if (!href.startsWith("/") || href.startsWith("//") || href.includes("#")) return false;
  const normalize = (path: string) => path.split("?")[0].replace(/\/+$/, "") || "/";
  return normalize(href) === normalize(pagePath);
}
export function youtubeId(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const id =
      host === "youtu.be"
        ? url.pathname.slice(1).split("/")[0]
        : ["youtube.com", "m.youtube.com", "youtube-nocookie.com"].includes(host)
          ? url.pathname === "/watch"
            ? url.searchParams.get("v")
            : /^\/(embed|shorts)\//.test(url.pathname)
              ? url.pathname.split("/")[2]
              : null
          : null;
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}
export function carouselIndex(
  current: number,
  delta: number,
  length: number,
  loop: boolean,
): number {
  if (length < 1) return 0;
  return loop
    ? (((current + delta) % length) + length) % length
    : Math.max(0, Math.min(length - 1, current + delta));
}

export function carouselWindow(length: number, visible: number, index: number, loop: boolean) {
  const count = Math.max(1, Math.min(length, visible));
  const stops = loop ? Math.max(1, length) : Math.max(1, length - count + 1);
  const start = carouselIndex(0, index, stops, loop);
  return {
    start,
    stops,
    count,
    order: Array.from(
      { length: loop ? length : Math.max(0, length - start) },
      (_, offset) => (start + offset) % Math.max(1, length),
    ),
  };
}
