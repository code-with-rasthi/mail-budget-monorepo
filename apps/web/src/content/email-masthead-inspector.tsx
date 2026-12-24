"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import { ColorField, Disclosure, ImageCornersField, SelectField } from "../components/editor/style-inspector";
import { PaddingControl } from "../components/editor/padding-control";
import { BorderWidthControl } from "../components/editor/border-width-control";
import type { BlockStyle } from "../components/editor/mock-data";
import { EditorIcon } from "../components/editor/editor-icon";
import { MASTHEAD_LOGO_SIZE, MASTHEAD_WORDS, type EmailMasthead } from "../puck/newsletter/masthead";
import type { EmailHeaderImage } from "../puck/newsletter/model";
import { MastheadMediaDialog, type MastheadMedia } from "./email-masthead-picker";
import { contentImageUrl } from "./render";
import styles from "./email-masthead.module.css";

export type MastheadPanel = "header" | "background" | "logo" | "line";
type BoxControls = { value: BlockStyle; onChange: (patch: Partial<BlockStyle>) => void };

export function HeaderBoxControls({ value, onChange, target }: BoxControls & { target: "header" | "banner" }) {
  return (
    <div className={styles.boxControls} role="group" aria-label={target === "header" ? "Header layout" : "Background layout"}>
      <span>Space inside {target}</span>
      <PaddingControl email value={value} onChange={onChange} />
      <ColorField label="Border" value={value.borderColor} onChange={(borderColor) => onChange({ borderColor })} />
      <BorderWidthControl value={value} onChange={onChange} />
      <ImageCornersField value={value.radius} onChange={(radius) => onChange({ radius })} />
    </div>
  );
}

