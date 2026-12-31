import {
  ResponsiveInspectorContext,
  DeviceSettingsBar,
  ResponsiveGroupControl,
  useResponsiveInspector,
} from "./responsive-inspector";
import {
  resolveResponsiveStyle,
  changeResponsiveStyle,
  type WebsiteDevice,
  type ResponsiveGroup,
} from "@/puck/shared/responsive-style";
import { ImageInput } from "./website-image-input";
import { replaceImageSource } from "@/puck/shared/image-crop";
import { Fragment, useState, type ReactNode } from "react";
import { InspectorHeader, InspectorSection } from "./inspector-section";
import { InlineLink, InlineLook } from "./inline-inspector";
import { FontField } from "./font-picker";
import { LinkField } from "./link-picker";
import type { LinkDestination } from "./link-destination";
import type { IconName } from "./editor-icon";
import { marginValues } from "@/puck/shared/margin";
import { paddingUnit, paddingValues } from "@/puck/shared/padding";
import { layoutAlignment } from "@/puck/shared/responsive-layout";
import { HEADING_LEVEL_OPTIONS, isHeadingLevel } from "@/puck/shared/heading-levels";
import {
  BUTTON_SIZES,
  BUTTON_VARIANTS,
  buttonSizePatch,
  buttonVariant,
  buttonVariantPatch,
  type ButtonSize,
} from "@/puck/shared/button-presets";
import { EditorIcon } from "./editor-icon";
import { PaddingControl } from "./padding-control";
import { SpacingControl } from "./spacing-control";
import { BorderWidthControl } from "./border-width-control";
import type { BlockStyle, MockLayer } from "./mock-data";
import { EMAIL_FONTS } from "@/puck/newsletter/render";
import {
  emailFooterInset,
  emailFooterLogoWidth,
  FOOTER_LOGO_SIZE,
  MAX_FOOTER_INSET,
} from "@/puck/newsletter/footer";
import { getBackgroundType } from "@/puck/website/background";
import { SITE_FONTS, siteFontRole, usesSiteFont } from "@/puck/website/site-appearance";
import { useSiteAppearanceInspector } from "./site-appearance-context";
import { ColorField, ColorMenuField } from "./color-picker";
import { DIVIDER_LABEL_LIMIT, DIVIDER_PATTERNS, dividerPaint, type DividerPaint } from "@/puck/shared/divider";
export { ColorField } from "./color-picker";
import { useEmailAppearance } from "@/puck/newsletter/email-appearance-context";
import { emailFontRole, followsEmailFont } from "@/puck/newsletter/email-appearance";
import { inspectorControls } from "@/puck/shared/inspector-controls";
import styles from "./editor-shell.module.css";
import { BackgroundImageControls, ResponsiveLayoutControls } from "./responsive-controls";

export function Disclosure({
  title,
  initialOpen = false,
  summary,
  add,
  responsiveGroup,
  children,
}: {
  title: string;
  initialOpen?: boolean;
  summary?: ReactNode;
  add?: boolean;
  responsiveGroup?: ResponsiveGroup;
  children: ReactNode;
}) {
  const responsive = useResponsiveInspector();
  const group =
    responsiveGroup ??
    (
      { Fit: "Image", Style: "Background", Styles: "Background" } as Record<string, ResponsiveGroup>
    )[title] ??
    title;
  const isResponsive = [
    "Size",
    "Layout",
    "Website layout",
    "Position",
    "Surface",
    "Typography",
    "Image",
    "Line",
    "Effects",
    "Overlays",
    "Background",
  ].includes(group);
  return (
    <InspectorSection title={title} initiallyOpen={initialOpen} summary={summary} add={add}>
      {isResponsive && responsive.device !== "desktop" && (
        <ResponsiveGroupControl group={group as ResponsiveGroup} />
      )}
      {children}
    </InspectorSection>
  );
}

type NumberInputProps = {
  id?: string;
  label: string;
  value?: number;
  min: number;
  max: number;
  step?: number;
  placeholder?: string;
  onChange: (value: number) => void;
};

export function NumberInput({ id, label, value, min, max, step = 1, placeholder, onChange }: NumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      id={id}
      type="number"
      aria-label={label}
      value={draft ?? value ?? ""}
      placeholder={placeholder}
      min={min}
      max={max}
      step={step}
      onChange={(event) => {
        const { value: text, valueAsNumber } = event.currentTarget;
        setDraft(text);
        if (
          Number.isFinite(valueAsNumber) &&
          valueAsNumber >= min &&
          valueAsNumber <= max &&
          valueAsNumber !== value
        )
          onChange(valueAsNumber);
      }}
      onBlur={(event) => {
        const number = event.currentTarget.valueAsNumber;
        setDraft(null);
        if (draft === null || !Number.isFinite(number)) return;
        const bounded = Math.min(max, Math.max(min, number));
        if (bounded !== value) onChange(bounded);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
    />
  );
}

export function Numeric({
  label,
  value,
  onChange,
  unit,
  min = 0,
  max = 4000,
  step = 1,
  placeholder,
}: {
  label: string;
  value?: number;
  onChange: (value: number) => void;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
}) {
  return (
    <label className={styles.fieldRow}>
      <span>{label}</span>
      <span className={styles.numberField}>
        <NumberInput
          label={label}
          value={value}
          min={min}
          max={max}
          step={step}
          placeholder={placeholder}
          onChange={onChange}
        />
        {unit && <span>{unit}</span>}
      </span>
    </label>
  );
}

export function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly (string | { value: string; label: string })[];
  onChange: (value: string) => void;
}) {
  return (
    <label className={styles.fieldRow}>
      <span>{label}</span>
      <span className={styles.selectField}>
        <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
          {options.map((option) =>
            typeof option === "string" ? (
              <option key={option}>{option}</option>
            ) : (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ),
          )}
        </select>
      </span>
    </label>
  );
}

