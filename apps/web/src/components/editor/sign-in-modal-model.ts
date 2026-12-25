import type { Data } from "@puckeditor/core";
import { websiteStyle, type WebsiteProps } from "../../puck/website/model.ts";
import { SITE_FONTS } from "../../puck/website/site-appearance.ts";
import { normalizeButtonHover } from "../../puck/website/button-style.ts";
import { validDocument, type Workspace } from "./workspace-model.ts";

export const SIGN_IN_MODAL = "modal:sign-in";
export const SIGN_IN_FORM = "SubscriberSignInForm";

export const defaultModalAppearance = {
  width: 420,
  padding: 32,
  gap: 20,
  radius: 16,
  borderWidth: 1,
  background: "#FFFFFF",
  borderColor: "#E2E8F0",
  backdrop: "#17263D",
  opacity: 38,
};

export type ModalAppearance = typeof defaultModalAppearance;

const bounds = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const color = (value: unknown, fallback: string) =>
  typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value : fallback;

export function modalAppearance(value?: Partial<ModalAppearance>): ModalAppearance {
  const defaults = defaultModalAppearance;
  return {
    width: bounds(value?.width, defaults.width, 260, 920),
    padding: bounds(value?.padding, defaults.padding, 0, 80),
    gap: bounds(value?.gap, defaults.gap, 0, 80),
    radius: bounds(value?.radius, defaults.radius, 0, 64),
    borderWidth: bounds(value?.borderWidth, defaults.borderWidth, 0, 12),
    background: color(value?.background, defaults.background),
    borderColor: color(value?.borderColor, defaults.borderColor),
    backdrop: color(value?.backdrop, defaults.backdrop),
    opacity: bounds(value?.opacity, defaults.opacity, 0, 90),
  };
}

export type SignInFormProps = Omit<WebsiteProps["SubscribeForm"], "afterSubmit">;
const defaultSignInTheme = {
  buttonBackground: "#17263D",
  inputColor: "#17263D",
  radius: 8,
  buttonRadius: 8,
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function formText(value: unknown, fallback: string, maxLength: number) {
  return typeof value === "string" ? value.slice(0, maxLength) : fallback;
}

function lockedForm(saved?: unknown): { type: typeof SIGN_IN_FORM; props: SignInFormProps & { id: string } } {
  const props = record(saved);
  return {
    type: SIGN_IN_FORM,
    props: {
      id: "locked-sign-in-form",
      name: "Sign-in form",
      style: websiteStyle("SubscribeForm", record(props.style)),
      placeholder: formText(props.placeholder, "you@example.com", 254),
      label: formText(props.label, "Continue", 120),
      compact: props.compact === true,
      showIcon: props.showIcon === true,
      icon: formText(props.icon, "", 2048),
      layout: props.layout === "inline" || props.layout === "auto" ? props.layout : "stacked",
      theme: { ...defaultSignInTheme, ...record(props.theme) },
      font: SITE_FONTS.find((font) => font === props.font),
      hover: props.hover ? normalizeButtonHover(props.hover) : undefined,
    },
  };
}

export function defaultSignInModal(): Data {
  return {
    root: { props: { title: "Sign-in modal", appearance: defaultModalAppearance } } as Data["root"],
    content: [{
      type: "Heading",
      props: {
        id: "sign-in-heading",
        name: "Sign in",
        text: "Sign in",
        level: "h2",
        style: websiteStyle("Heading", {
          styleVersion: 2, padding: 0, align: "left", color: "#17263D", fontSize: 28, weight: "Bold",
        }),
      },
    }, lockedForm()],
  };
}

/** Keep the form at the saved position and restore it if the saved draft lost it. */
export function normalizeSignInModal(data: unknown): Data {
  if (!data || typeof data !== "object" || !("content" in data) || !Array.isArray(data.content) ||
    !("root" in data) || !data.root || typeof data.root !== "object") return defaultSignInModal();
  const position = data.content.findIndex((item) => item?.type === SIGN_IN_FORM);
  const blocks = data.content.filter((item) => item?.type !== SIGN_IN_FORM);
  if (!validDocument({ root: data.root, content: blocks })) return defaultSignInModal();
  blocks.splice(position < 0 ? blocks.length : Math.min(position, blocks.length), 0, lockedForm(data.content[position]?.props));
  const stored = (data.root as Data["root"]).props as { appearance?: Partial<ModalAppearance> } | undefined;
  return {
    root: { props: { title: "Sign-in modal", appearance: modalAppearance(stored?.appearance) } } as Data["root"],
    content: blocks,
  };
}

export function signInModalFromHeader(header: Data): Data {
  return normalizeSignInModal(record(header.root.props).signInModal);
}

export function saveSignInModal(workspace: Workspace, signInModal: Data): Workspace {
  const { header } = workspace.parts;
  return {
    ...workspace,
    parts: {
      ...workspace.parts,
      header: {
        ...header,
        root: { ...header.root, props: { ...header.root.props, signInModal } } as Data["root"],
      },
    },
  };
}

const signInModalKey = (site: string) => "publinn:sign-in-modal:v1:" + encodeURIComponent(site);

export function signInModalWorkspaceKey(workspace: Workspace, publicationId?: string) {
  return signInModalKey(publicationId ? `publication:${publicationId}` : `local:${workspace.instanceId ?? workspace.templateId}`);
}

/** Only import a browser draft when the website has no saved modal of its own. */
export function restoreBrowserSignInModal(workspace: Workspace, storage: Pick<Storage, "getItem">, publicationId?: string) {
  if (record(workspace.parts.header.root.props).signInModal !== undefined) return workspace;
  try {
    const raw = storage.getItem(signInModalWorkspaceKey(workspace, publicationId));
    if (!raw) return workspace;
    const draft = record(JSON.parse(raw));
    if (!Array.isArray(draft.content) || !draft.content.some((item) => item?.type === SIGN_IN_FORM)) return workspace;
    return saveSignInModal(workspace, normalizeSignInModal(draft));
  } catch {
    return workspace;
  }
}
