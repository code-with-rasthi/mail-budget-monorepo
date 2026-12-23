"use client";

import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createUsePuck, registerOverlayPortal, useGetPuck } from "@puckeditor/core";
import { createPortal } from "react-dom";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { contentUrl, normalizedBodyStyle } from "../../content/render";
import { BODY_FONTS, bodyHeadingLevel, type BodyStyle } from "../../content/model";
import { emailFontRole, followsEmailFont, EMAIL_FONTS } from "../../puck/newsletter/email-appearance";
import { useEmailAppearance } from "../../puck/newsletter/email-appearance-context";
import { normalizedEmailStyle } from "../../puck/newsletter/render";
import { SITE_FONTS, siteFontRole, usesSiteFont } from "../../puck/website/site-appearance";
import { websiteStyle, type WebsiteBlockType } from "../../puck/website/model";
import { changeResponsiveStyle, resolveResponsiveStyle, type WebsiteDevice } from "../../puck/shared/responsive-style";
import { resolvePaletteColor } from "../../puck/shared/palette";
import { useSiteAppearanceInspector } from "./site-appearance-context";
import { ColorPicker } from "./color-picker";
import type { BlockStyle } from "./mock-data";
import { EditorIcon } from "./editor-icon";
import { formatSelection, formattingRange, inheritedEmphasis, selectedMarks, toggleInheritedEmphasis, typographySelection, type InlineStyle, type linkRange } from "./inline-format";
import styles from "./formatting-toolbar.module.css";
import { InlineInspectorBridge } from "./inline-inspector";
import { useFloatingPosition, ToolbarMenu, runBlockAction } from "./floating-toolbar";

const useFormattingPuck = createUsePuck();
const fontDefault = "__inherit__";
const labels = { bold: "Bold", italic: "Italic", underline: "Underline", strike: "Strikethrough" };

function useToolbarDevice(view: EditorView) {
  const getDevice = useCallback((): WebsiteDevice => {
    const value = view.dom.closest<HTMLElement>("[data-website-device]")?.dataset.websiteDevice;
    return value === "tablet" || value === "mobile" ? value : "desktop";
  }, [view]);
  const subscribe = useCallback((notify: () => void) => {
    const element = view.dom.closest("[data-website-device]");
    if (!element) return () => {};
    const observer = new MutationObserver(notify);
    observer.observe(element, { attributes: true, attributeFilter: ["data-website-device"] });
    return () => observer.disconnect();
  }, [view]);
  return useSyncExternalStore<WebsiteDevice>(subscribe, getDevice, () => "desktop");
}

