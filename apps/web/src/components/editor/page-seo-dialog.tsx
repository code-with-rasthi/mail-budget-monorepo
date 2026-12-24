"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import { pageMetadataText, sharingImageUrl, type PageSeo } from "@/puck/website/page-seo";
import { api } from "@/lib/api";
import { siteUrl, type ApiPublication } from "@/lib/publication";
import { EditorIcon } from "./editor-icon";
import { ImageReplacementDialog } from "./website-image-input";
import switchStyles from "./page-site-part-switches.module.css";
import styles from "./page-seo-dialog.module.css";

export function PageSeoDialog({ value, pageName, path, publicationId, onSave, onClose }: {
  value: PageSeo;
  pageName: string;
  path: string;
  publicationId?: string;
  onSave: (value: PageSeo) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState("");
  const [publication, setPublication] = useState<Pick<ApiPublication, "slug" | "name" | "description">>();
  const [imagePickerOpen, setImagePickerOpen] = useState(false);
  useEffect(() => {
    const element = dialog.current!;
    const opener = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  useEffect(() => {
    if (!publicationId) return;
    let cancelled = false;
    api<Pick<ApiPublication, "slug" | "name" | "description">>(`/publications/${publicationId}`).then((details) => {
      if (!cancelled) setPublication(details);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [publicationId]);

  const domain = publication ? new URL(siteUrl(publication.slug)).host : "";
  const description = draft.seoDescription.trim();
  const preview = pageMetadataText({
    pageName, path, seoTitle: draft.seoTitle.trim(), seoDescription: description,
    publicationName: publication?.name, publicationDescription: publication?.description,
  });
  const previewImage = sharingImageUrl(draft.sharingImageUrl.trim());
  const descriptionLength = draft.seoDescription.length;
  const previewPath = domain ? domain + (path === "/" ? "" : path) : path;
  return <>
    <dialog ref={dialog} className={styles.dialog}
      aria-labelledby="page-seo-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <form onSubmit={(event) => {
        event.preventDefault();
        onSave({ ...draft, seoTitle: draft.seoTitle.trim(), seoDescription: description, sharingImageUrl: previewImage ?? "" });
      }}>
        <header className={styles.heading}>
          <h2 id="page-seo-title">Google and sharing</h2>
          <p>How this page looks outside your site.</p>
          <button className={styles.close} type="button" aria-label="Close Google and sharing" onClick={onClose}>×</button>
        </header>
        <div className={styles.grid}>
          <div className={styles.fields}>
            <label>
              Title
              <input autoFocus value={draft.seoTitle} maxLength={200}
                placeholder={path === "/" ? publication?.name ?? pageName : pageName}
                onChange={(event) => setDraft({ ...draft, seoTitle: event.target.value })} />
            </label>
            <label>
              Short description
              <textarea value={draft.seoDescription} maxLength={500} rows={3} placeholder={publication?.description ?? undefined}
                onChange={(event) => setDraft({ ...draft, seoDescription: event.target.value })} />
            </label>
            <p className={styles.count} data-long={descriptionLength > 160} aria-live="polite">
              {descriptionLength} of 160 letters.{descriptionLength > 160 ? " Shorten for search results." : descriptionLength > 0 ? " Good length." : ""}
            </p>
            <label className={styles.indexing}>
              <span>Let Google show this page</span>
              <span className={switchStyles.switch}>
                <input type="checkbox" role="switch" checked={draft.allowIndexing}
                  onChange={(event) => setDraft({ ...draft, allowIndexing: event.target.checked })} />
                <span aria-hidden="true" className={switchStyles.track} />
              </span>
            </label>
          </div>
          <div className={styles.previews}>
            <div className={styles.searchPreview} aria-label="Search preview">
              <span>{previewPath}</span>
              <strong>{preview.title}</strong>
              {preview.description && <p>{preview.description}</p>}
            </div>
            <div className={styles.sharingPreview} aria-label="Link sharing preview">
              {previewImage ? <img src={previewImage} alt="Sharing image preview" /> : null}
              <div>
                <span>{domain || path}</span>
                <strong>{preview.title}</strong>
              </div>
            </div>
            <button className={styles.imageButton} type="button" aria-haspopup="dialog" onClick={() => setImagePickerOpen(true)}>
              <EditorIcon name="image" size={15} />
              {previewImage ? "Replace sharing image" : "Add sharing image"}
            </button>
            {error && <p role="alert" className={styles.error}>{error}</p>}
          </div>
        </div>
        <div className={styles.actions}>
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className={styles.save}>Save</button>
        </div>
      </form>
    </dialog>
    {imagePickerOpen && (
      <ImageReplacementDialog
        src={previewImage ?? ""}
        publicationOnly
        allowRemove
        onClose={() => setImagePickerOpen(false)}
        onPick={(src) => {
          const image = src ? sharingImageUrl(src) : "";
          setImagePickerOpen(false);
          if (image === undefined) {
            setError("Choose an image with a public address for sharing.");
            return;
          }
          setError("");
          setDraft((current) => ({ ...current, sharingImageUrl: image }));
        }}
      />
    )}
  </>;
}
