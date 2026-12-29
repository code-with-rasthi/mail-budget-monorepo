"use client";

import { Render, useGetPuck, type Config, type Data } from "@puckeditor/core";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { websiteConfig } from "@/puck/website/config";
import { WebsiteEnvironmentContext, useWebsiteEnvironment } from "@/puck/website/environment";
import { BlockFrame } from "@/puck/website/widgets";
import { paddingStyles } from "@/puck/shared/padding";
import { SignInForm } from "@/sites/sign-in-form";
import { InspectorHeader, InspectorSection } from "./inspector-section";
import { PaddingControl } from "./padding-control";
import { ColorField, Numeric } from "./style-inspector";
import { SIGN_IN_FORM, modalAppearance, signInModalFromHeader, type ModalAppearance, type SignInFormProps } from "./sign-in-modal-model";
import shell from "./editor-shell.module.css";
import styles from "./sign-in-modal.module.css";

function panelStyle(style: ModalAppearance): CSSProperties {
  return {
    width: style.width,
    ...paddingStyles(style),
    background: style.background,
    border: `${style.borderWidth}px solid ${style.borderColor}`,
    borderRadius: style.radius,
    "--modal-backdrop": style.backdrop,
    "--modal-dimming": `${style.opacity}%`,
    "--modal-gap": `${style.gap}px`,
  } as CSSProperties;
}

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

/** The modal uses the website's widgets, with one required sign-in form. */
export function signInModalConfig(website: Config, editing = true): Config {
  return {
    ...website,
    root: {
      render: ({ appearance, children }: { id: string; appearance?: Partial<ModalAppearance>; children?: ReactNode }) =>
        editing ? <ModalCanvas appearance={appearance}>{children}</ModalCanvas>
          : <div className={styles.dialogContent}>{children}</div>,
    },
    components: {
      ...Object.fromEntries(Object.entries(website.components).filter(([type]) => type !== "SitePart")),
      [SIGN_IN_FORM]: {
        label: "Sign-in form",
        inline: true,
        permissions: { insert: false, delete: false, duplicate: false, drag: false },
        render: ({ id, puck, ...props }) => {
          const { name, style, ...appearance } = props as SignInFormProps;
          return (
            <BlockFrame id={id} name={name} style={style} puck={puck}>
              <SignInForm {...appearance} formLabel={name} />
            </BlockFrame>
          );
        },
      },
    },
  };
}

const modalConfig = signInModalConfig(websiteConfig, false);

export function WebsiteModalHost({ children, viewportWidth }: { children: ReactNode; viewportWidth?: number }) {
  const env = useWebsiteEnvironment();
  const [open, setOpen] = useState(false);
  const header = env.parts?.header;
  return (
    <WebsiteEnvironmentContext.Provider value={{ ...env, onOpenSignInModal: header ? () => setOpen(true) : undefined }}>
      {children}
      {open && header && (
        <SignInDialog header={header} viewportWidth={viewportWidth} onClose={() => setOpen(false)} />
      )}
    </WebsiteEnvironmentContext.Provider>
  );
}

function SignInDialog({ header, viewportWidth, onClose }: {
  header: Data;
  viewportWidth?: number;
  onClose: () => void;
}) {
  const [data] = useState(() => signInModalFromHeader(header));
  const dialog = useRef<HTMLDialogElement>(null);
  const saved = data.root.props as { appearance?: Partial<ModalAppearance> } | undefined;
  useEffect(() => {
    const previous = document.activeElement;
    const node = dialog.current!;
    node.showModal();
    return () => {
      node.close();
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={`${styles.modal} ${styles.dialog}`}
      aria-label="Sign-in modal"
      style={{
        ...panelStyle(modalAppearance(saved?.appearance)),
        maxWidth: viewportWidth ? `min(calc(100vw - 32px), ${viewportWidth - 32}px)` : undefined,
      }}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <button type="button" className={styles.close} aria-label="Close sign-in modal" onClick={onClose}>×</button>
      <Render config={modalConfig} data={data} />
    </dialog>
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
          <Numeric label="Corner radius" value={value.radius} min={0} max={64} unit="px" onChange={(radius) => onChange({ radius })} />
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

