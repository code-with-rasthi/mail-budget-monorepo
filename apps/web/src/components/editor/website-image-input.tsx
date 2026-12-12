/* eslint-disable @next/next/no-img-element */
import { useState } from "react";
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
  const [error, setError] = useState("");
  return (
    <div className={styles.imageChooser}>
      {src && <img src={src} alt="Selected image preview" />}
      <label className={styles.uploadImage}>
        Upload image
        <input
          type="file"
          aria-label="Upload image"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > 1024 * 1024) {
              setError("Choose a PNG, JPG, WebP or GIF up to 1 MB.");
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
        Uploads are saved in this browser for now. Up to 1 MB per image.
      </p>
      {error && (
        <p role="alert" className={styles.fieldHint}>
          {error}
        </p>
      )}
    </div>
  );
}
