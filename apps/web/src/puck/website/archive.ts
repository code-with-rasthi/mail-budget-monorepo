import type { Article } from "./queries";

export type ArchiveSettings = {
  initialCount: number;
  batchSize: number;
  showCategoryFilter: boolean;
  showCategories: boolean;
  showLoadMore: boolean;
  showSearch?: boolean;
  searchPlaceholder?: string;
  gap: number;
};
export const DEFAULT_ARCHIVE_SEARCH_PLACEHOLDER = "Search articles…";
export const defaultArchive: ArchiveSettings = {
  initialCount: 10,
  batchSize: 5,
  showCategoryFilter: true,
  showCategories: true,
  showLoadMore: true,
  showSearch: true,
  searchPlaceholder: DEFAULT_ARCHIVE_SEARCH_PLACEHOLDER,
  gap: 28,
};
export function archiveSearchOptions(
  settings: Pick<ArchiveSettings, "showSearch" | "searchPlaceholder"> = {},
) {
  return {
    enabled: settings.showSearch !== false,
    placeholder: settings.searchPlaceholder ?? DEFAULT_ARCHIVE_SEARCH_PLACEHOLDER,
  };
}
export function archiveCount(value: number, fallback: number) {
  return Number.isFinite(value) ? Math.max(1, Math.min(24, Math.floor(value))) : fallback;
}
/** Both the 2/3 layout and pagination keep the original article ordering. */
export function archiveRows<T>(items: T[], uniform = false): T[][] {
  const rows: T[][] = [];
  let offset = 0;
  while (offset < items.length) {
    const size = uniform || rows.length % 2 !== 0 ? 3 : 2;
    rows.push(items.slice(offset, offset + size));
    offset += size;
  }
  return rows;
}
const searchText = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
export function archivePage(posts: Article[], category: string, limit: number, search = "", uniform = false) {
  const categories = [...new Set(posts.map((post) => post.category).filter(Boolean))].sort();
  const term = searchText(search);
  const filtered = posts.filter(
    (post) =>
      (!category || post.category === category) && (!term || searchText(post.title).includes(term)),
  );
  const shown = filtered.slice(0, archiveCount(limit, 10));
  return {
    categories,
    rows: archiveRows(shown, uniform),
    shown: shown.length,
    total: filtered.length,
    hasMore: shown.length < filtered.length,
  };
}

export type ArchiveView = { category: string; search: string; limit: number };
export type ArchiveViewAction =
  { type: "category" | "search"; value: string } | { type: "more"; total: number };
export function createArchiveView(initialCount: number): ArchiveView {
  return { category: "", search: "", limit: archiveCount(initialCount, 10) };
}
/** Search/category changes restart pagination; clearing search retains the chosen category. */
export function reduceArchiveView(
  view: ArchiveView,
  action: ArchiveViewAction,
  settings: Pick<ArchiveSettings, "initialCount" | "batchSize">,
): ArchiveView {
  if (action.type === "more")
    return {
      ...view,
      limit: Math.min(action.total, view.limit + archiveCount(settings.batchSize, 5)),
    };
  return { ...view, [action.type]: action.value, limit: archiveCount(settings.initialCount, 10) };
}
