/* eslint-disable @next/next/no-img-element */
import { useState } from "react";
import { useEditorMedia } from "./editor-media";
import { useWebsiteTemplate } from "./website-template-context";
import styles from "./editor-shell.module.css";

export function WebsiteImageInput({
  src,
  onChange,
}: {
  src: string;
  onChange: (src: string) => void;
}) {
  const design = useWebsiteTemplate();
  const media = useEditorMedia();
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const limit = media?.maxBytes ?? 1024 * 1024;
  return (
    <div className={styles.imageChooser}>
      {src && <img src={src} alt="Selected image preview" />}
      <label className={styles.uploadImage}>
        {uploading ? "Uploading…" : "Upload image"}
        <input
          disabled={uploading}
          type="file"
          aria-label="Upload image"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > limit) {
              setError(
                "Choose a PNG, JPG, WebP or GIF up to " + Math.round(limit / 1024 / 1024) + " MB.",
              );
              return;
            }
            if (media) {
              setUploading(true);
              setError("");
              try {
                onChange(await media.upload(file));
              } catch (failure) {
                setError(
                  failure instanceof Error ? failure.message : "The image couldn't be uploaded.",
                );
              } finally {
                setUploading(false);
              }
              return;
            }
            const reader = new FileReader();
            reader.onerror = () => setError("This image could not be read.");
            reader.onload = () => {
              setError("");
              onChange(String(reader.result));
            };
            reader.readAsDataURL(file);
          }}
        />
      </label>
      {!!design?.assets.length && (
        <label className={styles.stackedField}>
          <span>Template images</span>
          <select
            aria-label="Choose template image"
            value=""
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">Choose an image…</option>
            {design.assets.map((asset) => (
              <option key={asset.id} value={asset.src}>
                {asset.name}
              </option>
            ))}
          </select>
        </label>
      )}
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
    </div>
  );
}
