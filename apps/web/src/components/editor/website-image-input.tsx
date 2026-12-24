/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import { readLocalImage, useEditorMedia } from "./editor-media";
import { useWebsiteTemplate } from "./website-template-context";
import { EditorIcon } from "./editor-icon";
import { IMAGE_TYPES } from "@/lib/upload";
import type { TemplateAsset } from "@/puck/website/templates/template-model";
import styles from "./editor-shell.module.css";
import imageStyles from "./image-tools.module.css";
import { ImageDialog } from "./image-dialog";
import { contentUrl } from "@/content/render";

export function WebsiteImageUpload({ onUpload, onBusyChange }: {
  onUpload: (src: string, name: string) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const media = useEditorMedia();
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const limit = media?.maxBytes ?? 1024 * 1024;
  return (
    <>
      <label className={styles.uploadImage}>
        {uploading ? "Uploading…" : "Upload image"}
        <input
          disabled={uploading}
          type="file"
          aria-label="Upload image"
          accept={IMAGE_TYPES.join(",")}
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            if (!IMAGE_TYPES.includes(file.type) || file.size > limit || !file.size) {
              setError(
                "Choose a PNG, JPG, WebP or GIF up to " + Math.round(limit / 1024 / 1024) + " MB.",
              );
              return;
            }
            setUploading(true);
            onBusyChange?.(true);
            setError("");
            try {
              const src = media ? await media.upload(file) : await readLocalImage(file);
              if (mounted.current) onUpload(src, file.name);
            } catch (failure) {
              if (mounted.current) setError(
                failure instanceof Error ? failure.message : "The image couldn't be uploaded.",
              );
            } finally {
              if (mounted.current) {
                setUploading(false);
                onBusyChange?.(false);
              }
            }
          }}
        />
      </label>
      <p className={styles.fieldHint}>
        {media
          ? "Uploads are stored with your publication. Up to 5 MB per image."
          : "Uploads are saved in this browser for now. Up to 1 MB per image."}
      </p>
      {error && (
        <p role="alert" className={styles.fieldHint}>
          {error}
        </p>
      )}
    </>
  );
}

