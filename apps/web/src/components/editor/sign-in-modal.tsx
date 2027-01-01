"use client";

import type { Config, Data } from "@puckeditor/core";
import { WebsiteRender } from "@/puck/website/render";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { websiteConfig } from "@/puck/website/config";
import { WebsiteEnvironmentContext, useWebsiteEnvironment } from "@/puck/website/environment";
import { BlockFrame } from "@/puck/website/widgets";
import { paddingStyles } from "@/puck/shared/padding";
import { SignInForm } from "@/sites/sign-in-form";
import { SIGN_IN_FORM, modalAppearance, signInModalFromHeader, type ModalAppearance, type SignInFormProps } from "./sign-in-modal-model";
import styles from "./sign-in-modal.module.css";

export function panelStyle(style: ModalAppearance): CSSProperties {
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

/** The modal uses the website's widgets, with one required sign-in form. */
export function createSignInModalConfig(
  website: Config,
  render: NonNullable<Config["root"]>["render"] = ({ children }: { children?: ReactNode }) => <div className={styles.dialogContent}>{children}</div>,
): Config {
  return {
    ...website,
    root: { render },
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

const modalConfig = createSignInModalConfig(websiteConfig);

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
      <WebsiteRender config={modalConfig} data={data} />
    </dialog>
  );
}
