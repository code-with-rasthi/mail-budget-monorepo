"use client";

import { useCallback, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type PointerEvent } from "react";
import { customPaletteColor, paletteHex, resolvePaletteColor, type ColorPalette } from "@/puck/shared/palette";
import { useEmailAppearance } from "@/puck/newsletter/email-appearance-context";
import { useSiteAppearanceInspector } from "./site-appearance-context";
import { EditorIcon } from "./editor-icon";
import { contrastRatio, hexToHsv, hsvToHex, type Hsv } from "./color-picker-model";
import shell from "./editor-shell.module.css";
import styles from "./color-picker.module.css";

type PickerProps = {
  label: string;
  value?: string;
  onChange: (value: string) => void;
  palette?: ColorPalette;
  scope?: "site" | "email";
  editPalette?: boolean;
  disabled?: boolean;
  opacity?: number;
  onOpacityChange?: (opacity: number) => void;
  contrastColor?: string;
  allowTransparent?: boolean;
  inputId?: string;
  triggerButton?: Pick<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "className" | "title" | "style" | "children">;
  resetColor?: string;
  validateColor?: (color: string) => string | undefined;
};

function HexInput({ label, value, onChange, disabled, id, allowTransparent }: {
  label: string; value: string; onChange: (value: string) => void;
  disabled?: boolean; id?: string; allowTransparent?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  function parse(text: string, shorthand = false) {
    if (allowTransparent && text.trim().toLowerCase() === "transparent") return "transparent";
    const hex = text.trim().startsWith("#") ? text.trim() : "#" + text.trim();
    return shorthand || hex.length === 7 ? paletteHex(hex) : undefined;
  }
  return <input id={id} aria-label={label} value={draft ?? value} disabled={disabled}
    spellCheck={false} autoComplete="off" maxLength={allowTransparent ? 11 : 7}
    onChange={(event) => {
      const text = event.target.value;
      setDraft(text);
      const next = parse(text);
      if (next && next !== value) onChange(next);
    }}
    onBlur={() => {
      const next = draft === null ? undefined : parse(draft, true);
      if (next && next !== value) onChange(next);
      setDraft(null);
    }}
    onKeyDown={(event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        event.currentTarget.blur();
      }
    }} />;
}

