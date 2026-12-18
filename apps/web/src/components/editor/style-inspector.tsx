import {
  ResponsiveInspectorContext,
  DeviceSettingsBar,
  ResponsiveGroupControl,
  useResponsiveInspector,
  type InspectorTab,
} from "./responsive-inspector";
import {
  resolveResponsiveStyle,
  changeResponsiveStyle,
  type WebsiteDevice,
  type ResponsiveGroup,
} from "@/puck/shared/responsive-style";
import { WebsiteImageInput } from "./website-image-input";
import { useState, type ReactNode } from "react";
import { EditorIcon } from "./editor-icon";
import { PaddingControl } from "./padding-control";
import { SpacingControl } from "./spacing-control";
import { BorderWidthControl } from "./border-width-control";
import type { BlockStyle, MockLayer } from "./mock-data";
import { EMAIL_FONTS } from "@/puck/newsletter/render";
import { emailFooterInset, emailFooterLogoWidth, FOOTER_LOGO_SIZE, MAX_FOOTER_INSET } from "@/puck/newsletter/footer";
import { getBackgroundType } from "@/puck/website/background";
import { inspectorControls } from "@/puck/shared/inspector-controls";
import styles from "./editor-shell.module.css";
import { BackgroundImageControls, ResponsiveLayoutControls } from "./responsive-controls";

export function Disclosure({
  title,
  initialOpen = false,
  children,
}: {
  title: string;
  initialOpen?: boolean;
  children: ReactNode;
}) {
  const responsive = useResponsiveInspector();
  const purpose = ["Content", "Button"].includes(title)
    ? "content"
    : ["Attributes", "Position", "Motion", "Visibility"].includes(title)
      ? "advanced"
      : "style";
  const [open, setOpen] = useState(initialOpen);
  const id = `settings-${title.toLowerCase().replaceAll(" ", "-")}`;
  if (responsive.enabled && responsive.tab !== purpose) return null;
  const group = title === "Styles" ? "Background" : title;
  const isResponsive = [
    "Size",
    "Layout",
    "Website layout",
    "Position",
    "Surface",
    "Typography",
    "Image",
    "Effects",
    "Overlays",
    "Background",
  ].includes(group);
  return (
    <section className={styles.inspectorSection}>
      <button
        type="button"
        className={styles.disclosureButton}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <span>{title}</span>
        <EditorIcon name={open ? "minus" : "plus"} size={13} />
      </button>
      {open && (
        <div id={id} className={styles.disclosureBody}>
          {isResponsive && <ResponsiveGroupControl group={group as ResponsiveGroup} />}
          {children}
        </div>
      )}
    </section>
  );
}

type NumberInputProps = {
  id?: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
};