export function WebsiteMediaLibrary({ onPick, publicationOnly = false }: {
  onPick?: (src: string) => void;
  publicationOnly?: boolean;
}) {
  const template = useWebsiteTemplate();
  const design = publicationOnly ? null : template;
  const media = useEditorMedia();
  const [source, setSource] = useState<"uploads" | "template">(media || !design ? "uploads" : "template");
  const [images, setImages] = useState<TemplateAsset[]>([]);
  const [newImages, setNewImages] = useState<TemplateAsset[]>([]);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(!!media);
  const [error, setError] = useState("");
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!media) return;
    let cancelled = false;
    media.listImages().then((page) => {
      if (cancelled) return;
      setImages(page.items.flatMap((item) => item.url ? [{
        id: item.id, src: item.url, name: item.originalFilename || "Uploaded image",
      }] : []));
      setCursor(page.nextCursor);
    }).catch((failure: unknown) => {
      if (!cancelled) setError(failure instanceof Error ? failure.message : "Could not load images.");
    }).finally(() => {
      if (!cancelled) setBusy(false);
    });
    return () => { cancelled = true; };
  }, [media]);

  async function loadMore(next?: string) {
    if (!media) return;
    setBusy(true);
    setError("");
    try {
      const page = await media.listImages(next);
      if (!mounted.current) return;
      const data = page.items.flatMap((item) => item.url ? [{
        id: item.id, src: item.url, name: item.originalFilename || "Uploaded image",
      }] : []);
      setImages((previous) => next ? [...previous, ...data] : data);
      setCursor(page.nextCursor);
    } catch (failure) {
      if (mounted.current) setError(failure instanceof Error ? failure.message : "Could not load images.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  if (publicationOnly && !media) {
    return <p className={styles.fieldHint}>Open a publication to upload or choose a sharing image.</p>;
  }

  const uploaded = [...new Map([...newImages, ...images].map((item) => [item.src, item])).values()];
  const items = (source === "uploads" ? uploaded : design?.assets ?? []).filter(
    (item) => item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className={styles.websiteMediaLibrary}>
      <div className={styles.mediaTabs} aria-label="Image sources">
        <button type="button" aria-pressed={source === "uploads"} onClick={() => setSource("uploads")}>Your pictures</button>
        {design && <button type="button" aria-pressed={source === "template"} onClick={() => setSource("template")}>Template images</button>}
      </div>
      {(media || onPick) && <WebsiteImageUpload onUpload={(src, name) => {
        if (media && !publicationOnly) {
          setNewImages((current) => [{ id: crypto.randomUUID(), src, name }, ...current]);
          setQuery("");
          setSource("uploads");
        } else onPick?.(src);
      }} />}
      <div className={styles.sectionSearch}>
        <EditorIcon name="search" size={14} />
        <input type="search" aria-label="Search images" placeholder="Search images" value={query}
          onChange={(event) => setQuery(event.target.value)} />
      </div>
      {!onPick && <p className={styles.fieldHint}>Select an image or logo on the canvas to replace it.</p>}
      {source === "uploads" && error && (
        <div role="alert">
          <p>{error}</p>
          <button type="button" disabled={busy} onClick={() => void loadMore(cursor ?? undefined)}>Retry</button>
        </div>
      )}
      <div className={styles.assetGrid}>
        {items.map(({ id, name, src }) => (
          <button type="button" key={id} disabled={!onPick} onClick={() => onPick?.(src)} title={name}>
            <img src={src} alt="" loading="lazy" />
            <span>{name}</span>
          </button>
        ))}
      </div>
      {source === "uploads" && busy && <p role="status">Loading images…</p>}
      {source === "uploads" && cursor && !error && (
        <button className={styles.openSectionLibrary} type="button" disabled={busy}
          onClick={() => void loadMore(cursor)}>Load more images</button>
      )}
      {!items.length && !busy && !error && <p className={styles.fieldHint}>No images to show.</p>}
    </div>
  );
}

export function ImageReplacementDialog({ src, onPick, onClose, allowRemove = false, publicationOnly = false }: {
  src: string; onPick: (src: string) => void; onClose: () => void; allowRemove?: boolean; publicationOnly?: boolean;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState(false);
  return <ImageDialog title={src ? "Replace picture" : "Choose picture"} onClose={onClose} className={styles.websiteMediaDialog}>
    <WebsiteMediaLibrary onPick={onPick} publicationOnly={publicationOnly} />
    {!publicationOnly && <form className={imageStyles.urlForm} onSubmit={(event) => {
      event.preventDefault();
      const value = contentUrl(url, { image: true, web: true });
      if (!value) { setError(true); return; }
      onPick(value);
    }}>
      <label><span>Image URL</span><input value={url} placeholder="https://" maxLength={2048}
        aria-invalid={error} onChange={(event) => { setUrl(event.target.value); setError(false); }} /></label>
      <button type="submit" disabled={!url.trim()}>Use image</button>
      {error && <small role="alert">Enter a valid image URL.</small>}
    </form>}
    {allowRemove && src && <button type="button" className={imageStyles.removeImage} onClick={() => onPick("")}>Remove image</button>}
  </ImageDialog>;
}

export function ImageInput({ src, onChange, compact = false, allowRemove = false, disabled = false }: {
  src: string; onChange: (src: string) => void; compact?: boolean; allowRemove?: boolean; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={styles.imageChooser}>
      {compact ? <div className={styles.inspectorPicture}>
        {src && <img src={src} alt="Selected image preview" />}
        <div>
          <button type="button" className={styles.inspectorAccentButton} disabled={disabled} onClick={() => setOpen(true)}>
            <EditorIcon name="image" size={14} />{src ? "Replace picture" : "Choose picture"}
          </button>
          {src && <small title={src.startsWith("data:") ? "Uploaded picture" : src}>{src.startsWith("data:") ? "Uploaded picture" : src.split(/[?#]/)[0].split("/").at(-1) || "Picture"}</small>}
        </div>
      </div> : <>
        {src && <img src={src} alt="Selected image preview" />}
        <button type="button" className={styles.openSectionLibrary} disabled={disabled} onClick={() => setOpen(true)}>
          {src ? "Replace picture" : "Choose picture"}
        </button>
      </>}
      {open && !disabled && (
        <ImageReplacementDialog src={src} allowRemove={allowRemove} onClose={() => setOpen(false)}
          onPick={(value) => { onChange(value); setOpen(false); }} />
      )}
    </div>
  );
}
