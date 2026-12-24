"use client";
/* eslint-disable @next/next/no-img-element */
import { useState } from "react";
import { ImageDialog } from "../components/editor/image-dialog";
import { EditorIcon } from "../components/editor/editor-icon";
import { useEditorMedia } from "../components/editor/editor-media";
import { useMediaLibrary } from "../components/editor/use-media-library";
import { WebsiteImageUpload } from "../components/editor/website-image-input";
import { ColorField } from "../components/editor/color-picker";
import { useEmailAppearance } from "../puck/newsletter/email-appearance-context";
import { MASTHEAD_PHOTOS } from "../puck/newsletter/masthead";
import type { EmailHeaderImage } from "../puck/newsletter/model";
import { customPaletteColor, resolvePaletteColor } from "../puck/shared/palette";
import { contentImageUrl } from "./render";
import shell from "../components/editor/editor-shell.module.css";
import styles from "./email-masthead.module.css";

export type MastheadMedia = "photo" | "logo" | "line";
const titles = {
  photo: "Change the background",
  logo: "Change the logo",
  line: "Change the Powered by logo",
};
const sources = ["Your pictures", "Free photos", "Plain color", "Upload"] as const;
const defaultColors = ["#FFFFFF", "#F2F2F2", "#29382F", "#102B50", "#2370D5", "#F4724C"];

export function MastheadMediaDialog({ kind, selected, backgroundColor, colorMode, onColor, onClose, onSelect }: {
  kind: MastheadMedia;
  selected: EmailHeaderImage;
  backgroundColor?: string;
  colorMode?: boolean;
  onColor?: (color: string) => void;
  onClose: () => void;
  onSelect: (image: EmailHeaderImage) => void;
}) {
  const media = useEditorMedia();
  const appearance = useEmailAppearance();
  const [source, setSource] = useState<typeof sources[number]>(
    colorMode ? "Plain color" : media ? "Your pictures" : "Free photos",
  );
  const [query, setQuery] = useState("");
  const [image, setImage] = useState(selected);
  const [color, setColor] = useState(backgroundColor ?? "#FFFFFF");
  const [busy, setBusy] = useState(false);
  const gallery = source === "Your pictures";
  const stock = source === "Free photos";
  const library = useMediaLibrary(gallery ? media : null, query);
  const search = query.trim().toLowerCase();
  const pictures = gallery
    ? library.items.map((item) => ({ src: item.url, alt: item.originalFilename || "Uploaded picture" }))
    : MASTHEAD_PHOTOS.filter(({ alt, src }) => alt.toLowerCase().includes(search) || src.toLowerCase().includes(search));
  const preview = contentImageUrl(image.src, { web: true, allowLocal: !media });
  const colors = appearance?.colors.length ? appearance.colors : defaultColors.map((value) => ({ source: customPaletteColor(value), value }));

  function choose(picture: EmailHeaderImage) {
    setImage(picture.src === selected.src ? selected : picture);
  }

  return (
    <ImageDialog title={titles[kind]} subtitle={kind === "photo" ? "Wide photos look best here." : undefined}
      className={styles.mediaDialog} busy={busy} onClose={onClose}>
      <div className={styles.pickerControls}>
        <div className={styles.pickerTabs} role="group" aria-label="Picture sources">
          {sources.filter((tab) => tab !== "Plain color" || onColor).map((tab) => (
            <button type="button" key={tab} disabled={busy} aria-pressed={source === tab}
              onClick={() => { setSource(tab); setQuery(""); }}>{tab}</button>
          ))}
        </div>
        {(gallery || stock) && <div className={styles.pictureSearch}>
          <EditorIcon name="search" size={16} />
          <input type="search" placeholder="Search pictures" aria-label="Search pictures" value={query}
            onChange={(event) => setQuery(event.target.value)} />
        </div>}
      </div>
      {(gallery || stock) && (
        <div className={styles.pickerContent}>
          <div className={styles.photoGrid} role="group" aria-label={source}>
            {pictures.map((picture) => (
              <button type="button" key={picture.src} aria-pressed={image.src === picture.src}
                title={picture.alt} onClick={() => choose(picture)}>
                <img src={picture.src} alt={picture.alt} className={kind !== "photo" ? styles.logoPreview : undefined} />
              </button>
            ))}
          </div>
          {gallery && library.error ? (
            <p role="alert">{library.error} <button type="button" onClick={library.refresh}>Retry</button></p>
          ) : gallery && library.loading ? <p role="status">Loading pictures…</p>
            : !pictures.length && <p role="status">
              {gallery && !media ? "Upload a picture from your computer or choose a free photo."
                : search ? "No pictures match your search." : "Upload a picture to add it to your gallery."}
            </p>}
          {gallery && library.nextCursor && <button type="button" className={styles.loadMore}
            disabled={library.loading} onClick={library.loadMore}>Load more</button>}
        </div>
      )}
      {source === "Plain color" && (
        <div className={styles.pickerContent}>
          <div className={styles.colorGrid} role="group" aria-label="Background colors">
            {colors.map((swatch) => (
              <button type="button" key={swatch.source} aria-label={swatch.value} title={swatch.value}
                aria-pressed={resolvePaletteColor(color, appearance) === swatch.value}
                style={{ background: swatch.value }} onClick={() => setColor(swatch.source)} />
            ))}
          </div>
          <ColorField label="Background color" scope="email" value={color} onChange={setColor} />
        </div>
      )}
      {source === "Upload" && (
        <div className={styles.pickerContent}>
          <WebsiteImageUpload onBusyChange={setBusy} onUpload={(src, name) => choose({ src, alt: name })} />
          {preview && <img className={styles.uploadPreview} src={preview} alt={image.alt} />}
          <details className={styles.imageDetails}>
            <summary>Image details</summary>
            <label>Image URL<input value={image.src} maxLength={2048} disabled={busy}
              onChange={(event) => setImage({ ...image, src: event.target.value })} /></label>
            <label>Alt text<input value={image.alt} maxLength={1000} disabled={busy}
              onChange={(event) => setImage({ ...image, alt: event.target.value })} /></label>
            {image.src && !preview && <p role="alert">Enter an HTTP(S) or site-relative image URL.</p>}
            {selected.src && <button type="button" disabled={busy} onClick={() => onSelect({ src: "", alt: "" })}>
              Remove image
            </button>}
          </details>
        </div>
      )}
      <div className={shell.pageDialogActions}>
        <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className={shell.pagePrimary} disabled={busy || (source !== "Plain color" && !preview)}
          onClick={() => {
            if (source === "Plain color") onColor?.(color);
            else if (preview) onSelect({ src: image.src.trim(), alt: image.alt.trim() });
          }}>
          {source === "Plain color" ? "Use this color" : kind === "photo" ? "Use this photo" : "Use this logo"}
        </button>
      </div>
    </ImageDialog>
  );
}