export function ColorPicker({
  label, value = "", onChange, palette, scope, editPalette = false, disabled, opacity = 100,
  onOpacityChange, contrastColor, allowTransparent = false, inputId, triggerButton, resetColor, validateColor,
}: PickerProps) {
  const email = useEmailAppearance();
  const site = useSiteAppearanceInspector();
  const appearance = palette ?? email ?? site ?? undefined;
  const contextScope = scope ?? (email ? "email" : "site");
  const colors = appearance?.colors ?? [];
  const selected = editPalette ? undefined : colors.find((entry) => entry.source === paletteHex(value));
  const [paletteDraft, setPaletteDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const resolved = editPalette ? paletteDraft ?? value : resolvePaletteColor(value, appearance);
  const shown = paletteHex(resolved) ?? resolved;
  const hex = paletteHex(shown) ?? "#000000";
  const [tab, setTab] = useState<"palette" | "custom">("custom");
  const [hue, setHue] = useState(0);
  const [drag, setDrag] = useState<Hsv | null>(null);
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const hsv = hexToHsv(hex);
  const color = drag ?? { ...hsv, h: hsv.s && hsv.v ? hsv.h : hue };
  const canBeTransparent = allowTransparent || shown === "transparent";
  const comparison = contrastColor && paletteHex(resolvePaletteColor(contrastColor, appearance));
  const contrast = comparison && paletteHex(shown) && opacity === 100 ? contrastRatio(hex, comparison) : undefined;

  function changeCustom(next: string) {
    if (editPalette) {
      setPaletteDraft(next);
      setProblem("");
    } else onChange(next === "transparent" ? next : customPaletteColor(next));
  }
  function changeHsv(next: Hsv) {
    setHue(next.h);
    changeCustom(hsvToHex(next));
  }
  function pointerColor(event: PointerEvent<HTMLDivElement>): Hsv {
    const rect = event.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.max(0, Math.min(1, n));
    return { h: color.h, s: clamp((event.clientX - rect.left) / rect.width), v: 1 - clamp((event.clientY - rect.top) / rect.height) };
  }
  const position = useCallback(() => {
    if (!panel.current || !trigger.current) return;
    const anchor = trigger.current.getBoundingClientRect();
    const popup = panel.current.getBoundingClientRect();
    const margin = 8;
    const left = anchor.left - popup.width - margin >= margin ? anchor.left - popup.width - margin
      : Math.min(anchor.left, window.innerWidth - popup.width - margin);
    panel.current.style.left = `${Math.max(margin, left)}px`;
    panel.current.style.top = `${Math.max(margin, Math.min(anchor.top, window.innerHeight - popup.height - margin))}px`;
  }, []);
  useEffect(() => {
    if (!open || !panel.current) return;
    const observer = new ResizeObserver(position);
    observer.observe(panel.current);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open, position]);
  const paletteLabel = contextScope === "email" ? "Email colors" : "Site colors";
  function selectSwatch(source: string, color: string) {
    setHue(hexToHsv(color).h);
    if (editPalette) changeCustom(color);
    else onChange(source);
  }
  function applyPaletteColor() {
    const next = paletteHex(shown);
    const error = next ? validateColor?.(next) : "Enter a valid hex color.";
    if (!next || error) {
      setProblem(error ?? "Enter a valid hex color.");
      return;
    }
    onChange(next);
    panel.current?.hidePopover();
  }

  return (
    <div className={triggerButton ? styles.triggerOnly : styles.control}>
      <button type="button" ref={trigger} className={styles.trigger} aria-label={`${label} picker`}
        {...triggerButton}
        disabled={disabled} popoverTarget={id} aria-expanded={open} aria-haspopup="dialog" onClick={() => {
          if (panel.current?.matches(":popover-open")) return;
          setPaletteDraft(null);
          setProblem("");
          setTab("custom");
          setHue(hsv.h);
          setDrag(null);
        }}>
        {triggerButton ? triggerButton.children : <span style={{ background: shown !== "transparent" && shown ? shown : undefined, opacity: opacity / 100 }} />}
      </button>
      {!triggerButton && <HexInput id={inputId} label={label} value={shown} disabled={disabled} allowTransparent={canBeTransparent}
        onChange={changeCustom} />}
      <div id={id} ref={panel} popover="auto" className={styles.popup} role="dialog" aria-label={`${label} color picker`}
        onToggle={(event) => {
          const visible = event.currentTarget.matches(":popover-open");
          setOpen(visible);
          if (visible) position();
          else {
            setDrag(null);
            setPaletteDraft(null);
            setProblem("");
          }
        }}>
        <div className={styles.heading}>
          <strong>Color</strong>
          <button type="button" aria-label="Close color picker" className={styles.close} onClick={() => panel.current?.hidePopover()}>×</button>
        </div>
        <div className={styles.tabs} role="group" aria-label="Color source">
          <button type="button" aria-pressed={tab === "palette"} onClick={() => setTab("palette")}>{paletteLabel}</button>
          <button type="button" aria-pressed={tab === "custom"} onClick={() => setTab("custom")}>Any color</button>
        </div>
        {tab === "custom" && <>
          <div className={styles.plane} style={{ backgroundColor: hsvToHex({ h: color.h, s: 1, v: 1 }) }}
            tabIndex={0} role="group" aria-label="Adjust saturation and brightness with the arrow keys"
            onPointerDown={(event) => {
              if (event.button !== 0 || disabled) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setDrag(pointerColor(event));
            }}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) setDrag(pointerColor(event));
            }}
            onPointerUp={(event) => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
              changeHsv(pointerColor(event));
              setDrag(null);
            }}
            onPointerCancel={() => setDrag(null)}
            onKeyDown={(event) => {
              if (disabled || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
              event.preventDefault();
              const step = event.shiftKey ? 0.1 : 0.01;
              const clamp = (n: number) => Math.max(0, Math.min(1, n));
              changeHsv({ h: color.h, s: clamp(color.s + (event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0)),
                v: clamp(color.v + (event.key === "ArrowUp" ? step : event.key === "ArrowDown" ? -step : 0)) });
            }}>
            <span className={styles.handle} style={{ left: `${color.s * 100}%`, top: `${(1 - color.v) * 100}%`, background: hsvToHex(color) }} />
          </div>
          <input className={styles.hue} type="range" min={0} max={360} step={1} value={Math.round(color.h)}
            aria-label="Hue" disabled={disabled} style={{ color: hsvToHex({ h: color.h, s: 1, v: 1 }) }}
            onChange={(event) => changeHsv({ ...color, h: event.target.valueAsNumber })} />
        </>}
        <div className={styles.values}>
          <HexInput label="Hex color" value={drag ? hsvToHex(drag) : shown} disabled={disabled} allowTransparent={canBeTransparent}
            onChange={(next) => { setTab("custom"); changeCustom(next); }} />
          <div className={styles.opacity}>
            <input type="number" min={0} max={100} step={1} value={opacity} aria-label="Color opacity"
              disabled={disabled || !onOpacityChange} title={onOpacityChange ? "Color opacity" : "This color uses full opacity"}
              onChange={(event) => {
                if (Number.isFinite(event.target.valueAsNumber)) onOpacityChange?.(Math.min(100, Math.max(0, event.target.valueAsNumber)));
              }} />
            <span>%</span>
          </div>
        </div>
        <div className={styles.palette}>
          <p>{contextScope === "email" ? "Used in this email" : "Used on this site"}</p>
          {colors.length || canBeTransparent ? <div className={styles.swatches}>
            {colors.map(({ source, value: swatch }, index) => (
              <button type="button" key={source} aria-label={`${paletteLabel} ${index + 1}, ${swatch}`}
                title={swatch} aria-pressed={editPalette ? hex === swatch : selected?.source === source}
                disabled={disabled} style={{ background: swatch }} onClick={() => selectSwatch(source, swatch)} />
            ))}
            {canBeTransparent && <button type="button" className={styles.transparent} aria-label="Transparent" title="Transparent"
              aria-pressed={shown === "transparent"} disabled={disabled} onClick={() => changeCustom("transparent")} />}
          </div> : <p>No colors added yet.</p>}
        </div>
        {contrast !== undefined && <div className={contrast >= 4.5 ? styles.goodContrast : styles.lowContrast} role="status">
          <span aria-hidden="true">{contrast >= 4.5 ? "✓" : "!"}</span>
          {contrast >= 4.5 ? "Easy to read on this background" : "Low contrast on this background"}
        </div>}
        {editPalette && <>
          {problem && <p role="alert" className={styles.problem}>{problem}</p>}
          <div className={styles.actions}>
            {resetColor && resetColor !== shown && <button type="button" className={styles.reset}
              onClick={() => { changeCustom(resetColor); setHue(hexToHsv(resetColor).h); }}>Reset color</button>}
            <button type="button" onClick={() => panel.current?.hidePopover()}>Cancel</button>
            <button type="button" className={styles.apply} disabled={disabled} onClick={applyPaletteColor}>Apply</button>
          </div>
        </>}
      </div>
    </div>
  );
}