export function EmailMastheadInspector({ value, photo, publicationLogo, disabled, onChange, focus, header, background }: {
  value: EmailMasthead;
  photo: EmailHeaderImage;
  publicationLogo?: string | null;
  disabled: boolean;
  onChange: (patch: Partial<EmailMasthead>, photo?: EmailHeaderImage) => void;
  focus?: { panel: MastheadPanel };
  header?: BoxControls;
  background?: BoxControls;
}) {
  const [media, setMedia] = useState<MastheadMedia>();
  const groups = useRef<Partial<Record<MastheadPanel, HTMLDivElement | null>>>({});
  useEffect(() => {
    if (!focus) return;
    const group = groups.current[focus.panel];
    group?.querySelectorAll<HTMLButtonElement>(':scope > section > button[aria-expanded="false"]')
      .forEach((button) => button.click());
    group?.scrollIntoView({ block: "nearest" });
  }, [focus]);
  const logo = value.logoSource === "custom" ? value.logoSrc : value.logoSource === "publication" ? publicationLogo : undefined;
  const preset = MASTHEAD_WORDS.find((words) => words === value.words) ?? "Your own words";
  const asset = media === "photo" ? photo : media === "logo" ? { src: value.logoSrc, alt: value.logoAlt }
    : { src: value.lineLogoSrc, alt: value.lineLogoAlt };
  return (
    <>
      <fieldset className={styles.controls} disabled={disabled}>
        {header && <div ref={(element) => { groups.current.header = element; }}>
          <Disclosure title="Header" initialOpen>
            <HeaderBoxControls target="header" {...header} />
          </Disclosure>
        </div>}
        <div ref={(element) => { groups.current.background = element; }}>
          <Disclosure title="Background" initialOpen>
            <div className={styles.segmented} role="group" aria-label="Header background">
              <button type="button" aria-pressed={value.mode === "photo"} onClick={() => onChange({ mode: "photo" })}>Photo</button>
              <button type="button" aria-pressed={value.mode === "color"} onClick={() => onChange({ mode: "color" })}>Color</button>
            </div>
            <MediaButton src={value.mode === "photo" ? photo.src : undefined}
              label={value.mode === "photo" ? "Replace photo" : "Change background"} onClick={() => setMedia("photo")} />
            {value.mode === "color" && <ColorField label="Background color" value={value.backgroundColor}
              onChange={(backgroundColor) => onChange({ backgroundColor })} />}
            {background && <HeaderBoxControls target="banner" {...background} />}
          </Disclosure>
          {value.mode === "photo" && <Disclosure title="Color over the photo" initialOpen>
            <ColorField label="Overlay color" value={value.tintColor} opacity={value.strength} onOpacityChange={(strength) => onChange({ strength })} onChange={(tintColor) => onChange({ tintColor })} />
            <Range label="Strength" value={value.strength} min={0} max={100} unit="%" onChange={(strength) => onChange({ strength })} />
          </Disclosure>}
        </div>
        <div ref={(element) => { groups.current.logo = element; }}>
          <Disclosure title="Logo" initialOpen>
            <MediaButton src={logo} label="Replace logo" onClick={() => setMedia("logo")} />
            <SelectField label="Logo source" value={{ publication: "Publication logo", custom: "Custom logo", none: "Hide logo" }[value.logoSource]}
              options={["Publication logo", "Custom logo", "Hide logo"]}
              onChange={(option) => {
                if (option === "Custom logo" && !value.logoSrc) setMedia("logo");
                else onChange({ logoSource: option === "Custom logo" ? "custom" : option === "Publication logo" ? "publication" : "none" });
              }} />
            <Range label="Logo size" value={value.logoSize} min={MASTHEAD_LOGO_SIZE.min} max={MASTHEAD_LOGO_SIZE.max} unit="px"
              onChange={(logoSize) => onChange({ logoSize })} />
            <div className={styles.controlRow}>
              <span>Align</span>
              <div className={styles.segmented} role="group" aria-label="Logo alignment">
                {(["left", "center", "right"] as const).map((logoAlign) => <button key={logoAlign} type="button" aria-label={`Align logo ${logoAlign}`}
                  aria-pressed={value.logoAlign === logoAlign} onClick={() => onChange({ logoAlign })}>
                  <EditorIcon name={`align-${logoAlign}`} size={14} />
                </button>)}
              </div>
            </div>
          </Disclosure>
        </div>
        <div ref={(element) => { groups.current.line = element; }}>
          <Disclosure title="Line under the logo" initialOpen>
            <label className={styles.controlRow}>
              <span>Show this line</span>
              <input className={styles.switch} type="checkbox" role="switch" checked={value.showLine}
                onChange={(event) => onChange({ showLine: event.target.checked })} />
            </label>
            {value.showLine && (
              <>
                <SelectField label="Words" value={preset} options={[...MASTHEAD_WORDS, "Your own words"]}
                  onChange={(option) => onChange({ words: option === "Your own words" ? "" : option })} />
                {preset === "Your own words" && <label className={styles.customWords}>Custom words
                  <input value={value.words} maxLength={80} onChange={(event) => onChange({ words: event.target.value })} />
                </label>}
                <MediaButton src={value.lineLogoSrc} label="Replace this logo" onClick={() => setMedia("line")} />
              </>
            )}
          </Disclosure>
        </div>
      </fieldset>
      {media && <MastheadMediaDialog key={media} kind={media} selected={asset}
        backgroundColor={value.backgroundColor} colorMode={media === "photo" && value.mode === "color"}
        onColor={media === "photo" ? (backgroundColor) => {
          onChange({ mode: "color", backgroundColor });
          setMedia(undefined);
        } : undefined}
        onClose={() => setMedia(undefined)} onSelect={(next) => {
          if (media === "photo") onChange({ mode: "photo" }, next);
          else if (media === "logo") onChange({ logoSource: next.src ? "custom" : "none", logoSrc: next.src, logoAlt: next.alt });
          else onChange({ lineLogoSrc: next.src, lineLogoAlt: next.alt });
          setMedia(undefined);
        }} />}
    </>
  );
}

function Range({ label, value, min, max, unit, onChange }: {
  label: string; value: number; min: number; max: number; unit: string; onChange: (value: number) => void;
}) {
  return (
    <label className={styles.range}>
      <span>{label}</span>
      <input aria-label={label} type="range" value={value} min={min} max={max} aria-valuetext={`${value}${unit}`}
        onChange={(event) => onChange(event.target.valueAsNumber)} />
      <output>{value}{unit}</output>
    </label>
  );
}

function MediaButton({ src, label, onClick }: { src?: string | null; label: string; onClick: () => void }) {
  const safe = contentImageUrl(src, { web: true, allowLocal: true });
  return <div className={styles.mediaButton}>
    {safe ? <img src={safe} alt="" /> : <span aria-hidden="true"><EditorIcon name="image" size={15} /></span>}
    <button type="button" onClick={onClick}><EditorIcon name="upload" size={13} />{label}</button>
  </div>;
}
