"use client";

import {
  ColorField,
  Disclosure,
  ImageCornersField,
  Numeric,
  RangeField,
  SegmentedField,
  SelectField,
} from "../components/editor/style-inspector";
import type { BlockStyle } from "../components/editor/mock-data";
import { PublicationImagePicker } from "./publication-image-picker";
import {
  headerFieldUsesAlignment,
  SAMPLE_EMAIL_HEADER_IMAGE,
} from "../puck/newsletter/article-header";
import type {
  ArticleHeaderField,
  ArticleHeaderFieldStyle,
  EmailHeaderImage,
  ReadOnlinePosition,
} from "../puck/newsletter/model";
import { EMAIL_FONTS, normalizedEmailStyle } from "../puck/newsletter/render";
import { FontField } from "../components/editor/font-picker";
import styles from "./newsletter-editor.module.css";

export function EmailHeaderFieldInspector({
  field,
  value,
  disabled,
  onChange,
  headerText,
  onHeaderText,
  publicationId,
  image,
  onImage,
  welcome = false,
  readOnlinePosition,
  onReadOnlinePosition,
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
          <SelectField
            label="Position"
            value={readOnlinePosition === "top" ? "Top of header" : "Bottom of header"}
            options={["Top of header", "Bottom of header"]}
            onChange={(position) =>
              onReadOnlinePosition(position === "Top of header" ? "top" : "bottom")
            }
          />
        </Disclosure>
      )}
      {field === "cover" ? (
        <>
          <Disclosure title="Picture" initialOpen>
            <PublicationImagePicker
              compact
              publicationId={publicationId}
              src={image.src}
              onSelect={(asset) =>
                onImage({ src: asset?.url ?? "", alt: asset && !welcome ? image.alt : "" })
              }
            />
            {!welcome && (
              <button
                type="button"
                className={styles.mediaAction}
                onClick={() => onImage(SAMPLE_EMAIL_HEADER_IMAGE)}
              >
                Use sample image
              </button>
            )}
            <label className={styles.headerCopyField}>
              Describe the picture
              <input
                value={image.alt}
                maxLength={1000}
                onChange={(event) => onImage({ ...image, alt: event.target.value })}
              />
            </label>
          </Disclosure>
          <Disclosure title="Corners" initialOpen summary={style.radius + " px"}>
            <ImageCornersField value={style.radius} onChange={(radius) => onChange({ radius })} />
          </Disclosure>
          <Disclosure title="Size" initialOpen summary={style.width + " px"}>
            <Numeric
              label="Width"
              value={style.width}
              min={24}
              max={600}
              unit="px"
              onChange={(width) => onChange({ width })}
            />
          </Disclosure>
          <Disclosure title="Layout" summary={style.align}>
            <SegmentedField
              label="Alignment"
              value={style.align}
              options={[
                { value: "left", label: "Left", icon: "align-left" },
                { value: "center", label: "Center", icon: "align-center" },
                { value: "right", label: "Right", icon: "align-right" },
              ]}
              onChange={(align) => onChange({ align })}
            />
          </Disclosure>
        </>
      ) : (
        <Disclosure title="Typography" initialOpen summary={`${style.font}, ${style.fontSize}`}>
          <FontField
            label="Font family"
            value={style.font}
            fonts={EMAIL_FONTS}
            scope="email"
            onChange={(font) => onChange({ font })}
          />
          <Numeric
            label="Font size"
            value={style.fontSize}
            min={8}
            max={72}
            unit="px"
            onChange={(fontSize) => onChange({ fontSize })}
          />
          <SelectField
            label="Weight"
            value={style.weight}
            options={["Regular", "Medium", "Semibold", "Bold"]}
            onChange={(weight) => onChange({ weight })}
          />
          <ColorField
            label="Color"
            value={value.color ?? style.color}
            onChange={(color) => onChange({ color })}
          />
          <RangeField
            label="Line height"
            value={style.lineHeight}
            min={0.8}
            max={3}
            step={0.1}
            unit="×"
            onChange={(lineHeight) => onChange({ lineHeight })}
          />
          <RangeField
            label="Letter spacing"
            value={style.letterSpacing}
            min={-2}
            max={8}
            step={0.1}
            unit="px"
            onChange={(letterSpacing) => onChange({ letterSpacing })}
          />
          {headerFieldUsesAlignment(field) && (
            <SelectField
              label="Alignment"
              value={style.align}
              options={["left", "center", "right"]}
              onChange={(align) => onChange({ align })}
            />
          )}
        </Disclosure>
      )}
    </fieldset>
  );
}