export function SwitchField({ label, checked, onChange }: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={styles.fieldRow}>
      <span>{label}</span>
      {/* Puck holds a focused field at what was typed. A switch has no draft, so Undo shows at once. */}
      <input type="checkbox" role="switch" aria-label={label} className={styles.inspectorSwitch}
        checked={checked} onFocus={(event) => event.stopPropagation()}
        onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

type Segment = { value: string; label: string; icon?: IconName };

export function SegmentedField({
  label,
  value,
  options,
  onChange,
  fullWidth,
}: {
  label: string;
  value: string;
  options: readonly Segment[];
  onChange: (value: string) => void;
  fullWidth?: boolean;
}) {
  return (
    <div className={styles.fieldRow}>
      {!fullWidth && !["Background type", "Fit", "Button style"].includes(label) && <span>{label}</span>}
      <div className={styles.inspectorSegments} role="group" aria-label={label}>
        {options.map((option) => (
          <button
            type="button"
            key={option.value}
            title={option.label}
            aria-label={option.label}
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.icon ? <EditorIcon name={option.icon} size={15} /> : option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function RangeField({
  label,
  value,
  onChange,
  unit,
  min = 0,
  max = 100,
  step = 1,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
}) {
  const progress = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return (
    <div className={styles.inspectorRange}>
      <span>{label}</span>
      <input
        type="range"
        aria-label={label + " slider"}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
        style={{ background: "linear-gradient(to right, #f46b42 " + progress + "%, #e1e1e5 0)" }}
      />
      <span className={styles.numberField}>
        <NumberInput
          label={label}
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={onChange}
        />
        {unit && <span>{unit}</span>}
      </span>
    </div>
  );
}

export function DividerLineControls({ value, onChange, maxThickness = 12, website = false }: {
  value: DividerPaint;
  onChange: (patch: DividerPaint) => void;
  maxThickness?: number;
  website?: boolean;
}) {
  const email = useEmailAppearance();
  const site = useSiteAppearanceInspector();
  const { pattern, width, thickness, color } = dividerPaint(value);
  return (
    <Disclosure title="Line" initialOpen>
      <SegmentedField label="Line style" fullWidth value={pattern}
        options={DIVIDER_PATTERNS.map((style) => ({ value: style, label: style[0].toUpperCase() + style.slice(1) }))}
        onChange={(style) => onChange({ dividerStyle: DIVIDER_PATTERNS.find((option) => option === style) })} />
      <ColorMenuField label="Color" palette={email ?? site ?? undefined} value={color}
        onChange={(color) => onChange(website ? { dividerColor: color } : { borderColor: color })} />
      <RangeField label="Thickness" value={thickness} min={1} max={maxThickness}
        onChange={(width) => onChange(website ? { dividerThickness: width } : { borderWidth: width })} />
      <RangeField label="Width" value={width} min={1} max={100} unit="%"
        onChange={(dividerWidth) => onChange({ dividerWidth })} />
    </Disclosure>
  );
}

export function DividerLabelControls({ value, onChange }: { value: string; onChange: (label: string) => void }) {
  return (
    <Disclosure title="Label" initialOpen>
      <TextField label="Label" value={value} placeholder="Optional"
        onChange={(label) => onChange(label.slice(0, DIVIDER_LABEL_LIMIT))} />
    </Disclosure>
  );
}

const cornerLabels = {
  TopLeft: "Top left corner",
  TopRight: "Top right corner",
  BottomLeft: "Bottom left corner",
  BottomRight: "Bottom right corner",
} as const;

const imageShapes = [
  { label: "Wide, 16:9", ratio: 16 / 9 },
  { label: "Landscape, 4:3", ratio: 4 / 3 },
  { label: "Square, 1:1", ratio: 1 },
  { label: "Portrait, 4:5", ratio: 4 / 5 },
] as const;

type ImageDimensions = Pick<BlockStyle, "width" | "height" | "widthMode" | "heightMode">;

export function ImageShape({
  value,
  onChange,
}: {
  value: ImageDimensions;
  onChange: (patch: Partial<ImageDimensions>) => void;
}) {
  const ratio =
    value.widthMode === "Fixed" && value.heightMode === "Fixed" && value.height > 0
      ? value.width / value.height
      : undefined;
  const shape = imageShapes.find(
    (option) => ratio !== undefined && Math.abs(option.ratio - ratio) < 0.015,
  )?.label;
  const selected = shape ?? (value.heightMode === "Hug" ? "Original" : "Custom");
  return (
    <SelectField
      label="Shape"
      value={selected}
      options={[
        ...(selected === "Custom" ? ["Custom"] : []),
        "Original",
        ...imageShapes.map((option) => option.label),
      ]}
      onChange={(label) => {
        if (label === "Original") onChange({ heightMode: "Hug" });
        const option = imageShapes.find((item) => item.label === label);
        if (option) {
          const width = Math.min(3200, Math.max(1, value.width || 640));
          onChange({
            widthMode: "Fixed",
            heightMode: "Fixed",
            width,
            height: Math.round(width / option.ratio),
          });
        }
      }}
    />
  );
}

export function ImageFitField({ value, onChange, includeOriginal = true }: {
  value: string;
  onChange: (fit: "Cover" | "Contain" | "Original") => void;
  includeOriginal?: boolean;
}) {
  return <SegmentedField label="Fit" value={value}
    options={[
      { value: "Cover", label: "Fill" },
      { value: "Contain", label: "Fit" },
      ...(includeOriginal ? [{ value: "Original", label: "Original" }] : []),
    ]}
    onChange={(fit) => onChange(fit === "Contain" || fit === "Original" ? fit : "Cover")}
  />;
}

export function ImageCornersField({ value, max = 40, onChange }: {
  value: number;
  max?: number;
  onChange: (radius: number) => void;
}) {
  return <RangeField label="Corners" value={value} max={max} unit="px" onChange={onChange} />;
}

export function ImageDimensionField({ label, value, flexible, fixedDefault, min = 1, max = 4000, onChange }: {
  label: "Width" | "Height";
  value: number;
  flexible: "Fill" | "Auto";
  fixedDefault: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
}) {
  return <div className={styles.dimensionRow}>
    <span>{label}</span>
    {value > 0
      ? <NumberInput label={label + " in pixels"} value={value} min={min} max={max} onChange={onChange} />
      : <span>{flexible === "Fill" ? "100%" : "Auto"}</span>}
    <label className={styles.selectField}>
      <select aria-label={label + " sizing"} value={value > 0 ? "Fixed" : flexible}
        onChange={(event) => onChange(event.target.value === "Fixed" ? fixedDefault : 0)}>
        <option>{flexible}</option>
        <option>Fixed</option>
      </select>
    </label>
  </div>;
}

function PrimaryLayoutAlignment({
  value,
  onChange,
}: {
  value: BlockStyle;
  onChange: (patch: Partial<BlockStyle>) => void;
}) {
  const grid = value.direction === "Grid";
  const row = value.direction === "Horizontal";
  const { alignItems, justifyItems } = layoutAlignment(value);
  return (
    <SegmentedField
      label="Alignment"
      value={(grid ? justifyItems : alignItems).replace("flex-", "")}
      options={
        row
          ? [
              { value: "start", label: "Top", icon: "align-top" },
              { value: "center", label: "Center", icon: "align-middle" },
              { value: "end", label: "Bottom", icon: "align-bottom" },
            ]
          : [
              { value: "start", label: "Left", icon: "align-left" },
              { value: "center", label: "Center", icon: "align-center" },
              { value: "end", label: "Right", icon: "align-right" },
            ]
      }
      onChange={(next) =>
        onChange(
          grid
            ? { justifyItems: next as BlockStyle["justifyItems"] }
            : { alignItems: next as BlockStyle["alignItems"] },
        )
      }
    />
  );
}

export function TextField({
  label,
  value,
  placeholder,
  multiline,
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  multiline?: boolean;
  onChange: (value: string) => void;
}) {
  const Input = multiline ? "textarea" : "input";
  return (
    <label className={styles.stackedField}>
      <span>{label}</span>
      <Input
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

type InspectorProps = {
  responsiveDevice?: { device: WebsiteDevice; setDevice: (device: WebsiteDevice) => void };
  contextLabel?: string;
  block: MockLayer;
  blockType: string;
  value: BlockStyle;
  onChange: (patch: Partial<BlockStyle>) => void;
  actions?: ReactNode;
  extra?: ReactNode;
  content?: {
    name: string;
    anchor?: string;
    text?: string;
    label?: string;
    src?: string;
    href?: string;
    icon?: string;
    level?: string;
    unsubscribeLabel?: string;
    unsubscribeUrl?: string;
  };
  onContentChange?: (patch: Record<string, unknown>) => void;
  buttonDestination?: { value: LinkDestination; onSave: (destination: LinkDestination) => void };
  buttonLinkHint?: string;
  /** Space around the widget, when it is not one of its own margin fields. */
  margin?: ReactNode;
  imageReadOnly?: boolean;
  saveLabel?: string;
  email?: boolean;
  columnTarget?: {
    value: "left" | "right";
    onChange: (value: "left" | "right") => void;
  };
};

export function StyleInspector(props: InspectorProps) {
  const device = props.responsiveDevice?.device ?? "desktop";
  const enabled = !props.email && !!props.responsiveDevice;
  return (
    <ResponsiveInspectorContext.Provider
      value={{
        enabled,
        device,
        setDevice: props.responsiveDevice?.setDevice ?? (() => {}),
        raw: props.value,
        write: props.onChange,
      }}
    >
      <InspectorPanel
        {...props}
        value={enabled ? resolveResponsiveStyle(props.value, device) : props.value}
        onChange={(patch) =>
          props.onChange(enabled ? changeResponsiveStyle(props.value, device, patch) : patch)
        }
      />
    </ResponsiveInspectorContext.Provider>
  );
}

function InspectorPanel({
  block,
  blockType,
  value,
  onChange,
  actions,
  content,
  onContentChange,
  buttonDestination,
  buttonLinkHint,
  margin: marginControls,
  imageReadOnly,
  saveLabel = "Not saved",
  email = false,
  columnTarget,
  extra,
  contextLabel,
}: InspectorProps) {
  const responsive = useResponsiveInspector();
  const appearance = useSiteAppearanceInspector();
  const emailAppearance = useEmailAppearance();
  const emailDefault = emailAppearance?.[emailFontRole(blockType)];
  const emailFontLabel = emailDefault ? `Email font (${emailDefault})` : "Email font";
  const defaultFont = appearance?.[siteFontRole(blockType)];
  const siteFontLabel = defaultFont ? `Site font (${defaultFont})` : "Site font";
  const controls = inspectorControls(blockType, value);
  const has = (control: Parameters<typeof controls.has>[0]) => controls.has(control);
  const divider = blockType === "EmailDivider" || blockType === "Divider";
  const form = blockType === "Form" || blockType === "SubscribeForm" || blockType === "AccountPanel";
  const layout = has("direction") || has("columns") || has("emailColumns") || has("footerInset");
  const heading = ["Heading", "EmailHeading", "EmailHeader"].includes(blockType);
  const emailSurface =
    email &&
    (blockType === "EmailFooter" || blockType === "EmailSection" || blockType === "EmailContainer");
  const gradient = (!email || emailSurface) && getBackgroundType(value) === "gradient";
  const emailImageCorners = (blockType === "EmailImage" || blockType === "EmailCover") && has("radius");
  const image = has("imageSource") || has("imageFit") || emailImageCorners;
  const inlineCopy = ["Heading", "Text", "RichText", "EmailHeading", "EmailText"].includes(
    blockType,
  );
  const width = value.contentWidth
    ? "Content width"
    : value.widthMode === "Fill"
      ? "Full width"
      : value.widthMode === "Hug"
        ? has("typography")
          ? "Fits the text"
          : "Fits content"
        : value.width == null ? "Auto" : value.width + " px";
  const sizeSummary =
    has("width") || value.contentWidth
      ? width
      : value.heightMode === "Fixed"
        ? value.height + " px"
        : "Auto";
  const margin = marginValues(value);
  const padding = paddingValues(value);
  const buttonSize =
    Object.entries(BUTTON_SIZES).find(
      ([, preset]) =>
        value.fontUnit === "Px" &&
        paddingUnit(value) === "px" &&
        value.fontSize === preset.fontSize &&
        Object.values(padding).every((side) => side === preset.padding),
    )?.[0] ?? "";
  const variant = has("button") ? buttonVariant(value) : undefined;
  const layoutSummary = layout
    ? value.direction === "Grid"
      ? "Grid"
      : value.direction
    : margin.Bottom
      ? margin.Bottom + " below"
      : "Default";
  const visibleDevices = [
    !responsive.raw?.hideDesktop && "Desktop",
    !responsive.raw?.hideTablet && "Tablet",
    !responsive.raw?.hideMobile && "Mobile",
  ].filter(Boolean);
  const visibilitySummary =
    visibleDevices.length === 3 ? "All screens" : visibleDevices.join(", ") || "Hidden";
  const fontSummary =
    (email
      ? followsEmailFont(value) && emailDefault
        ? emailDefault
        : value.font
      : usesSiteFont(value) && defaultFont
        ? defaultFont
        : value.font) +
    ", " +
    value.fontSize;
  const effectsSummary =
    value.shadow && value.shadow !== "None"
      ? value.shadow
      : value.opacity < 100
        ? value.opacity + "%"
        : "None";
  const borderSummary =
    value.borderWidth ||
    value.borderTopWidth ||
    value.borderRightWidth ||
    value.borderBottomWidth ||
    value.borderLeftWidth
      ? "Custom"
      : "None";
  const backgroundSummary =
    getBackgroundType(value) === "gradient"
      ? "Gradient"
      : getBackgroundType(value) === "image"
        ? "Image"
        : value.background === "transparent"
          ? "None"
          : "Color";
  const alignment = (
    <>
      {has("horizontalAlign") && (
        <SegmentedField
          label="Alignment"
          value={value.align}
          options={[
            { value: "left", label: "Left", icon: "align-left" },
            { value: "center", label: "Center", icon: "align-center" },
            { value: "right", label: "Right", icon: "align-right" },
          ]}
          onChange={(align) => onChange({ align })}
        />
      )}
      {has("verticalAlign") && (
        <SegmentedField
          label="Vertical alignment"
          value={value.verticalAlign}
          options={[
            { value: "top", label: "Top", icon: "align-top" },
            { value: "middle", label: "Middle", icon: "align-middle" },
            { value: "bottom", label: "Bottom", icon: "align-bottom" },
          ]}
          onChange={(verticalAlign) => onChange({ verticalAlign })}
        />
      )}
    </>
  );

  const groups = {
    content: !form && content && onContentChange && (
      <Disclosure
        title="Content"
        summary={content.name}
        initialOpen={!has("typography") && !has("imageSource") && !has("button") && !layout}
      >
        <TextField
          label="Layer name"
          value={content.name}
          onChange={(name) => onContentChange({ name })}
        />
        {has("text") && content.text !== undefined && (
          <label className={styles.stackedField}>
            <span>{heading ? "Heading text" : "Text content"}</span>
            <textarea
              aria-label={heading ? "Heading text" : "Text content"}
              rows={4}
              value={content.text}
              onChange={(event) => onContentChange({ text: event.target.value })}
            />
          </label>
        )}
        {["Text", "Heading", "RichText", "EmailText", "EmailHeading"].includes(blockType) && (
          <p className={styles.fieldHint}>Select text on the canvas to format it.</p>
        )}

        {has("unsubscribe") && content.unsubscribeLabel !== undefined && (
          <TextField
            label="Unsubscribe label"
            value={content.unsubscribeLabel}
            onChange={(unsubscribeLabel) => onContentChange({ unsubscribeLabel })}
          />
        )}
        {has("unsubscribe") && content.unsubscribeUrl !== undefined && (
          <>
            <TextField
              label="Unsubscribe URL"
              value={content.unsubscribeUrl}
              onChange={(unsubscribeUrl) => onContentChange({ unsubscribeUrl })}
            />
            <p className={styles.fieldHint}>
              Use a URL or keep {"{{unsubscribe_url}}"} to fill when sending.
            </p>
          </>
        )}
        {has("emailColumns") && columnTarget && (
          <SelectField
            label="Add to column"
            value={columnTarget.value === "left" ? "Left" : "Right"}
            options={["Left", "Right"]}
            onChange={(value) => columnTarget.onChange(value === "Left" ? "left" : "right")}
          />
        )}
      </Disclosure>
    ),
    picture: content && onContentChange && (has("imageSource") || has("imageAlt")) && (
      <Disclosure title="Picture" initialOpen summary={content.src ? "Picture set" : "None"}>
        {has("imageSource") && content.src !== undefined && (
          <>
            <ImageInput compact src={content.src} allowRemove={blockType !== "Logo"} disabled={imageReadOnly}
              onChange={(src) => onContentChange(replaceImageSource(src))} />
            <TextField
              label="Image URL"
              value={content.src}
              onChange={(src) => onContentChange(replaceImageSource(src))}
            />
            <p className={styles.fieldHint}>
              {email
                ? "Use an absolute HTTP(S) image URL. Images keep their aspect ratio."
                : "Use an image URL or a file path from this site."}
            </p>
          </>
        )}
        {has("imageAlt") && (
          <TextField
            label="Describe the picture"
            value={value.alt}
            placeholder="Describe this image"
            onChange={(alt) => onChange({ alt })}
          />
        )}
      </Disclosure>
    ),
    button: has("button") && blockType !== "Account" && (
      <Disclosure title="Button" initialOpen>
        <TextField label="Text" value={value.label} onChange={(label) => onChange({ label })} />
        <LinkField label="Goes to" absolute={email && !buttonDestination} keepPageId={!email && !!buttonDestination}
          allowNewTab={!email && !!buttonDestination} allowSignInModal={!email && !!buttonDestination}
          value={buttonDestination?.value ?? { href: value.url ?? "" }}
          onSave={buttonDestination?.onSave ?? (({ href }) => onChange({ url: href }))} />
        {buttonLinkHint && <p className={styles.fieldHint}>{buttonLinkHint}</p>}
        {!email && content?.icon !== undefined && onContentChange && (
          <SwitchField label="Show arrow"
            checked={content.icon.startsWith("arrow-") || content.icon === "chevron-right"}
            onChange={(arrow) => onContentChange({ icon: arrow ? "arrow-right" : "none" })} />
        )}
      </Disclosure>
    ),
    buttonStyle: variant && (
      <Disclosure title="Style" initialOpen summary={variant}>
        <SegmentedField
          label="Button style"
          value={variant}
          options={BUTTON_VARIANTS.map((option) => ({ label: option, value: option }))}
          onChange={(option) => {
            if (option !== variant) onChange(buttonVariantPatch(value, option as typeof variant));
          }}
        />
        <ColorField
          label="Color"
          value={
            variant === "Filled"
              ? value.background
              : variant === "Outline"
                ? value.borderColor
                : value.color
          }
          onChange={(color) =>
            onChange(
              variant === "Filled"
                ? { background: color }
                : variant === "Outline"
                  ? { borderColor: color }
                  : { color },
            )
          }
        />
        <ColorField
          label="Text color"
          value={value.color}
          onChange={(color) => onChange({ color })}
        />
        <SegmentedField
          label="Size"
          value={buttonSize}
          options={Object.keys(BUTTON_SIZES).map((size) => ({ label: size, value: size }))}
          onChange={(size) => onChange(buttonSizePatch(size as ButtonSize))}
        />
        {has("radius") && (
          <RangeField
            label="Corners"
            value={value.radius}
            max={email ? 40 : 120}
            unit="px"
            onChange={(radius) => onChange({ radius })}
          />
        )}
        {email && <p className={styles.fieldHint}>Emails can’t show button icons or hover effects.</p>}
      </Disclosure>
    ),
    typography: has("typography") && (
      <Disclosure title="Typography" initialOpen={!has("button") && !divider} summary={fontSummary}>
        {has("headingLevel") && content && onContentChange && (
          <SelectField
            label="Style"
            value={isHeadingLevel(content.level) ? content.level : "h2"}
            options={HEADING_LEVEL_OPTIONS}
            onChange={(level) => onContentChange({ level })}
          />
        )}
        <FontField
          label="Font"
          scope={email ? "email" : "site"}
          value={
            email && emailAppearance && followsEmailFont(value)
              ? emailFontLabel
              : !email && appearance && usesSiteFont(value)
                ? siteFontLabel
                : value.font
          }
          fonts={email ? EMAIL_FONTS : SITE_FONTS}
          defaultOption={email && emailAppearance ? { value: emailFontLabel, label: emailFontLabel }
            : !email && appearance ? { value: siteFontLabel, label: siteFontLabel } : undefined}
          displayFont={email && emailAppearance && followsEmailFont(value) ? emailDefault
            : !email && appearance && usesSiteFont(value) ? defaultFont : undefined}
          onChange={(font) =>
            onChange(
              email && emailAppearance
                ? font === emailFontLabel
                  ? { font: "Arial", useEmailFont: true }
                  : { font, useEmailFont: false }
                : !email && appearance
                  ? font === siteFontLabel
                    ? { useSiteFont: true }
                    : { font, useSiteFont: false }
                  : { font },
            )
          }
        />
        <SelectField
          label="Weight"
          value={value.weight}
          options={["Regular", "Medium", "Semibold", "Bold"]}
          onChange={(weight) => onChange({ weight })}
        />
        <div className={styles.dimensionRow}>
          <label htmlFor="font-size">Size</label>
          <NumberInput
            id="font-size"
            label="Font size"
            min={email ? 8 : 1}
            max={email ? 72 : 160}
            value={value.fontSize}
            onChange={(fontSize) => onChange({ fontSize })}
          />
          <div className={styles.selectField}>
            <select
              aria-label="Font size unit"
              value={value.fontUnit}
              disabled={email}
              onChange={(event) => onChange({ fontUnit: event.target.value })}
            >
              <option value="Px">px</option>
              {!email && <option value="Rem">rem</option>}
            </select>
          </div>
        </div>
        {!has("button") && (
          <ColorField
            label="Color"
            value={value.color}
            contrastColor={
              !value.textGradient &&
              getBackgroundType(value) === "solid" &&
              (value.backgroundOpacity ?? 100) === 100
                ? value.background
                : undefined
            }
            onChange={(color) => onChange({ color })}
          />
        )}
        {alignment}
        {inlineCopy && <InlineLook id={block.id} />}
        <RangeField
          label="Line height"
          value={value.lineHeight}
          min={email ? 0.8 : 0.5}
          max={email ? 3 : 4}
          step={0.1}
          unit="×"
          onChange={(lineHeight) => onChange({ lineHeight })}
        />
        <RangeField
          label="Letter"
          value={value.letterSpacing}
          min={email ? -2 : -10}
          max={email ? 8 : 30}
          step={0.1}
          unit="px"
          onChange={(letterSpacing) => onChange({ letterSpacing })}
        />
      </Disclosure>
    ),
    typographyOptions: (has("fluidText") ||
      (!email &&
        ["Heading", "Text", "RichText", "ArticleTitle", "ArticleExcerpt"].includes(blockType))) && (
      <Disclosure
        title="Typography options"
        responsiveGroup="Typography"
        summary={value.fluidText || value.textGradient ? "Custom" : "Default"}
      >
        {has("fluidText") && (
          <>
            <SwitchField label="Fluid text" checked={!!value.fluidText}
              onChange={(fluidText) => onChange({ fluidText })} />
            {value.fluidText && (
              <Numeric
                label="Minimum font size"
                value={value.minFontSize || 24}
                min={8}
                max={160}
                unit="px"
                onChange={(minFontSize) => onChange({ minFontSize })}
              />
            )}
          </>
        )}
        {!email &&
          ["Heading", "Text", "RichText", "ArticleTitle", "ArticleExcerpt"].includes(blockType) && (
            <>
              <SwitchField label="Text gradient" checked={!!value.textGradient}
                onChange={(textGradient) => onChange({ textGradient })} />
              {value.textGradient && (
                <>
                  <ColorField
                    label="Gradient top"
                    value={value.textGradientStart ?? value.color}
                    onChange={(textGradientStart) => onChange({ textGradientStart })}
                  />
                  <ColorField
                    label="Gradient bottom"
                    value={value.textGradientEnd ?? "#D6D6D6"}
                    onChange={(textGradientEnd) => onChange({ textGradientEnd })}
                  />
                </>
              )}
            </>
          )}
      </Disclosure>
    ),
    imageFit: (has("imageFit") || emailImageCorners) && (
      <Disclosure title={emailImageCorners ? "Corners" : "Fit"} initialOpen
        summary={emailImageCorners ? value.radius + " px" : value.fit}>
        {has("imageFit") && <ImageFitField value={value.fit} includeOriginal={blockType !== "ArticleCover"}
          onChange={(fit) => onChange({ fit })} />}
        {has("radius") && (
          <ImageCornersField
            value={value.radius}
            max={email ? 40 : 120}
            onChange={(radius) => onChange({ radius })}
          />
        )}
        {blockType === "Image" && <ImageShape value={value} onChange={onChange} />}
      </Disclosure>
    ),
    link: inlineCopy ? (
      <InlineLink id={block.id} />
    ) : ["Image", "EmailImage"].includes(blockType) && content && onContentChange ? (
      <Disclosure title="Link" summary={content.href || "None"} add={!content.href}>
        <LinkField label="Destination" absolute={email} disabled={imageReadOnly} value={{ href: content.href ?? "" }}
          onSave={({ href }) => onContentChange({ href })} />
      </Disclosure>
    ) : null,
    layout: (layout ||
      has("gap") ||
      has("gridSpan") ||
      has("margin") ||
      marginControls ||
      (!has("typography") && (has("horizontalAlign") || has("verticalAlign")))) && (
      <Disclosure title="Layout" initialOpen={layout} summary={layoutSummary}>
        {has("direction") && (
          <SegmentedField
            label="Arrange"
            value={value.direction}
            options={[
              { value: "Vertical", label: "Vertical", icon: "arrange-vertical" },
              { value: "Horizontal", label: "Horizontal", icon: "arrange-horizontal" },
              { value: "Grid", label: "Grid", icon: "arrange-grid" },
            ]}
            onChange={(direction) => onChange({ direction })}
          />
        )}
        {has("responsiveLayout") ? (
          <PrimaryLayoutAlignment value={value} onChange={onChange} />
        ) : (
          !has("typography") && alignment
        )}
        {has("gap") && (
          <RangeField
            label="Gap"
            value={value.gap}
            unit="px"
            max={email ? 60 : 120}
            onChange={(gap) => onChange({ gap })}
          />
        )}
        {has("footerInset") && (
          <Numeric
            label="Side spacing"
            value={emailFooterInset(value.footerInset)}
            unit="px"
            max={MAX_FOOTER_INSET}
            onChange={(footerInset) => onChange({ footerInset })}
          />
        )}
        {!layout && has("margin") && (
          <SpacingControl kind="margin" value={value} onChange={onChange} />
        )}
        {marginControls}
      </Disclosure>
    ),
    layoutOptions: (has("responsiveLayout") ||
      has("gridSpan") ||
      (layout && has("margin")) ||
      has("columns") ||
      has("emailColumns")) && (
      <Disclosure title="Layout options" responsiveGroup="Layout" summary="More">
        {has("responsiveLayout") && <ResponsiveLayoutControls value={value} onChange={onChange} />}
        {has("responsiveLayout") && alignment}
        {has("gridSpan") && (
          <>
            <Numeric
              label="Column span"
              value={value.columnSpan ?? 1}
              min={1}
              max={4}
              onChange={(columnSpan) => onChange({ columnSpan })}
            />
            <Numeric
              label="Row span"
              value={value.rowSpan ?? 1}
              min={1}
              max={4}
              onChange={(rowSpan) => onChange({ rowSpan })}
            />
            <p className={styles.fieldHint}>
              Grid placement for this device. Tablet and mobile use single cells until overridden.
            </p>
          </>
        )}

        {layout && has("margin") && (
          <SpacingControl kind="margin" value={value} onChange={onChange} />
        )}
        {has("columns") && blockType !== "Columns" && (
          <Numeric
            label="Columns"
            value={value.columns}
            min={1}
            max={4}
            onChange={(columns) => onChange({ columns })}
          />
        )}
        {has("emailColumns") && (
          <p className={styles.fieldHint}>Set the widths and mobile behavior in Column layout.</p>
        )}
      </Disclosure>
    ),
    padding: has("padding") && (
      <Disclosure
        title="Space inside"
        initialOpen={layout || divider}
        summary={
          padding.Top + " / " + padding.Right + " / " + padding.Bottom + " / " + padding.Left
        }
      >
        <PaddingControl value={value} onChange={onChange} email={email} />
      </Disclosure>
    ),
    background: has("background") && (
      <Disclosure
        title="Background"
        responsiveGroup="Background"
        initialOpen={layout || block.kind === "footer"}
        summary={backgroundSummary}
      >
        {divider || (email && !emailSurface) ? (
          <ColorField
            label="Background"
            value={value.background}
            allowTransparent
            onChange={(background) => onChange({ background })}
          />
        ) : (
          <fieldset className={styles.backgroundSettings}>
            <legend className={styles.srOnly}>Background</legend>
            <SegmentedField
              label="Background type"
              value={
                getBackgroundType(value) === "image" ? "Image" : gradient ? "Gradient" : "Solid"
              }
              options={[
                { value: "Solid", label: "Color" },
                { value: "Gradient", label: "Gradient" },
                ...(has("backgroundImage") ? [{ value: "Image", label: "Image" }] : []),
              ]}
              onChange={(next) =>
                onChange({
                  backgroundType:
                    next === "Image" ? "image" : next === "Gradient" ? "gradient" : "solid",
                  ...(next === "Gradient" && !value.gradientTo ? { gradientTo: "#FFFFFF" } : {}),
                })
              }
            />
            <ColorField
              label={
                getBackgroundType(value) === "image"
                  ? "Fallback color"
                  : gradient
                    ? "From"
                    : "Background color"
              }
              value={value.background}
              allowTransparent
              opacity={!email ? (value.backgroundOpacity ?? 100) : undefined}
              onOpacityChange={
                !email ? (backgroundOpacity) => onChange({ backgroundOpacity }) : undefined
              }
              onChange={(background) => onChange({ background })}
            />
            {has("backgroundImage") && getBackgroundType(value) === "image" && (
              <BackgroundImageControls value={value} onChange={onChange} />
            )}
            {gradient && (
              <>
                <ColorField
                  label="To"
                  value={value.gradientTo || "#FFFFFF"}
                  onChange={(gradientTo) => onChange({ gradientTo })}
                />
                <Numeric
                  label="Gradient angle"
                  value={value.gradientAngle ?? 180}
                  max={360}
                  unit="°"
                  onChange={(gradientAngle) => onChange({ gradientAngle })}
                />
              </>
            )}
            {!email && (
              <Numeric
                label="Background opacity"
                value={value.backgroundOpacity ?? 100}
                max={100}
                unit="%"
                onChange={(backgroundOpacity) => onChange({ backgroundOpacity })}
              />
            )}
          </fieldset>
        )}
      </Disclosure>
    ),
    size: (has("width") || has("height") || has("maxWidth") || has("minHeight")) && (
      <Disclosure title="Size" summary={sizeSummary} initialOpen={image}>
        {has("width") && (
          <div className={styles.dimensionRow}>
            <label htmlFor="block-width">Width</label>
            {has("fixedWidth") ? (
              <input
                id="block-width"
                type="number"
                min={email ? 24 : 0}
                max={email ? 600 : 4000}
                value={value.width}
                onChange={(event) =>
                  onChange({
                    width: Math.min(
                      email ? 600 : 4000,
                      Math.max(email ? 24 : 0, Number(event.target.value)),
                    ),
                  })
                }
              />
            ) : (
              <span>{value.widthMode === "Fill" ? "100%" : "Auto"}</span>
            )}
            <div className={styles.selectField}>
              <select
                id={has("fixedWidth") ? undefined : "block-width"}
                aria-label="Width sizing"
                value={value.widthMode}
                onChange={(event) => onChange({ widthMode: event.target.value })}
              >
                {(["EmailImage", "EmailCover", "EmailPublicationLogo"].includes(blockType) &&
                value.widthMode !== "Hug"
                  ? ["Fixed", "Fill"]
                  : ["Fixed", "Fill", "Hug"]
                ).map((label) => (
                  <option key={label}>{label}</option>
                ))}
              </select>
            </div>
          </div>
        )}
        {has("height") && (
          <div className={styles.dimensionRow}>
            <label htmlFor="block-height">Height</label>
            {has("fixedHeight") ? (
              <input
                id="block-height"
                type="number"
                min={0}
                max={4000}
                value={value.height}
                onChange={(event) =>
                  onChange({
                    height: Math.min(4000, Math.max(0, Number(event.target.value))),
                  })
                }
              />
            ) : (
              <span>{value.heightMode === "Fill" ? "100%" : "Auto"}</span>
            )}
            <div className={styles.selectField}>
              <select
                id={has("fixedHeight") ? undefined : "block-height"}
                aria-label="Height sizing"
                value={value.heightMode}
                onChange={(event) => onChange({ heightMode: event.target.value })}
              >
                {["Fixed", "Fill", "Hug"].map((label) => (
                  <option key={label}>{label}</option>
                ))}
              </select>
            </div>
          </div>
        )}
        {has("maxWidth") && (
          <Numeric
            label="Max width"
            value={value.maxWidth || 0}
            unit="px"
            onChange={(maxWidth) => onChange({ maxWidth })}
          />
        )}
        {has("minHeight") && (
          <Numeric
            label="Minimum height"
            value={value.minHeight || 0}
            unit="px"
            onChange={(minHeight) => onChange({ minHeight })}
          />
        )}
        {has("clip") && (
          <SwitchField label="Clip overflow" checked={!!value.clip} onChange={(clip) => onChange({ clip })} />
        )}
      </Disclosure>
    ),
    border: has("border") && (
      <Disclosure title="Border" summary={borderSummary} add={borderSummary === "None"}>
        <ColorField
          label="Border"
          value={value.borderColor}
          onChange={(borderColor) => onChange({ borderColor })}
        />
        <BorderWidthControl value={value} onChange={onChange} />
        {has("radius") && !has("imageFit") && !emailImageCorners && !has("button") && (
          <Numeric
            label="Corners"
            value={value.radius}
            unit="px"
            max={email ? 40 : 120}
            onChange={(radius) => onChange({ radius })}
          />
        )}
      </Disclosure>
    ),
    visibility: !email && has("visibility") && (
      <Disclosure title="Show on" summary={visibilitySummary}>
        {(["desktop", "tablet", "mobile"] as const).map((device) => {
          const key =
            device === "desktop"
              ? "hideDesktop"
              : device === "tablet"
                ? "hideTablet"
                : "hideMobile";
          return (
            <SwitchField key={device} label={`Hide on ${device}`} checked={!!responsive.raw?.[key]}
              onChange={(hidden) => responsive.write?.({ [key]: hidden })} />
          );
        })}
        <p className={styles.fieldHint}>
          Hidden blocks stay in Layers so you can select and show them again.
        </p>
      </Disclosure>
    ),
    effects: has("effects") && (
      <Disclosure title="Effects" summary={effectsSummary} add={effectsSummary === "None"}>
        <Numeric
          label="Opacity"
          value={value.opacity}
          max={100}
          unit="%"
          onChange={(opacity) => onChange({ opacity })}
        />
        <SelectField
          label="Shadow"
          value={value.shadow}
          options={["None", "Soft", "Medium", "Strong"]}
          onChange={(shadow) => onChange({ shadow })}
        />
      </Disclosure>
    ),
    overlay: has("overlay") && (
      <Disclosure
        title="Overlays"
        summary={value.overlayOpacity ? value.overlayOpacity + "%" : "None"}
        add={!value.overlayOpacity}
      >
        <ColorField
          label="Overlay color"
          value={value.overlay}
          opacity={value.overlayOpacity}
          onOpacityChange={(overlayOpacity) => onChange({ overlayOpacity })}
          onChange={(color) => onChange({ overlay: color })}
        />
        <Numeric
          label="Strength"
          value={value.overlayOpacity}
          max={100}
          unit="%"
          onChange={(overlayOpacity) => onChange({ overlayOpacity })}
        />
      </Disclosure>
    ),
    websiteLayout: !email && (has("sharedWidth") || has("outerGutter")) && (
      <Disclosure title="Website layout">
        {has("sharedWidth") && (
          <SwitchField label="Shared content width" checked={!!value.contentWidth}
            onChange={(contentWidth) => onChange({ contentWidth })} />
        )}
        {has("outerGutter") && !value.contentWidth && (
          <SwitchField label="Outer gutter" checked={!!value.outerGutter}
            onChange={(outerGutter) => onChange({ outerGutter })} />
        )}
      </Disclosure>
    ),
    position: !email && has("position") && (
      <Disclosure title="Position" summary={value.position || "Relative"}>
        <SelectField
          label="Position"
          value={value.position || "relative"}
          options={["static", "relative", "absolute", "sticky"]}
          onChange={(position) => onChange({ position: position as BlockStyle["position"] })}
        />
        {has("positionOffsets") &&
          (["top", "right", "bottom", "left"] as const).map((side) => (
            <TextField
              key={side}
              label={side.charAt(0).toUpperCase() + side.slice(1)}
              value={value[side] || ""}
              placeholder="auto, 20px, 10%"
              onChange={(next) => onChange({ [side]: next })}
            />
          ))}
        {has("zIndex") && (
          <Numeric
            label="Z index"
            value={value.zIndex || 0}
            min={-1}
            max={100}
            onChange={(zIndex) => onChange({ zIndex })}
          />
        )}
      </Disclosure>
    ),
    motion: !email && has("motion") && (
      <Disclosure
        title="Motion"
        summary={!value.animation || value.animation === "none" ? "None" : value.animation}
        add={!value.animation || value.animation === "none"}
      >
        <SelectField
          label="Entrance"
          value={value.animation || "none"}
          options={["none", "fade-left", "fade-right"]}
          onChange={(animation) => onChange({ animation: animation as BlockStyle["animation"] })}
        />
        {has("motionTiming") && (
          <>
            <Numeric
              label="Duration"
              value={value.animationDuration || 700}
              min={100}
              max={3000}
              unit="ms"
              onChange={(animationDuration) => onChange({ animationDuration })}
            />
            <Numeric
              label="Delay"
              value={value.animationDelay || 0}
              max={3000}
              unit="ms"
              onChange={(animationDelay) => onChange({ animationDelay })}
            />
          </>
        )}
        <p className={styles.fieldHint}>
          Motion runs in website preview. Reduced-motion preferences are respected.
        </p>
      </Disclosure>
    ),
    surface: !email && has("surface") && (
      <Disclosure title="Surface" summary={value.blur ? "Blur" : undefined}>
        <Numeric
          label="Backdrop blur"
          value={value.blur || 0}
          max={40}
          unit="px"
          onChange={(blur) => onChange({ blur })}
        />
        {(["TopLeft", "TopRight", "BottomLeft", "BottomRight"] as const).map((corner) => {
          const key = `radius${corner}` as
            "radiusTopLeft" | "radiusTopRight" | "radiusBottomLeft" | "radiusBottomRight";
          return (
            <Numeric
              key={corner}
              label={cornerLabels[corner]}
              value={value[key] ?? value.radius}
              max={120}
              unit="px"
              onChange={(next) => onChange({ [key]: next })}
            />
          );
        })}
      </Disclosure>
    ),
    logo: has("footerLogoWidth") && (
      <Disclosure title="Publication logo" initialOpen>
        <SwitchField label="Show logo" checked={!value.footerLogoHidden}
          onChange={(shown) => onChange({ footerLogoHidden: !shown })} />
        {!value.footerLogoHidden && (
          <Numeric
            label="Logo width"
            value={emailFooterLogoWidth(value.footerLogoWidth)}
            min={FOOTER_LOGO_SIZE.min}
            max={FOOTER_LOGO_SIZE.max}
            unit="px"
            onChange={(footerLogoWidth) => onChange({ footerLogoWidth })}
          />
        )}
        <p className={styles.fieldHint}>
          Change the logo in Settings → Branding and the mailing address in Settings → General.
        </p>
      </Disclosure>
    ),
    divider: divider && (
      <DividerLineControls value={value} onChange={onChange} website={!email} />
    ),
    dividerLabel: divider && content && onContentChange && (
      <DividerLabelControls value={content.label ?? ""} onChange={(label) => onContentChange({ label })} />
    ),
    attributes: responsive.enabled && content && onContentChange && (
      <Disclosure title="Attributes" summary={content.anchor ? "#" + content.anchor : "None"}>
        {form && <TextField label="Layer name" value={content.name} onChange={(name) => onContentChange({ name })} />}
        <TextField
          label="CSS ID"
          value={content.anchor ?? ""}
          placeholder="e.g. newsletter-signup"
          onChange={(anchor) =>
            onContentChange({
              anchor: anchor
                .replace(/\s+/g, "-")
                .replace(/[^a-zA-Z0-9_:-]/g, "")
                .slice(0, 100),
            })
          }
        />
        <p className={styles.fieldHint}>
          Link to this element with #{content.anchor || "your-id"}.
        </p>
        <TextField
          label="CSS classes"
          value={value.cssClass ?? ""}
          placeholder="e.g. featured-section"
          onChange={(cssClass) => responsive.write?.({ cssClass })}
        />
        <p className={styles.fieldHint}>Optional class names separated by spaces.</p>
      </Disclosure>
    ),
    extra: extra,
  };
  type Group = keyof typeof groups;
  const preferred: Group[] = form ? ["extra", "effects", "size", "layout", "padding", "background"] : layout
    ? [
        "layout",
        "padding",
        "background",
        "visibility",
        "size",
        "effects",
        "overlay",
        "border",
        "extra",
      ]
    : image
      ? ["picture", "extra", "imageFit", "size", "link", "border", "effects", "layout"]
      : has("button")
        ? [
            "button",
            "buttonStyle",
            "extra",
            "typography",
            "effects",
            "size",
            "layout",
            "padding",
            "border",
          ]
        : has("typography")
          ? ["typography", "link", "size", "layout", "effects", "extra"]
          : ["extra", "logo", "divider", "layout", "padding", "background", "size"];
  const first: Group[] = divider
    ? ["divider", "padding", "dividerLabel", "typography", "background", "content", "extra"] : ["content", ...preferred];
  const ordered = [...new Set<Group>([...first, ...(Object.keys(groups) as Group[])])];
  return (
    <aside className={styles.inspector} aria-label="Widget settings">
      <InspectorHeader
        icon={block.kind}
        title={block.name}
        subtitle={contextLabel ?? (email ? "Email" : blockType.replace(/([a-z])([A-Z])/g, "$1 $2"))}
        actions={actions}
      />
      {responsive.enabled && <DeviceSettingsBar />}
      <div className={styles.inspectorScroll}>
        {ordered.map((key) => (
          <Fragment key={key}>{groups[key]}</Fragment>
        ))}
      </div>
      <div className={styles.inspectorFoot}>
        <span className={styles.previewDot} />
        {saveLabel}
        <span title="Draft changes are saved in this browser">ⓘ</span>
      </div>
    </aside>
  );
}
