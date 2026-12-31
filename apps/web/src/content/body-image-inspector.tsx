"use client";

import {
  ColorField, Disclosure, ImageCornersField, ImageDimensionField, ImageFitField, ImageShape,
  Numeric, SegmentedField, SelectField, TextField,
} from "../components/editor/style-inspector";
import { LinkField } from "../components/editor/link-picker";
import { PaddingControl } from "../components/editor/padding-control";
import { ImageInput } from "../components/editor/website-image-input";
import { DeviceDropdown, ResponsiveInspectorContext } from "../components/editor/responsive-inspector";
import { replaceImageSource } from "../puck/shared/image-crop";
import { paddingSummary } from "../puck/shared/padding";
import { changeResponsiveStyle, hasResponsiveOverride, resetResponsiveStyle, type WebsiteDevice } from "../puck/shared/responsive-style";
import type { BodyProps, BodyStyle, PostImageFrame } from "./model";
import { normalizedBodyStyle } from "./render";
import { POST_IMAGE_FRAME_KEYS, postEmailImageWidth, postImageFrame } from "./post-image-style";
import shell from "../components/editor/editor-shell.module.css";
import styles from "./newsletter-editor.module.css";

type BodyImage = BodyProps["BodyImage"];

export function BodyImageInspector({
  value, onChange, disabled, web, device, setDevice,
}: {
  value: BodyImage;
  onChange: (patch: Partial<BodyImage>) => void;
  disabled: boolean;
  web: boolean;
  device: WebsiteDevice;
  setDevice: (device: WebsiteDevice) => void;
}) {
  const style = normalizedBodyStyle(value.style);
  const rawFrame = value.webFrame ?? {};
  const frame = postImageFrame(rawFrame, device);
  const emailWidth = postEmailImageWidth(value.emailWidth);
  const width = web ? frame.width : emailWidth;
  const changeStyle = (patch: Partial<BodyStyle>) => onChange({ style: { ...value.style, ...patch } });
  const changeFrame = (patch: Partial<PostImageFrame>) =>
    onChange({ webFrame: { ...rawFrame, ...changeResponsiveStyle(rawFrame, device, patch) } });
  const changeWidth = (next: number) => web ? changeFrame({ width: next }) : onChange({ emailWidth: next });
  return (
    <fieldset className={styles.bodyInspectorFields} disabled={disabled}>
      {web && (
        <ResponsiveInspectorContext.Provider value={{ enabled: true, device, setDevice }}>
          <div className={shell.deviceSettingsBar}>
            <DeviceDropdown label="Editing device" />
            {device !== "desktop" && <button type="button" className={shell.resetResponsive}
              disabled={!hasResponsiveOverride(rawFrame, device, POST_IMAGE_FRAME_KEYS)}
              onClick={() => {
                const inherited = { ...rawFrame, ...resetResponsiveStyle(rawFrame, device, POST_IMAGE_FRAME_KEYS) };
                onChange({ webFrame: Object.values(inherited).some((value) => value !== undefined) ? inherited : undefined });
              }}>↺ Reset device</button>}
          </div>
        </ResponsiveInspectorContext.Provider>
      )}
      <Disclosure title="Content" summary={value.name}>
        <TextField label="Layer name" value={value.name} onChange={(name) => onChange({ name })} />
      </Disclosure>
      <Disclosure title="Picture" initialOpen summary={value.src ? "Picture set" : "None"}>
        <ImageInput compact allowRemove disabled={disabled} src={value.src}
          onChange={(src) => onChange(replaceImageSource(src))} />
        <TextField label="Image URL" value={value.src} onChange={(src) => onChange(replaceImageSource(src))} />
        <TextField label="Describe the picture" value={value.alt} onChange={(alt) => onChange({ alt })} />
      </Disclosure>
      <Disclosure title={web ? "Fit" : "Corners"} initialOpen summary={web ? frame.fit : style.radius + " px"}>
        {web && <ImageFitField value={frame.fit} onChange={(fit) => changeFrame({ fit })} />}
        <ImageCornersField value={style.radius} onChange={(radius) => changeStyle({ radius })} />
        {web && <ImageShape
          value={{
            width: frame.width, height: frame.height,
            widthMode: frame.width ? "Fixed" : "Fill", heightMode: frame.height ? "Fixed" : "Hug",
          }}
          onChange={({ width: shapeWidth, height, heightMode }) =>
            changeFrame(heightMode === "Hug" ? { height: 0 } : { width: shapeWidth, height })}
        />}
      </Disclosure>
      <Disclosure title="Size" initialOpen summary={width ? width + " px" : "Full width"}>
        <ImageDimensionField label="Width" value={width} flexible="Fill" fixedDefault={web ? 640 : 320}
          min={web ? 1 : 24} max={web ? 4000 : 600} onChange={changeWidth} />
        {web && <ImageDimensionField label="Height" value={frame.height} flexible="Auto" fixedDefault={220}
          onChange={(height) => changeFrame({ height })} />}
      </Disclosure>
      <Disclosure title="Link" summary={value.href || "None"} add={!value.href}>
        <LinkField label="Destination" disabled={disabled}
          value={{ href: value.href ?? "" }} onSave={({ href }) => onChange({ href })} />
      </Disclosure>
      <Disclosure title="Border" summary={style.borderWidth ? style.borderWidth + " px" : "None"} add={!style.borderWidth}>
        <Numeric label="Border width" value={style.borderWidth ?? 0} max={8} unit="px"
          onChange={(borderWidth) => changeStyle({ borderWidth })} />
        <ColorField label="Border color" value={value.style?.borderColor ?? "#E4D8D4"}
          onChange={(borderColor) => changeStyle({ borderColor, borderWidth: style.borderWidth ?? 1 })} />
      </Disclosure>
      {web && (
        <Disclosure title="Effects" summary={frame.shadow === "None" ? (frame.opacity === 100 ? "None" : frame.opacity + "%") : frame.shadow}
          add={frame.shadow === "None" && frame.opacity === 100}>
          <Numeric label="Opacity" value={frame.opacity} max={100} unit="%" onChange={(opacity) => changeFrame({ opacity })} />
          <SelectField label="Shadow" value={frame.shadow} options={["None", "Soft", "Medium", "Strong"]}
            onChange={(shadow) => changeFrame({ shadow: shadow as PostImageFrame["shadow"] })} />
        </Disclosure>
      )}
      <Disclosure title="Layout" summary={paddingSummary(style)}>
        <SegmentedField label="Alignment" value={style.align}
          options={[
            { value: "left", label: "Left", icon: "align-left" },
            { value: "center", label: "Center", icon: "align-center" },
            { value: "right", label: "Right", icon: "align-right" },
          ]}
          onChange={(align) => changeStyle({ align: align as BodyStyle["align"] })} />
        <PaddingControl value={style} email onChange={changeStyle} />
      </Disclosure>
      <Disclosure title="Background" summary={style.background === "transparent" ? "None" : "Color"}>
        <SelectField label="Fill" value={style.background === "transparent" ? "Transparent" : "Solid"}
          options={["Solid", "Transparent"]}
          onChange={(fill) => changeStyle({
            background: fill === "Transparent" ? "transparent" : style.background === "transparent" ? "#FFFFFF" : style.background,
          })} />
        {style.background !== "transparent" && <ColorField label="Background" value={value.style?.background ?? style.background}
          onChange={(background) => changeStyle({ background })} />}
      </Disclosure>
    </fieldset>
  );
}
