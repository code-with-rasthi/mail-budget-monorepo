"use client";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { api } from "@/lib/api";
import { MAX_IMAGE_BYTES, uploadImage } from "@/lib/upload";

export interface EditorImage {
  id: string;
  url: string | null;
  originalFilename: string | null;
  sizeBytes: number;
  createdAt: string;
}

export interface EditorImagePage {
  items: EditorImage[];
  nextCursor: string | null;
  usedBytes?: number;
}

/** Where uploaded images go. Without a provider, images are kept in this browser as data URLs. */
export interface EditorMedia {
  upload: (file: File) => Promise<string>;
  listImages: (cursor?: string, search?: string) => Promise<EditorImagePage>;
  maxBytes: number;
}
export const EditorMediaContext = createContext<EditorMedia | null>(null);
export const useEditorMedia = () => useContext(EditorMediaContext);

export function PublicationEditorMediaProvider({ publicationId, children }: { publicationId?: string; children: ReactNode }) {
  const parent = useEditorMedia();
  const media = useMemo<EditorMedia | null>(() => publicationId ? {
    maxBytes: MAX_IMAGE_BYTES,
    listImages: (cursor, search) => {
      const query = new URLSearchParams({ limit: "30", ...(cursor ? { cursor } : {}), ...(search ? { search } : {}) });
      return api<EditorImagePage>(`/publications/${publicationId}/assets?${query}`);
    },
    upload: async (file) => {
      const asset = await uploadImage(publicationId, file);
      if (!asset.url) throw new Error("Image uploads aren't available right now.");
      return asset.url;
    },
  } : parent, [publicationId, parent]);
  return <EditorMediaContext.Provider value={media}>{children}</EditorMediaContext.Provider>;
}

export function readLocalImage(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("This image could not be read."));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}
