"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import { pageMetadataText, sharingImageUrl, type PageSeo } from "@/puck/website/page-seo";
import { api } from "@/lib/api";
import { siteUrl, type ApiPublication } from "@/lib/publication";
import { EditorDialog } from "./editor-dialog";
import { EditorIcon } from "./editor-icon";
import { ImageReplacementDialog } from "./website-image-input";
import switchStyles from "./page-site-part-switches.module.css";
import shell from "./editor-shell.module.css";
import styles from "./page-seo-dialog.module.css";

export function PageSeoDialog({ value, pageName, path, publicationId, onSave, onClose }: {
  value: PageSeo;
  pageName: string;
  path: string;
  publicationId?: string;
  onSave: (value: PageSeo) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState("");
  const [publication, setPublication] = useState<Pick<ApiPublication, "slug" | "name" | "description">>();
  const [imagePickerOpen, setImagePickerOpen] = useState(false);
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
    <EditorDialog title="Google and sharing" subtitle="How this page looks outside your site." className={styles.dialog} onClose={onClose}>
      <form onSubmit={(event) => {
        event.preventDefault();
        onSave({ ...draft, seoTitle: draft.seoTitle.trim(), seoDescription: description, sharingImageUrl: previewImage ?? "" });
      }}>
        <div className={styles.grid}>
          <div className={styles.fields}>
            <label>
              Title
              <input value={draft.seoTitle} maxLength={200}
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
        <div className={shell.pageDialogActions}>
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className={shell.pagePrimary}>Save</button>
        </div>
      </form>
    </EditorDialog>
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