export function ColorField(props: PickerProps) {
  return <div className={`${shell.fieldRow} ${styles.field}`}>
    <span>{props.label}</span>
    <ColorPicker {...props} />
  </div>;
}

export function ColorMenuField({ emptyLabel = "Use normal", ...props }: PickerProps & { emptyLabel?: string }) {
  const site = useSiteAppearanceInspector();
  const palette = props.palette ?? site ?? undefined;
  const color = resolvePaletteColor(props.value ?? "", palette);
  const hex = paletteHex(color);
  const swatch = palette?.colors.findIndex(({ source }) => source === paletteHex(props.value));
  const name = color === "transparent" ? "Transparent"
    : hex === "#FFFFFF" ? "White" : hex === "#000000" ? "Black"
    : hex === "#2370D5" ? "Main blue" : swatch !== undefined && swatch >= 0 ? `Site color ${swatch + 1}`
    : hex ?? emptyLabel;
  return <div className={shell.fieldRow}>
    <span>{props.label}</span>
    <div className={styles.menuControl}>
      <ColorPicker {...props} triggerButton={{
        className: styles.menuTrigger,
        children: <><span className={styles.menuSwatch} style={{ background: hex }} aria-hidden="true" />
          <span>{name}</span><EditorIcon name="chevron" size={12} /></>,
      }} />
    </div>
  </div>;
}

export function puckColorField(label: string, allowTransparent = false) {
  return {
    type: "custom" as const, label,
    render: ({ value, onChange, readOnly }: { value?: string; onChange: (value: string) => void; readOnly?: boolean }) =>
      <ColorPicker value={value} onChange={onChange} label={label} disabled={readOnly} allowTransparent={allowTransparent} />,
  };
}
