import { useState } from "react";
import { imageProblem, IMAGE_TYPES } from "@/lib/upload";
import { ResponsiveWebImage } from "../responsive-web-image";
import { EditorIcon } from "./editor-icon";
import { useEditorMedia } from "./editor-media";
import { formatImageBytes, useMediaLibrary } from "./use-media-library";
import styles from "./uploads-panel.module.css";

export function ImageUploadArea({ onUploaded }: { onUploaded: () => void }) {
  const media = useEditorMedia();
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number>();
  const [uploadedCount, setUploadedCount] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const uploading = progress !== undefined;

  async function upload(files: File[]) {
    if (!media || uploading || !files.length) return;
    setErrors([]);
    setUploadedCount(0);
    const failures: string[] = [];
    let uploaded = 0;
    setProgress(files.length);
    for (const file of files) {
      const problem = imageProblem(file) ?? (file.size === 0 ? "This file is empty." : null);
      if (problem) {
        failures.push(`${file.name}: ${problem}`);
        continue;
      }
      try {
        await media.upload(file);
        uploaded += 1;
      } catch (failure) {
        failures.push(`${file.name}: ${failure instanceof Error ? failure.message : "Upload failed."}`);
      }
    }
    setProgress(undefined);
    setErrors(failures);
    setUploadedCount(uploaded);
    if (uploaded) onUploaded();
  }

  return <>
    <label className={styles.dropZone} data-dragging={dragging} data-disabled={!media || uploading}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = media && !uploading ? "copy" : "none";
        if (media && !uploading) setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        void upload(Array.from(event.dataTransfer.files));
      }}>
      <EditorIcon name="upload" size={20} />
      <strong>{uploading ? `Uploading ${progress === 1 ? "image" : `${progress} images`}…` : "Drop files here"}</strong>
      <span>or choose from your computer</span>
      <input type="file" aria-label="Upload images" multiple accept={IMAGE_TYPES.join(",")}
        disabled={!media || uploading} onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          void upload(files);
        }} />
    </label>
    {uploading && <span className={styles.screenReader} role="status">Uploading images</span>}
    {uploadedCount > 0 && <p className={styles.note} role="status">
      {uploadedCount === 1 ? "1 image" : `${uploadedCount} images`} added to your media library.
    </p>}
    {!!errors.length && <ul className={styles.uploadErrors} role="alert">
      {errors.map((error, index) => <li key={index}>{error}</li>)}
    </ul>}
  </>;
}

export function UploadsPanel({ onAsset }: { onAsset?: (src: string) => void }) {
  const media = useEditorMedia();
  const [query, setQuery] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const library = useMediaLibrary(media, query);
  const selected = library.items.find((image) => image.id === selectedId);

  function resetSelection() {
    setSelecting(false);
    setSelectedId(undefined);
  }

  return <div className={styles.panel}>
    <ImageUploadArea onUploaded={() => {
      setQuery("");
      resetSelection();
      library.refresh();
    }} />
    <label className={styles.search}>
      <EditorIcon name="search" size={14} />
      <input type="search" aria-label="Search your files" placeholder="Search your files" maxLength={255}
        value={query} onChange={(event) => { setQuery(event.target.value); setSelectedId(undefined); }} />
    </label>
    <div className={styles.heading}>
      <h2>Your pictures</h2>
      {library.items.length > 0 && <button type="button" onClick={() => {
        if (!selecting) setSelecting(true);
        else {
          if (selected) onAsset?.(selected.url);
          resetSelection();
        }
      }}>{selecting ? selected && onAsset ? "Use picture" : "Cancel" : "Select"}</button>}
    </div>
    <div className={styles.grid}>
      {library.items.map((image) => {
        const name = image.originalFilename || "Uploaded image";
        return <button key={image.id} type="button" aria-label={name} title={name}
          aria-pressed={selecting ? image.id === selectedId : undefined} onClick={() => {
            if (!selecting && onAsset) onAsset(image.url);
            else { setSelecting(true); setSelectedId(image.id); }
          }}>
          <ResponsiveWebImage src={image.url} alt="" sizes="auto, 200px" />
        </button>;
      })}
    </div>
    {selected && !onAsset && <p className={styles.note}>Select an image on the canvas to replace it.</p>}
    {!media && <p className={styles.note}>Open a publication to upload and browse pictures.</p>}
    {library.loading && <p className={styles.note} role="status">Loading pictures…</p>}
    {library.error && <div className={styles.error} role="alert">
      <p>{library.error}</p>
      <button type="button" onClick={library.nextCursor ? library.loadMore : library.refresh}>Retry</button>
    </div>}
    {media && !library.items.length && !library.loading && !library.error &&
      <p className={styles.note}>{query.trim() ? "No matching pictures." : "No uploaded pictures yet."}</p>}
    {library.nextCursor && !library.error && <button className={styles.more} type="button"
      disabled={library.loading} onClick={library.loadMore}>Load more pictures</button>}
    {library.usedBytes !== undefined && <p className={styles.usage}>{formatImageBytes(library.usedBytes)} used</p>}
  </div>;
}
