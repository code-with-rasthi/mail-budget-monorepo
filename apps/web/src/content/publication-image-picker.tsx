"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useId, useRef, useState } from "react";
import { api } from "../lib/api";
import { imageProblem, IMAGE_TYPES, uploadImage, type UploadedAsset } from "../lib/upload";
import { contentUrl } from "./render";
import styles from "./newsletter-editor.module.css";
import shell from "../components/editor/editor-shell.module.css";
import { EditorIcon } from "../components/editor/editor-icon";

type ImageAsset = Pick<UploadedAsset, "id" | "url"> & { originalFilename?: string | null };
type ImagePage = { items: ImageAsset[]; nextCursor: string | null };

export function PublicationImagePicker({ publicationId, src, onSelect, compact = false }: {
  publicationId?: string;
  src: string;
  onSelect: (asset: ImageAsset | null) => void;
  compact?: boolean;
}) {
  const inputId = useId();
  const [showLibrary, setShowLibrary] = useState(false);
  const [showReplace, setShowReplace] = useState(false);
  const [assets, setAssets] = useState<ImageAsset[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const selected = useRef(onSelect);
  const mounted = useRef(false);
  useEffect(() => { selected.current = onSelect; }, [onSelect]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function browse(next?: string) {
    if (!publicationId) return;
    setShowLibrary(true);
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams({ limit: "30", ...(next ? { cursor: next } : {}) });
      const page = await api<ImagePage>(`/publications/${publicationId}/assets?${query}`);
      const available = page.items.filter((asset) => asset.url);
      setAssets((current) => next ? [...current, ...available] : available);
      setCursor(page.nextCursor);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The media library couldn't be opened.");
    } finally {
      setLoading(false);
    }
  }

  const preview = contentUrl(src, { image: true, web: true });
  return (
    <div className={styles.mediaPicker}>
      {compact ? <div className={shell.inspectorPicture}>
        {preview && <img src={preview} alt="Selected image" />}
        <div>
          {publicationId && <button type="button" className={shell.inspectorAccentButton} aria-expanded={showReplace}
            onClick={() => setShowReplace((open) => !open)}><EditorIcon name="image" size={14} />{src ? "Replace picture" : "Choose picture"}</button>}
          {preview && <small>{preview.split(/[?#]/)[0].split("/").at(-1) || "Picture"}</small>}
        </div>
      </div> : preview && <img src={preview} alt="Selected image" />}
      {publicationId && (!compact || showReplace) && (
        <>
          <label htmlFor={inputId}>{uploading ? "Uploading image…" : "Upload image"}</label>
          <input
            id={inputId}
            type="file"
            accept={IMAGE_TYPES.join(",")}
            disabled={uploading}
            onChange={async (event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (!file) return;
              const problem = imageProblem(file);
              setError(problem ?? "");
              if (problem) return;
              setUploading(true);
              try {
                const asset = await uploadImage(publicationId, file);
                if (!asset.url) throw new Error("The uploaded image couldn't be opened.");
                if (mounted.current) selected.current(asset);
                setShowLibrary(false);
                setShowReplace(false);
              } catch (reason) {
                setError(reason instanceof Error ? reason.message : "The image couldn't be uploaded.");
              } finally {
                setUploading(false);
              }
            }}
          />
          <button type="button" className={styles.mediaAction} disabled={loading || uploading}
            onClick={() => showLibrary ? setShowLibrary(false) : void browse()}>
            {showLibrary ? "Close media library" : "Choose from media library"}
          </button>
          {showLibrary && (
            <>
              {loading && <small role="status">Loading images…</small>}
              {!loading && !error && !assets.length && <small>No uploaded images yet.</small>}
              {!!assets.length && (
                <select aria-label="Choose an uploaded image" value="" disabled={uploading}
                  onChange={(event) => {
                    const asset = assets.find(({ id }) => id === event.target.value);
                    if (asset) {
                      onSelect(asset);
                      setShowLibrary(false);
                      setShowReplace(false);
                    }
                  }}>
                  <option value="">Choose an uploaded image…</option>
                  {assets.map((asset) => <option value={asset.id} key={asset.id}>{asset.originalFilename || "Uploaded image"}</option>)}
                </select>
              )}
              {cursor && <button type="button" className={styles.mediaAction} disabled={loading}
                onClick={() => void browse(cursor)}>Load more images</button>}
            </>
          )}
        </>
      )}
      {src && (!compact || showReplace) && <button type="button" className={styles.mediaAction} disabled={uploading}
        onClick={() => onSelect(null)}>Remove image</button>}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
