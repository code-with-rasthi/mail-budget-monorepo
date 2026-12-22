"use client";

import {
  ColorField,
  Disclosure,
  Numeric,
  SelectField,
} from "../components/editor/style-inspector";
import type { BlockStyle } from "../components/editor/mock-data";
import { PublicationImagePicker } from "./publication-image-picker";
import { headerFieldUsesAlignment, SAMPLE_EMAIL_HEADER_IMAGE } from "../puck/newsletter/article-header";
import type { ArticleHeaderField, ArticleHeaderFieldStyle, EmailHeaderImage, ReadOnlinePosition } from "../puck/newsletter/model";
import { EMAIL_FONTS, normalizedEmailStyle } from "../puck/newsletter/render";
import styles from "./newsletter-editor.module.css";

export function EmailHeaderFieldInspector({
  field, value, disabled, onChange, headerText, onHeaderText, publicationId, image, onImage,
  welcome = false, readOnlinePosition, onReadOnlinePosition,
}: {
  field: ArticleHeaderField;
  value: Partial<BlockStyle>;
  disabled: boolean;
  onChange: (patch: ArticleHeaderFieldStyle) => void;
  headerText?: string;
  onHeaderText: (value: string) => void;
  publicationId?: string;
  image: EmailHeaderImage;
  onImage: (image: EmailHeaderImage) => void;
  welcome?: boolean;
  readOnlinePosition: ReadOnlinePosition;
  onReadOnlinePosition: (position: ReadOnlinePosition) => void;
}) {
  const style = normalizedEmailStyle(value);
  return (
    <fieldset className={styles.bodyInspectorFields} disabled={disabled}>
      {headerText !== undefined && (
        <Disclosure title="Content" initialOpen>
          <label className={styles.headerCopyField}>
            Text
            <textarea value={headerText} onChange={(event) => onHeaderText(event.target.value)} />
          </label>
        </Disclosure>
      )}
      {field === "readOnline" && (
        <Disclosure title="Layout" initialOpen>
          <SelectField label="Position" value={readOnlinePosition === "top" ? "Top of header" : "Bottom of header"}
            options={["Top of header", "Bottom of header"]}
            onChange={(position) => onReadOnlinePosition(position === "Top of header" ? "top" : "bottom")} />
        </Disclosure>
      )}
      {field === "cover" ? (
        <Disclosure title="Image" initialOpen>
          <PublicationImagePicker
            publicationId={publicationId}
            src={image.src}
            onSelect={(asset) => onImage({ src: asset?.url ?? "", alt: asset && !welcome ? image.alt : "" })}
          />
          {!welcome && (
            <button type="button" className={styles.mediaAction} onClick={() => onImage(SAMPLE_EMAIL_HEADER_IMAGE)}>
              Use sample image
            </button>
          )}
          <label className={styles.headerCopyField}>
            Alt text
            <input value={image.alt} maxLength={1000} onChange={(event) => onImage({ ...image, alt: event.target.value })} />
          </label>
          <Numeric label="Width" value={style.width} min={24} max={600} unit="Px"
            onChange={(width) => onChange({ width })} />
          <Numeric label="Corner radius" value={style.radius} min={0} max={40} unit="Px"
            onChange={(radius) => onChange({ radius })} />
          <SelectField label="Alignment" value={style.align} options={["left", "center", "right"]}
            onChange={(align) => onChange({ align })} />
        </Disclosure>
      ) : (
        <Disclosure title="Typography" initialOpen>
          <SelectField label="Font family" value={style.font} options={EMAIL_FONTS}
            onChange={(font) => onChange({ font })} />
          <Numeric label="Font size" value={style.fontSize} min={8} max={72} unit="Px"
            onChange={(fontSize) => onChange({ fontSize })} />
          <SelectField label="Weight" value={style.weight} options={["Regular", "Medium", "Semibold", "Bold"]}
            onChange={(weight) => onChange({ weight })} />
          <ColorField label="Color" value={value.color ?? style.color}
            onChange={(color) => onChange({ color })} />
          <Numeric label="Line height" value={style.lineHeight} min={0.8} max={3} step={0.1} unit="×"
            onChange={(lineHeight) => onChange({ lineHeight })} />
          <Numeric label="Letter spacing" value={style.letterSpacing} min={-2} max={8} step={0.1} unit="Px"
            onChange={(letterSpacing) => onChange({ letterSpacing })} />
          {headerFieldUsesAlignment(field) && (
            <SelectField label="Alignment" value={style.align} options={["left", "center", "right"]}
              onChange={(align) => onChange({ align })} />
          )}
        </Disclosure>
      )}
    </fieldset>
  );
}
