import { useEffect, useState } from "react";
import type { EditorImage, EditorImagePage, EditorMedia } from "./editor-media";

export type GalleryImage = EditorImage & { url: string };

type LibraryPage = {
  media: EditorMedia;
  search: string;
  revision: number;
  items: GalleryImage[];
  nextCursor: string | null;
  usedBytes?: number;
  loadingMore: boolean;
  error?: string;
};

function availableImages(page: EditorImagePage): GalleryImage[] {
  return page.items.filter((image): image is GalleryImage => !!image.url);
}

function loadError(failure: unknown) {
  return failure instanceof Error ? failure.message : "The media library couldn't be opened.";
}

export function useMediaLibrary(media: EditorMedia | null, query: string) {
  const search = query.trim();
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<LibraryPage>();
  const current = snapshot?.media === media && snapshot.search === search && snapshot.revision === revision
    ? snapshot : undefined;

  useEffect(() => {
    if (!media) return;
    let active = true;
    const request = { media, search, revision, loadingMore: false };
    const timer = window.setTimeout(() => {
      media.listImages(undefined, search).then((page) => {
        if (active) setSnapshot({ ...request, ...page, items: availableImages(page) });
      }).catch((failure: unknown) => {
        if (active) setSnapshot({ ...request, items: [], nextCursor: null, error: loadError(failure) });
      });
    }, search ? 200 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [media, search, revision]);

  async function loadMore() {
    if (!current?.nextCursor || current.loadingMore) return;
    const pending = { ...current, loadingMore: true, error: undefined };
    setSnapshot(pending);
    try {
      const page = await current.media.listImages(current.nextCursor, current.search);
      const items = new Map(current.items.map((item) => [item.id, item]));
      for (const item of availableImages(page)) items.set(item.id, item);
      setSnapshot((value) => value === pending ? {
        ...current, items: Array.from(items.values()), nextCursor: page.nextCursor, error: undefined,
      } : value);
    } catch (failure) {
      setSnapshot((value) => value === pending ? { ...current, error: loadError(failure) } : value);
    }
  }

  return {
    items: current?.items ?? [],
    nextCursor: current?.nextCursor,
    usedBytes: current?.usedBytes,
    loading: !!media && (!current || current.loadingMore),
    error: current?.error,
    loadMore,
    refresh: () => setRevision((value) => value + 1),
  };
}

export function formatImageBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = bytes / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${units[index]}`;
}