function NumberInput({ id, label, value, min, max, step = 1, onChange }: NumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      id={id}
      type="number"
      aria-label={label}
      value={draft ?? value}
      min={min}
      max={max}
      step={step}
      onChange={(event) => {
        const { value: text, valueAsNumber } = event.currentTarget;
        setDraft(text);
        if (Number.isFinite(valueAsNumber) && valueAsNumber >= min && valueAsNumber <= max && valueAsNumber !== value)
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
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <label className={styles.fieldRow}>
      <span>{label}</span>
      <span className={styles.numberField}>
        <NumberInput label={label} value={value} min={min} max={max} step={step} onChange={onChange} />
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
  options: string[];
  onChange: (value: string) => void;
}) {
  return (
    <label className={styles.fieldRow}>
      <span>{label}</span>
      <span className={styles.selectField}>
        <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
          {options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
        <EditorIcon name="chevron" size={12} />
      </span>
    </label>
  );
}

export function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const valid = /^#[0-9a-f]{6}$/i.test(value);
  return (
    <label className={styles.fieldRow}>
      <span>{label}</span>
      <span className={styles.colorField}>
        <input
          type="color"
          aria-label={`${label} picker`}
          value={valid ? value : "#000000"}
          onChange={(event) => onChange(event.target.value.toUpperCase())}
        />
        <input
          className={styles.hexInput}
          aria-label={label}
          value={value}
          maxLength={7}
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
      </span>
    </label>
  );
}

export function TextField({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className={styles.stackedField}>
      <span>{label}</span>
      <input
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

type InspectorProps = {
  responsiveDevice?: { device: WebsiteDevice; setDevice: (device: WebsiteDevice) => void };
  activeTab?: InspectorTab;
  onTabChange?: (tab: InspectorTab) => void;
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
    src?: string;
    level?: string;
    unsubscribeLabel?: string;
    unsubscribeUrl?: string;
  };
  onContentChange?: (patch: Record<string, string>) => void;
  live?: boolean;
  saveLabel?: string;
  email?: boolean;
  columnTarget?: {
    value: "left" | "right";
    onChange: (value: "left" | "right") => void;
  };
};

export function StyleInspector(props: InspectorProps) {
  const [localTab, setLocalTab] = useState<InspectorTab>("content");
  const tab = props.activeTab ?? localTab;
  const device = props.responsiveDevice?.device ?? "desktop";
  const enabled = !props.email && !!props.responsiveDevice;
  return (
    <ResponsiveInspectorContext.Provider
      value={{
        enabled,
        device,
        setDevice: props.responsiveDevice?.setDevice ?? (() => {}),
        tab,
        raw: props.value,
        write: props.onChange,
      }}
    >
      <InspectorPanel
        {...props}
        activeTab={tab}
        onTabChange={props.onTabChange ?? setLocalTab}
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
  live = false,
  saveLabel = "Not saved",
  email = false,
  columnTarget,
  extra,
  activeTab,
  onTabChange,
}: InspectorProps) {
  const responsive = useResponsiveInspector();
  const controls = inspectorControls(blockType, value);
  const has = (control: Parameters<typeof controls.has>[0]) => controls.has(control);
  const layout = has("direction") || has("columns") || has("emailColumns") || has("footerInset");
  const heading = blockType === "Heading" || blockType === "EmailHeader";
  const emailFooter = email && blockType === "EmailFooter";
  const gradient = (!email || emailFooter) && getBackgroundType(value) === "gradient";
  return (
    <aside className={styles.inspector} aria-label="Styling inspector">
      <div className={styles.selectionHeading}>
        <span>
          <EditorIcon name={block.kind} size={15} />
          <strong>{block.name}</strong>
        </span>
        <span className={styles.blockType}>
          {email ? "Email" : blockType.replace(/([a-z])([A-Z])/g, "$1 $2")}
        </span>
      </div>
      {actions}
      {responsive.enabled && (
        <div className={styles.inspectorTabs} role="tablist" aria-label="Element settings">
          {(["content", "style", "advanced"] as const).map((tab) => (
            <button
              type="button"
              key={tab}
              role="tab"
              aria-selected={activeTab === tab}
              id={`inspector-tab-${tab}`}
              aria-controls="inspector-tab-panel"
              tabIndex={activeTab === tab ? 0 : -1}
              onKeyDown={(event) => {
                const order: InspectorTab[] = ["content", "style", "advanced"];
                const index = order.indexOf(tab);
                const next =
                  event.key === "ArrowRight"
                    ? order[(index + 1) % 3]
                    : event.key === "ArrowLeft"
                      ? order[(index + 2) % 3]
                      : event.key === "Home"
                        ? order[0]
                        : event.key === "End"
                          ? order[2]
                          : undefined;
                if (!next) return;
                event.preventDefault();
                onTabChange?.(next);
                event.currentTarget.parentElement
                  ?.querySelector<HTMLButtonElement>(`#inspector-tab-${next}`)
                  ?.focus();
              }}
              onClick={() => onTabChange?.(tab)}
            >
              {tab.charAt(0).toUpperCase() + tab.slice(1)}
            </button>
          ))}
        </div>
      )}
      {responsive.enabled && activeTab !== "content" && <DeviceSettingsBar />}
      {(!responsive.enabled || activeTab === "style") &&
        (has("horizontalAlign") || has("verticalAlign")) && (
          <div className={styles.alignmentToolbar} aria-label="Block alignment">
            {has("horizontalAlign") && (
              <div>
                {(["left", "center", "right"] as const).map((align) => (
                  <button
                    type="button"
                    key={align}
                    aria-label={`Align ${align}`}
                    aria-pressed={value.align === align}
                    onClick={() => onChange({ align })}
                  >
                    <EditorIcon name={`align-${align}`} size={15} />
                  </button>
                ))}
              </div>
            )}
            {has("horizontalAlign") && has("verticalAlign") && <span />}
            {has("verticalAlign") && (
              <div>
                {(["top", "middle", "bottom"] as const).map((verticalAlign) => (
                  <button
                    type="button"
                    key={verticalAlign}
                    aria-label={`Align ${verticalAlign}`}
                    aria-pressed={value.verticalAlign === verticalAlign}
                    onClick={() => onChange({ verticalAlign })}
                  >
                    <EditorIcon name={`align-${verticalAlign}`} size={15} />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      <div
        className={styles.inspectorScroll}
        id={responsive.enabled ? "inspector-tab-panel" : undefined}
        role={responsive.enabled ? "tabpanel" : undefined}
        aria-labelledby={responsive.enabled ? `inspector-tab-${activeTab}` : undefined}
      >
        {content && onContentChange && (
          <Disclosure title="Content" initialOpen>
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
            {has("headingLevel") && content.level && (
              <SelectField
                label="Heading level"
                value={content.level}
                options={["h1", "h2", "h3"]}
                onChange={(level) => onContentChange({ level })}
              />
            )}
            {has("imageSource") && content.src !== undefined && (
              <>
                {!email && (
                  <WebsiteImageInput
                    src={content.src}
                    onChange={(src) => onContentChange({ src })}
                  />
                )}
                <TextField
                  label="Image URL"
                  value={content.src}
                  onChange={(src) => onContentChange({ src })}
                />
                <p className={styles.fieldHint}>
                  {email
                    ? "Use an absolute HTTP(S) image URL. Images keep their aspect ratio."
                    : "Use an image URL or a file path from this site."}
                </p>
              </>
            )}
            {!email && has("imageAlt") && (
              <TextField
                label="Alt text"
                value={value.alt}
                placeholder="Describe this image"
                onChange={(alt) => onChange({ alt })}
              />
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
        )}
        {responsive.enabled && content && onContentChange && (
          <Disclosure title="Attributes" initialOpen>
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
        )}
        {(!responsive.enabled || activeTab !== "advanced") && extra}
        {(has("width") || has("height") || has("maxWidth") || has("minHeight")) && (
          <Disclosure title="Size" initialOpen>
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
                    {(blockType === "EmailImage" && value.widthMode !== "Hug"
                      ? ["Fixed", "Fill"]
                      : ["Fixed", "Fill", "Hug"]
                    ).map((label) => (
                      <option key={label}>{label}</option>
                    ))}
                  </select>
                  <EditorIcon name="chevron" size={11} />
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
                  <EditorIcon name="chevron" size={11} />
                </div>
              </div>
            )}
            {has("maxWidth") && (
              <Numeric
                label="Max width"
                value={value.maxWidth || 0}
                unit="Px"
                onChange={(maxWidth) => onChange({ maxWidth })}
              />
            )}
            {has("minHeight") && (
              <Numeric
                label="Minimum height"
                value={value.minHeight || 0}
                unit="Px"
                onChange={(minHeight) => onChange({ minHeight })}
              />
            )}
            {has("clip") && (
              <SelectField
                label="Clip overflow"
                value={value.clip ? "Enabled" : "Disabled"}
                options={["Enabled", "Disabled"]}
                onChange={(next) => onChange({ clip: next === "Enabled" })}
              />
            )}
          </Disclosure>
        )}
        <Disclosure title="Layout" initialOpen={layout}>
          {has("direction") && (
            <SelectField
              label="Direction"
              value={value.direction}
              options={["Vertical", "Horizontal", "Grid"]}
              onChange={(direction) => onChange({ direction })}
            />
          )}
          {has("responsiveLayout") && (
            <ResponsiveLayoutControls value={value} onChange={onChange} />
          )}
          {has("gap") && (
            <Numeric
              label="Gap"
              value={value.gap}
              unit="Px"
              max={email ? 60 : 120}
              onChange={(gap) => onChange({ gap })}
            />
          )}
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
          {has("footerInset") && (
            <Numeric
              label="Side spacing"
              value={emailFooterInset(value.footerInset)}
              unit="px"
              max={MAX_FOOTER_INSET}
              onChange={(footerInset) => onChange({ footerInset })}
            />
          )}
          {has("padding") && <PaddingControl value={value} onChange={onChange} email={email} />}
          {has("margin") && <SpacingControl kind="margin" value={value} onChange={onChange} />}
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
        {!email && (
          <>
            {(has("sharedWidth") || has("outerGutter")) && (
              <Disclosure title="Website layout">
                {has("sharedWidth") && (
                  <SelectField
                    label="Shared content width"
                    value={value.contentWidth ? "Enabled" : "Disabled"}
                    options={["Enabled", "Disabled"]}
                    onChange={(next) => onChange({ contentWidth: next === "Enabled" })}
                  />
                )}
                {has("outerGutter") && !value.contentWidth && (
                  <SelectField
                    label="Outer gutter"
                    value={value.outerGutter ? "Enabled" : "Disabled"}
                    options={["Enabled", "Disabled"]}
                    onChange={(next) => onChange({ outerGutter: next === "Enabled" })}
                  />
                )}
              </Disclosure>
            )}
            {has("position") && (
              <Disclosure title="Position">
                <SelectField
                  label="Position"
                  value={value.position || "relative"}
                  options={["static", "relative", "absolute", "sticky"]}
                  onChange={(position) =>
                    onChange({ position: position as BlockStyle["position"] })
                  }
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
            )}
            {has("motion") && (
              <Disclosure title="Motion">
                <SelectField
                  label="Entrance"
                  value={value.animation || "none"}
                  options={["none", "fade-left", "fade-right"]}
                  onChange={(animation) =>
                    onChange({ animation: animation as BlockStyle["animation"] })
                  }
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
            )}
            {has("visibility") && (
              <Disclosure title="Visibility">
                {(["desktop", "tablet", "mobile"] as const).map((device) => {
                  const key =
                    device === "desktop"
                      ? "hideDesktop"
                      : device === "tablet"
                        ? "hideTablet"
                        : "hideMobile";
                  return (
                    <SelectField
                      key={device}
                      label={`Hide on ${device}`}
                      value={responsive.raw?.[key] ? "Enabled" : "Disabled"}
                      options={["Enabled", "Disabled"]}
                      onChange={(next) => responsive.write?.({ [key]: next === "Enabled" })}
                    />
                  );
                })}
                <p className={styles.fieldHint}>
                  Hidden blocks stay in Layers so you can select and show them again.
                </p>
              </Disclosure>
            )}
            {has("surface") && (
              <Disclosure title="Surface">
                <Numeric
                  label="Backdrop blur"
                  value={value.blur || 0}
                  max={40}
                  unit="Px"
                  onChange={(blur) => onChange({ blur })}
                />
                {(["TopLeft", "TopRight", "BottomLeft", "BottomRight"] as const).map((corner) => {
                  const key = `radius${corner}` as
                    "radiusTopLeft" | "radiusTopRight" | "radiusBottomLeft" | "radiusBottomRight";
                  return (
                    <Numeric
                      key={corner}
                      label={`Radius ${corner}`}
                      value={value[key] ?? value.radius}
                      max={120}
                      unit="Px"
                      onChange={(next) => onChange({ [key]: next })}
                    />
                  );
                })}
              </Disclosure>
            )}
          </>
        )}
        {has("typography") && (
          <Disclosure title="Typography" initialOpen>
            {has("fluidText") && (
              <>
                <SelectField
                  label="Fluid text"
                  value={value.fluidText ? "Enabled" : "Disabled"}
                  options={["Enabled", "Disabled"]}
                  onChange={(next) => onChange({ fluidText: next === "Enabled" })}
                />
                {value.fluidText && (
                  <Numeric
                    label="Minimum font size"
                    value={value.minFontSize || 24}
                    min={8}
                    max={160}
                    unit="Px"
                    onChange={(minFontSize) => onChange({ minFontSize })}
                  />
                )}
              </>
            )}
            <SelectField
              label="Font"
              value={value.font}
              options={
                email
                  ? EMAIL_FONTS
                  : live
                    ? ["Geist", "Arial", "Georgia", "Anton"]
                    : ["Inter", "Geist", "Arial", "Georgia"]
              }
              onChange={(font) => onChange({ font })}
            />
            <SelectField
              label="Weight"
              value={value.weight}
              options={["Regular", "Medium", "Semibold", "Bold"]}
              onChange={(weight) => onChange({ weight })}
            />
            <ColorField
              label="Color"
              value={value.color}
              onChange={(color) => onChange({ color })}
            />
            {!email && ["Heading", "Text", "RichText", "ArticleTitle", "ArticleExcerpt"].includes(blockType) && (
              <>
                <SelectField
                  label="Text gradient"
                  value={value.textGradient ? "Enabled" : "Disabled"}
                  options={["Disabled", "Enabled"]}
                  onChange={(next) => onChange({ textGradient: next === "Enabled" })}
                />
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
                  <option>Px</option>
                  {!email && <option>Rem</option>}
                </select>
                <EditorIcon name="chevron" size={11} />
              </div>
            </div>
            <Numeric
              label="Letter"
              value={value.letterSpacing}
              min={email ? -2 : -10}
              max={email ? 8 : 30}
              step={0.1}
              unit="Px"
              onChange={(letterSpacing) => onChange({ letterSpacing })}
            />
            <Numeric
              label="Line height"
              value={value.lineHeight}
              min={email ? 0.8 : 0.5}
              max={email ? 3 : 4}
              step={0.1}
              unit="×"
              onChange={(lineHeight) => onChange({ lineHeight })}
            />
          </Disclosure>
        )}
        {has("footerLogoWidth") && (
          <Disclosure title="Publication logo" initialOpen>
            <SelectField label="Publication logo" value={value.footerLogoHidden ? "Hidden" : "Shown"}
              options={["Shown", "Hidden"]} onChange={(next) => onChange({ footerLogoHidden: next === "Hidden" })} />
            {!value.footerLogoHidden && <Numeric
              label="Logo width"
              value={emailFooterLogoWidth(value.footerLogoWidth)}
              min={FOOTER_LOGO_SIZE.min}
              max={FOOTER_LOGO_SIZE.max}
              unit="px"
              onChange={(footerLogoWidth) => onChange({ footerLogoWidth })}
            />}
            <p className={styles.fieldHint}>Change the logo in Settings → Branding and the mailing address in Settings → General.</p>
          </Disclosure>
        )}
        {(has("imageAlt") || has("imageFit")) && (
          <Disclosure title="Image" initialOpen>
            {has("imageFit") && (
              <SelectField
                label="Fit"
                value={value.fit}
                options={
                  blockType === "ArticleCover"
                    ? ["Cover", "Contain"]
                    : ["Cover", "Contain", "Original"]
                }
                onChange={(fit) => onChange({ fit })}
              />
            )}
            {email && (
              <TextField
                label="Alt text"
                value={value.alt}
                placeholder="Describe the image"
                onChange={(alt) => onChange({ alt })}
              />
            )}
          </Disclosure>
        )}
        {has("button") && (
          <Disclosure title="Button" initialOpen>
            <TextField
              label="Button label"
              value={value.label}
              onChange={(label) => onChange({ label })}
            />
            <TextField
              label="Link"
              value={value.url}
              placeholder="https://"
              onChange={(url) => onChange({ url })}
            />
          </Disclosure>
        )}
        {blockType === "EmailDivider" && (
          <Disclosure title="Divider" initialOpen>
            <ColorField
              label="Divider color"
              value={value.borderColor}
              onChange={(borderColor) => onChange({ borderColor })}
            />
            <Numeric
              label="Thickness"
              value={value.borderWidth}
              min={1}
              max={12}
              unit="Px"
              onChange={(borderWidth) => onChange({ borderWidth })}
            />
          </Disclosure>
        )}
        {has("effects") && (
          <Disclosure title="Effects">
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
        )}
        {has("overlay") && (
          <Disclosure title="Overlays">
            <ColorField
              label="Overlay color"
              value={value.overlay}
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
        )}
        {has("background") && (
          <Disclosure
            title="Styles"
            initialOpen={block.kind === "section" || block.kind === "footer"}
          >
            {email && !emailFooter ? (
              <ColorField
                label="Background"
                value={value.background}
                onChange={(background) => onChange({ background })}
              />
            ) : (
              <fieldset className={styles.backgroundSettings}>
                <legend>Background</legend>
                <SelectField
                  label="Background type"
                  value={
                    getBackgroundType(value) === "image" ? "Image" : gradient ? "Gradient" : "Solid"
                  }
                  options={
                    has("backgroundImage") ? ["Solid", "Gradient", "Image"] : ["Solid", "Gradient"]
                  }
                  onChange={(next) =>
                    onChange({
                      backgroundType:
                        next === "Image" ? "image" : next === "Gradient" ? "gradient" : "solid",
                      ...(next === "Gradient" && !value.gradientTo
                        ? { gradientTo: "#FFFFFF" }
                        : {}),
                    })
                  }
                />
                <ColorField
                  label={
                    getBackgroundType(value) === "image"
                      ? "Fallback colour"
                      : gradient
                        ? "Start colour"
                        : "Background colour"
                  }
                  value={value.background}
                  onChange={(background) => onChange({ background })}
                />
                {has("backgroundImage") && getBackgroundType(value) === "image" && (
                  <BackgroundImageControls value={value} onChange={onChange} />
                )}
                {gradient && (
                  <>
                    <ColorField
                      label="End colour"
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
            {has("border") && (
              <>
                <ColorField
                  label="Border"
                  value={value.borderColor}
                  onChange={(borderColor) => onChange({ borderColor })}
                />
                <BorderWidthControl value={value} onChange={onChange} />
                {has("radius") && (
                  <Numeric
                    label="Radius"
                    value={value.radius}
                    unit="Px"
                    max={email ? 40 : 120}
                    onChange={(radius) => onChange({ radius })}
                  />
                )}
              </>
            )}
          </Disclosure>
        )}
      </div>
      <div className={styles.inspectorFoot}>
        <span className={styles.previewDot} />
        {saveLabel}
        <span title="Draft changes are saved in this browser">ⓘ</span>
      </div>
    </aside>
  );
}