export function FormattingToolbar({ id, view, onLink }: { id: string; view: EditorView; onLink: () => void }) {
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  useFloatingPosition(view.dom, bar);
  useLayoutEffect(() => {
    if (!bar) return;
    return registerOverlayPortal(bar, { disableDrag: true });
  }, [bar]);
  const getPuck = useGetPuck();
  const item = useFormattingPuck((state) => state.selectedItem);
  const emailAppearance = useEmailAppearance();
  const siteAppearance = useSiteAppearanceInspector();
  const device = useToolbarDevice(view);
  if (!item || item.props.id !== id) return null;

  const body = item.type.startsWith("Body");
  const email = item.type.startsWith("Email");
  const website = !email && !body;
  const palette = emailAppearance ?? siteAppearance ?? undefined;
  const raw = item.props.style ?? {};
  const heading = item.type === "BodyHeading";
  const bodyStyle = body ? normalizedBodyStyle(raw as Partial<BodyStyle>, heading ? bodyHeadingLevel(item.props.level) : undefined) : null;
  const blockStyle = website ? resolveResponsiveStyle(websiteStyle(item.type as WebsiteBlockType, raw), device)
    : email ? normalizedEmailStyle(raw) : undefined;
  const blockFont = bodyStyle?.font ?? blockStyle?.font ?? "Arial";
  const globalFont = email || body ? emailAppearance?.[emailFontRole(item.type)] : siteAppearance?.[siteFontRole(item.type)];
  const inherits = body ? !bodyStyle?.font : email ? followsEmailFont(blockStyle!) : usesSiteFont(blockStyle!);
  const inheritedLabel = globalFont ?? blockFont;
  const visibleBlockFont = inherits ? inheritedLabel : blockFont;
  const allowedFonts = body ? BODY_FONTS : email ? EMAIL_FONTS : SITE_FONTS;
  const hasGlobalFont = body ? !!emailAppearance : email ? !!emailAppearance : !!siteAppearance;
  const fontOptions = [...new Set<string>([...allowedFonts, blockFont])];
  const blockSize = bodyStyle?.fontSize ?? blockStyle?.fontSize ?? 16;
  const blockUnit = website && blockStyle?.fontUnit === "Rem" ? "rem" : "px";
  const blockColor = bodyStyle?.color ?? blockStyle?.color ?? "#000000";
  const align = bodyStyle?.align ?? blockStyle?.align ?? "left";
  const selection = view.state.selection;
  const hasRange = !selection.empty;
  const active = selectedMarks(view.state, formattingRange(view.state));
  const markValue = (kind: string) => hasRange ? view.state.schema.marks[`text-${kind}`].isInSet(active)?.attrs.value as string | undefined : undefined;
  const selectedFont = markValue("font");
  const selectedSize = markValue("size");
  const selectedColor = markValue("color");
  const displayFont = selectedFont ?? visibleBlockFont;
  const fontValue = hasRange ? selectedFont ?? fontDefault : inherits && hasGlobalFont ? fontDefault : blockFont;
  const sizeUnit = hasRange ? "px" : blockUnit;
  const size = hasRange ? parseFloat(selectedSize ?? getComputedStyle(view.dom).fontSize) || blockSize : blockSize;
  const min = body ? 10 : email ? 8 : 1;
  const max = body ? 48 : email ? 72 : 160;
  const step = sizeUnit === "rem" ? 0.1 : 1;
  const paint = selectedColor ?? blockColor;
  const shownPaint = resolvePaletteColor(paint, palette);
  const permissions = getPuck().getPermissions({ item });
  const disabled = !permissions.edit;

  function writeStyle(patch: Record<string, unknown>) {
    const api = getPuck();
    const current = api.getItemById(id);
    const selector = api.getSelectorForId(id);
    if (!current || !selector || !api.getPermissions({ item: current }).edit) return;
    const style = current.props.style ?? {};
    const next = website ? { ...style, ...changeResponsiveStyle(style as BlockStyle, device, patch as Partial<BlockStyle>) }
      : { ...style, ...patch };
    api.dispatch({ type: "replace", destinationZone: selector.zone, destinationIndex: selector.index,
      data: { ...current, props: { ...current.props, style: next } } });
  }

  function changeFont(font: string) {
    if (hasRange) {
      if (font === fontDefault) {
        const { from, to } = formattingRange(view.state);
        view.dispatch(view.state.tr.removeMark(from, to, view.state.schema.marks["text-font"]));
      } else view.dispatch(typographySelection(view.state, "font", font));
    } else if (body) {
      writeStyle({ font: font === fontDefault ? undefined : font });
    } else if (email) {
      writeStyle(font === fontDefault ? { font: "Arial", useEmailFont: true } : { font, useEmailFont: false });
    } else {
      writeStyle(font === fontDefault ? { useSiteFont: true } : { font, useSiteFont: false });
    }
  }

  function changeSize(value: number) {
    if (!Number.isFinite(value)) return;
    const bounded = Number(Math.min(max, Math.max(min, value)).toFixed(2));
    if (hasRange) view.dispatch(typographySelection(view.state, "size", `${bounded}px`));
    else writeStyle({ fontSize: bounded });
  }

  function changeColor(color: string) {
    if (hasRange) view.dispatch(typographySelection(view.state, "color", color));
    else writeStyle({ color, ...(website && blockStyle?.textGradient ? { textGradient: false } : {}) });
  }

  const blockBold = heading ? bodyStyle?.fontWeight !== 400 : blockStyle?.weight === "Bold";
  const blockItalic = bodyStyle?.fontStyle === "italic";
  const stylePressed = (style: InlineStyle) =>
    !hasRange && style === "bold" && (heading || !body) ? blockBold
      : !hasRange && style === "italic" && body ? blockItalic
        : style === "bold" || style === "italic" ? inheritedEmphasis(view.state, style, style === "bold" ? blockBold : blockItalic)
        : !!view.state.schema.marks[style].isInSet(active);

  function toggleStyle(style: InlineStyle) {
    if (!hasRange && style === "bold" && (heading || !body))
      writeStyle(body ? { fontWeight: blockBold ? 400 : 700 } : { weight: blockBold ? "Regular" : "Bold" });
    else if (!hasRange && style === "italic" && body)
      writeStyle({ fontStyle: blockItalic ? "normal" : "italic" });
    else if (style === "bold" || style === "italic")
      view.dispatch(toggleInheritedEmphasis(view.state, style, style === "bold" ? blockBold : blockItalic));
    else view.dispatch(formatSelection(view.state, style));
  }

  function styleButton(style: InlineStyle, close?: () => void) {
    return <button key={style} type="button" className={close ? undefined : styles.tool}
      aria-label={labels[style]} title={labels[style]} aria-pressed={stylePressed(style)} disabled={disabled}
      onPointerDown={(event) => event.preventDefault()} onClick={() => { toggleStyle(style); close?.(); }}>
      <span className={styles[style]}>{labels[style][0]}</span>{close && labels[style]}
    </button>;
  }

  return createPortal(
    <div ref={setBar} className={styles.bar} role="toolbar" aria-label="Text formatting"
      data-budgetly-text-toolbar=""
      onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
      <InlineInspectorBridge id={id} controls={{ pressed: stylePressed, toggle: toggleStyle, openLink: onLink,
        href: view.state.schema.marks.link.isInSet(active)?.attrs.href ?? "", disabled }} />
      <label className={styles.fontControl} title={displayFont}>
        <span>{displayFont}</span><EditorIcon name="chevron" size={12} />
        <select aria-label="Font family" value={fontValue} disabled={disabled}
          onChange={(event) => changeFont(event.target.value)}>
          {(hasRange || hasGlobalFont) && <option value={fontDefault}>{hasRange ? "Block font" : `Inherited font (${inheritedLabel})`}</option>}
          {[...new Set([...fontOptions, ...(selectedFont ? [selectedFont] : [])])].map((font) => <option key={font}>{font}</option>)}
        </select>
      </label>
      <span className={styles.divider} />
      <div className={styles.sizeControl}>
        <button type="button" aria-label="Decrease font size" title="Decrease font size" disabled={disabled || size <= min}
          onPointerDown={(event) => event.preventDefault()} onClick={() => changeSize(size - step)}>
          <EditorIcon name="minus" size={14} />
        </button>
        <input key={`${size}-${sizeUnit}`} type="number" aria-label={`Font size (${sizeUnit})`} title={`Font size (${sizeUnit})`}
          min={min} max={max} step={step} defaultValue={Number(size.toFixed(2))} disabled={disabled}
          onBlur={(event) => { if (Number.isFinite(event.target.valueAsNumber) && event.target.valueAsNumber !== size) changeSize(event.target.valueAsNumber); }}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }} />
        <button type="button" aria-label="Increase font size" title="Increase font size" disabled={disabled || size >= max}
          onPointerDown={(event) => event.preventDefault()} onClick={() => changeSize(size + step)}>
          <EditorIcon name="plus" size={14} />
        </button>
      </div>
      <span className={styles.divider} />
      <ColorPicker label="Text color" value={paint} palette={palette} disabled={disabled}
        onChange={changeColor} triggerButton={{
          className: styles.colorTrigger, "aria-label": "Text color", title: "Text color",
          children: <span style={{ backgroundColor: String(shownPaint) }} />,
        }} />
      {styleButton("bold")}
      {styleButton("italic")}
      <ToolbarMenu label="Text alignment" disabled={disabled} icon={<EditorIcon name={align === "center" ? "align-center" : align === "right" ? "align-right" : "align-left"} size={17} />}>
        {(close) => (["left", "center", "right"] as const).map((value) => <button type="button" key={value} aria-pressed={align === value}
          onPointerDown={(event) => event.preventDefault()} onClick={() => { writeStyle({ align: value }); close(); }}>
          <EditorIcon name={`align-${value}`} size={16} />Align {value}
        </button>)}
      </ToolbarMenu>
      <button type="button" className={styles.tool} title="Link (Ctrl/⌘+K)" aria-label="Link"
        aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" aria-pressed={!!view.state.schema.marks.link.isInSet(active)}
        disabled={disabled} onPointerDown={(event) => event.preventDefault()} onClick={onLink}>
        <EditorIcon name="link" size={17} />
      </button>
      <span className={styles.divider} />
      <ToolbarMenu label="More text options" icon={<span className={styles.ellipsis}>···</span>}>
        {(close) => <>
          {styleButton("underline", close)}
          {styleButton("strike", close)}
          <button type="button" disabled={disabled} onPointerDown={(event) => event.preventDefault()}
            onClick={() => { view.dispatch(formatSelection(view.state, "clear")); close(); }}>Clear formatting</button>
          <span className={styles.menuDivider} />
          <button type="button" onClick={() => { close(); runBlockAction(getPuck(), id, "parent"); }}>Select parent</button>
          <button type="button" disabled={!permissions.duplicate} onClick={() => { close(); runBlockAction(getPuck(), id, "duplicate"); }}>Duplicate</button>
          <button type="button" disabled={!permissions.delete} className={styles.danger} onClick={() => { close(); runBlockAction(getPuck(), id, "delete"); }}>Delete</button>
        </>}
      </ToolbarMenu>
    </div>,
    document.body,
  );
}

