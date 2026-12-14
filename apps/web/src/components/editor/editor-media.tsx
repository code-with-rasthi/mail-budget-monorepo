"use client";
import { createContext, useContext } from "react";

/** Where uploaded images go. Without a provider, images are kept in this browser as data URLs. */
export interface EditorMedia {
  upload: (file: File) => Promise<string>;
  maxBytes: number;
}
export const EditorMediaContext = createContext<EditorMedia | null>(null);
export const useEditorMedia = () => useContext(EditorMediaContext);
