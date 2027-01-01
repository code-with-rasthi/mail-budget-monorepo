"use client";

import { useGetPuck, type Config } from "@puckeditor/core";
import type { CSSProperties, ReactNode } from "react";
import { InspectorHeader, InspectorSection } from "./inspector-section";
import { PaddingControl } from "./padding-control";
import { ColorField, Numeric } from "./style-inspector";
import { createSignInModalConfig, panelStyle } from "./sign-in-modal";
import { modalAppearance, type ModalAppearance } from "./sign-in-modal-model";
import shell from "./editor-shell.module.css";
import styles from "./sign-in-modal.module.css";

function ModalCanvas({ appearance, children }: { appearance?: Partial<ModalAppearance>; children: ReactNode }) {
  const getPuck = useGetPuck();
  const style = modalAppearance(appearance);
  return (
    <div className={styles.scene} style={{
      "--modal-backdrop": style.backdrop,
      "--modal-dimming": `${style.opacity}%`,
    } as CSSProperties}>
      <section
        className={styles.modal}
        aria-label="Sign-in modal canvas"
        style={panelStyle(style)}
        onClick={(event) => {
          if (event.target instanceof Element && !event.currentTarget.contains(event.target.closest("[data-puck-component]")))
            getPuck().dispatch({ type: "setUi", ui: { itemSelector: null }, recordHistory: false });
        }}
      >
        {children}
      </section>
    </div>
  );
}

export function signInModalConfig(website: Config): Config {
  return createSignInModalConfig(
    website,
    ({ appearance, children }: { appearance?: Partial<ModalAppearance>; children?: ReactNode }) =>
      <ModalCanvas appearance={appearance}>{children}</ModalCanvas>,
  );
}

export function ModalInspector({ appearance, saveLabel, onChange }: {
  appearance: Partial<ModalAppearance>;
  saveLabel: string;
  onChange: (patch: Partial<ModalAppearance>) => void;
}) {
  const value = modalAppearance(appearance);
  return (
    <aside className={shell.inspector} aria-label="Modal settings">
      <InspectorHeader title="Sign-in modal" subtitle="Modal settings" icon="section" />
      <div className={shell.inspectorScroll}>
        <InspectorSection title="Layout" initiallyOpen>
          <Numeric label="Width" value={value.width} min={260} max={920} unit="px" onChange={(width) => onChange({ width })} />
          <PaddingControl value={value} pixelsOnly onChange={onChange} />
          <Numeric label="Gap between elements" value={value.gap} min={0} max={80} unit="px" onChange={(gap) => onChange({ gap })} />
        </InspectorSection>
        <InspectorSection title="Background and border" initiallyOpen>
          <ColorField label="Background" value={value.background} onChange={(background) => onChange({ background })} />
          <Numeric label="Corners" value={value.radius} min={0} max={64} unit="px" onChange={(radius) => onChange({ radius })} />
          <Numeric label="Border width" value={value.borderWidth} min={0} max={12} unit="px" onChange={(borderWidth) => onChange({ borderWidth })} />
          <ColorField label="Border color" value={value.borderColor} onChange={(borderColor) => onChange({ borderColor })} />
        </InspectorSection>
        <InspectorSection title="Backdrop">
          <ColorField label="Color" value={value.backdrop} onChange={(backdrop) => onChange({ backdrop })} />
          <Numeric label="Opacity" value={value.opacity} min={0} max={90} unit="%" onChange={(opacity) => onChange({ opacity })} />
        </InspectorSection>
      </div>
      <footer className={shell.inspectorFoot}>{saveLabel}</footer>
    </aside>
  );
}