export function LinkDialog({
  view,
  range,
  onClose,
}: {
  view: EditorView;
  range: ReturnType<typeof linkRange>;
  onClose: () => void;
}) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState(false);
  useLayoutEffect(() => {
    if (!dialog) return;
    // Keep the range visible while the URL input owns the browser selection.
    const { from, to } = range;
    if (from !== to) {
      const selection = Decoration.inline(from, to, { class: styles.linkSelection });
      view.setProps({ decorations: ({ doc }) => DecorationSet.create(doc, [selection]) });
    }
    dialog.showModal();
    input.current?.focus();
    input.current?.select();
    return () => {
      dialog.close();
      if (!view.isDestroyed) view.setProps({ decorations: undefined });
    };
  }, [dialog, range, view]);
  useFloatingPosition(view.dom, dialog);

  function close() {
    dialog?.close();
    onClose();
    if (!view.isDestroyed) view.focus();
  }

  function apply(remove: boolean) {
    const href = remove ? null : contentUrl(input.current?.value, { web: true });
    if (!remove && !href) return setError(true);
    const { from, to } = range;
    const { schema, tr } = view.state;
    const link = schema.marks.link;
    if (!href) tr.removeMark(from, to, link);
    else if (from === to) tr.insert(from, schema.text(href, [link.create({ href })]));
    else tr.addMark(from, to, link.create({ href }));
    view.dispatch(tr);
    close();
  }

  return createPortal(
    <dialog
      ref={setDialog}
      className={styles.dialog}
      aria-label="Edit text link"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          apply(false);
        }}
      >
        <label>
          Link URL
          <input
            ref={input}
            defaultValue={range.href}
            maxLength={2048}
            placeholder="https://example.com"
            aria-invalid={error}
            onChange={() => setError(false)}
          />
        </label>
        {error && <p role="alert">Enter a valid URL, such as https://example.com.</p>}
        <div>
          {view.state.doc.rangeHasMark(range.from, range.to, view.state.schema.marks.link) && (
            <button type="button" onClick={() => apply(true)}>
              Remove link
            </button>
          )}
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit">Apply</button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
