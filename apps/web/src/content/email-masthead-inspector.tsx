"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import { ColorField, Disclosure, SelectField } from "../components/editor/style-inspector";
import { EditorIcon } from "../components/editor/editor-icon";
import { MASTHEAD_LOGO_SIZE, MASTHEAD_PHOTOS, MASTHEAD_WORDS, type EmailMasthead } from "../puck/newsletter/masthead";
import type { EmailHeaderImage } from "../puck/newsletter/model";
import { PublicationImagePicker } from "./publication-image-picker";
import { contentUrl } from "./render";
import shell from "../components/editor/editor-shell.module.css";
import styles from "./email-masthead.module.css";

export type MastheadPanel = "background" | "logo" | "line";
type Media = "photo" | "logo" | "line";

export function EmailMastheadInspector({ value, photo, publicationId, publicationLogo, disabled, onChange, focus }: {
  value: EmailMasthead;
  photo: EmailHeaderImage;
  publicationId?: string;
  publicationLogo?: string | null;
  disabled: boolean;
  onChange: (patch: Partial<EmailMasthead>, photo?: EmailHeaderImage) => void;
  focus?: { panel: MastheadPanel };
}) {
  const [media, setMedia] = useState<Media>();
  const groups = useRef<Partial<Record<MastheadPanel, HTMLDivElement | null>>>({});
  useEffect(() => {
    if (focus) groups.current[focus.panel]?.scrollIntoView({ block: "nearest" });
  }, [focus]);
  const logo = value.logoSource === "custom" ? value.logoSrc : value.logoSource === "publication" ? publicationLogo : undefined;
  const preset = MASTHEAD_WORDS.find((words) => words === value.words) ?? "Your own words";
  const asset = media === "photo" ? photo : media === "logo" ? { src: value.logoSrc, alt: value.logoAlt }
    : { src: value.lineLogoSrc, alt: value.lineLogoAlt };
  return (
    <>
      <fieldset className={styles.controls} disabled={disabled}>
        <div ref={(element) => { groups.current.background = element; }}>
          <Disclosure title="Background" initialOpen>
            <div className={styles.segmented} role="group" aria-label="Header background">
              <button type="button" aria-pressed={value.mode === "photo"} onClick={() => onChange({ mode: "photo" })}>Photo</button>
              <button type="button" aria-pressed={value.mode === "color"} onClick={() => onChange({ mode: "color" })}>Color</button>
            </div>
            {value.mode === "photo" ? <MediaButton src={photo.src} label="Replace photo" onClick={() => setMedia("photo")} />
              : <ColorField label="Background color" value={value.backgroundColor} onChange={(backgroundColor) => onChange({ backgroundColor })} />}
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
      {media && <MastheadMediaDialog key={media} kind={media} selected={asset} publicationId={publicationId}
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
  const safe = contentUrl(src, { web: true, image: true });
  return <div className={styles.mediaButton}>
    {safe ? <img src={safe} alt="" /> : <span aria-hidden="true"><EditorIcon name="image" size={15} /></span>}
    <button type="button" onClick={onClick}><EditorIcon name="upload" size={13} />{label}</button>
  </div>;
}

function MastheadMediaDialog({ kind, selected, publicationId, onClose, onSelect }: {
  kind: Media; selected: EmailHeaderImage; publicationId?: string; onClose: () => void; onSelect: (image: EmailHeaderImage) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [image, setImage] = useState(selected);
  const [problem, setProblem] = useState("");
  const title = kind === "photo" ? "Change the background" : kind === "logo" ? "Change the logo" : "Change the attribution logo";
  useEffect(() => {
    const previous = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    return () => { element.close(); if (previous instanceof HTMLElement) previous.focus(); };
  }, []);
  return (
    <dialog ref={dialog} className={`${shell.pageDialog} ${styles.mediaDialog}`} aria-label={title}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <form onSubmit={(event) => {
        event.preventDefault();
        const src = image.src.trim();
        if (src && !contentUrl(src, { web: true, image: true })) { setProblem("Enter an HTTP(S) or site-relative image URL."); return; }
        onSelect({ src, alt: image.alt.trim() });
      }}>
        <h2>{title}</h2>
        {kind === "photo" && (
          <div className={styles.photoGrid} role="group" aria-label="Sample header photos">
            {MASTHEAD_PHOTOS.map((item) => <button type="button" key={item.src} aria-pressed={image.src === item.src}
              onClick={() => { setImage(item); setProblem(""); }}><img src={item.src} alt={item.alt} /></button>)}
          </div>
        )}
        {publicationId && <PublicationImagePicker publicationId={publicationId} src={image.src}
          onSelect={(item) => { setImage({ src: item?.url ?? "", alt: item ? image.alt : "" }); setProblem(""); }} />}
        <label>Image URL<input value={image.src} maxLength={2048}
          onChange={(event) => { setImage({ ...image, src: event.target.value }); setProblem(""); }} /></label>
        <label>Alt text<input value={image.alt} maxLength={1000} onChange={(event) => setImage({ ...image, alt: event.target.value })} /></label>
        {problem && <p className={shell.pageError} role="alert">{problem}</p>}
        <div className={shell.pageDialogActions}>
          {selected.src && <button className={styles.remove} type="button" onClick={() => onSelect({ src: "", alt: "" })}>Remove image</button>}
          <button type="button" onClick={onClose}>Cancel</button>
          <button className={shell.pagePrimary} type="submit">{kind === "photo" ? "Use this photo" : "Use this logo"}</button>
        </div>
      </form>
    </dialog>
  );
}
