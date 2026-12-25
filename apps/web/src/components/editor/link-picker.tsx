"use client";

import { createContext, useContext, useEffect, useId, useState } from "react";
import { API_URL } from "@/lib/api";
import { useWebsiteEnvironment } from "@/puck/website/environment";
import { SIGN_IN_MODAL_HREF } from "@/puck/website/modal-link";
import { EditorIcon } from "./editor-icon";
import { PickerPopover, PickerTrigger } from "./picker-popover";
import {
  linkedPage,
  saveDestination,
  type LinkDestination,
  type LinkMode,
  type LinkPage,
} from "./link-destination";
import shell from "./editor-shell.module.css";
import styles from "./picker-popover.module.css";

export const LinkSiteContext = createContext<{ origin?: string; pages?: readonly LinkPage[]; email?: boolean }>({});

function useLinkSite(absolute?: boolean) {
  const website = useWebsiteEnvironment();
  const site = useContext(LinkSiteContext);
  return {
    pages: website.pages ?? site.pages ?? [],
    origin: absolute ? (site.origin ?? website.publicationUrl) : undefined,
  };
}

type DestinationOptions = {
  value: LinkDestination;
  onSave: (value: LinkDestination) => void;
  keepPageId?: boolean;
  allowNewTab?: boolean;
  allowSignInModal?: boolean;
  absolute?: boolean;
};

export function LinkPickerPanel({
  anchor,
  id,
  onClose,
  value,
  onSave,
  keepPageId,
  allowNewTab,
  allowSignInModal,
  absolute: absoluteOption,
}: DestinationOptions & {
  anchor: HTMLElement;
  id?: string;
  onClose: () => void;
}) {
  const { email: emailContext } = useContext(LinkSiteContext);
  const absolute = absoluteOption ?? emailContext;
  const canChooseModal = !!allowSignInModal && !absolute;
  const { pages, origin } = useLinkSite(absolute);
  const [published, setPublished] = useState<{ origin: string; pages: LinkPage[] }>();
  const effectiveOrigin = absolute ? (published?.origin ?? origin) : undefined;
  const available = absolute ? (published?.pages ?? []) : pages;
  const existing = linkedPage(value, available, effectiveOrigin);
  const sitePage = origin ? linkedPage(value, pages, origin) : undefined;
  const canChoosePage = absolute ? !!origin : pages.length > 0;
  const [selectedMode, setSelectedMode] = useState<LinkMode>();
  const isModalLink = canChooseModal && value.href === SIGN_IN_MODAL_HREF;
  const mode =
    selectedMode ??
    (isModalLink
      ? "modal"
      : value.href.toLowerCase().startsWith("mailto:")
      ? "email"
      : canChoosePage && (existing || sitePage || value.pageId || !value.href)
        ? "page"
        : "address");
  const [selectedPage, setSelectedPage] = useState<string>();
  const isEmailLink = /^mailto:/i.test(value.href);
  const [address, setAddress] = useState(isEmailLink || isModalLink ? "" : value.href);
  const [email, setEmail] = useState(isEmailLink ? value.href.slice(7) : "");
  const [fragment, setFragment] = useState(
    !isModalLink && value.href.includes("#") ? value.href.slice(value.href.indexOf("#")) : "",
  );
  const [newTab, setNewTab] = useState(!!value.newTab);
  const [error, setError] = useState("");
  const pageId = selectedPage ?? existing?.id;

  useEffect(() => {
    if (!absolute || !origin || mode !== "page" || published) return;
    const request = new AbortController();
    const host = new URL(origin).hostname;
    fetch(`${API_URL}/v1/public/sites?host=${encodeURIComponent(host)}`, {
      signal: request.signal,
      credentials: "omit",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Site unavailable");
        const site = (await response.json()) as {
          redirectTo?: string;
          website?: { pages?: { id: string; title: string; path: string }[] };
        };
        const target = site.redirectTo ? `https://${site.redirectTo}` : origin;
        if (!request.signal.aborted)
          setPublished({
            origin: target,
            pages: (site.website?.pages ?? []).map(({ id, title, path }) => ({
              id,
              name: title,
              path,
            })),
          });
      })
      .catch(() => {
        if (!request.signal.aborted) setPublished({ origin, pages: [] });
      });
    return () => request.abort();
  }, [absolute, mode, origin, published]);

  const commit = () => {
    const next = saveDestination({
      mode,
      page: available.find(({ id }) => id === pageId),
      address,
      email,
      fragment,
      newTab: !!allowNewTab && newTab,
      origin: mode === "page" ? effectiveOrigin : origin,
      keepPageId,
      absolute,
      allowSignInModal: canChooseModal,
    });
    if (!next) {
      setError(
        mode === "page"
          ? "Choose a page."
          : mode === "email"
            ? "Enter a valid email address."
            : "Enter a valid web address or link.",
      );
      return;
    }
    onSave(next);
  };
  const tabs = [
    { id: "page", name: "Page" },
    { id: "address", name: "Web address" },
    { id: "email", name: "Email" },
    { id: "modal", name: "Sign-in modal" },
  ] as const;
  return (
    <PickerPopover anchor={anchor} id={id} title="Where should this go?" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          commit();
        }}
      >
        <div className={styles.tabs} role="group" aria-label="Destination type">
          {tabs
            .filter(({ id }) => (id !== "page" || canChoosePage) && (id !== "modal" || canChooseModal))
            .map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={tab.id === mode}
                onClick={() => {
                  setSelectedMode(tab.id);
                  setError("");
                }}
              >
                {tab.name}
              </button>
            ))}
        </div>
        {mode === "page" ? (
          <>
            <div className={styles.options} aria-label="Website pages">
              {available.map((page) => (
                <button
                  key={page.id}
                  type="button"
                  className={styles.option}
                  aria-pressed={page.id === pageId}
                  onClick={() => {
                    setSelectedPage(page.id);
                    if (page.id !== pageId) setFragment("");
                    setError("");
                  }}
                >
                  <EditorIcon name="pages" size={14} />
                  <span>{page.name}</span>
                  {page.id === pageId && <EditorIcon name="check" size={13} />}
                </button>
              ))}
            </div>
            {!available.length && (
              <p className={styles.empty} role="status">
                {origin && !published
                  ? "Loading published pages…"
                  : "No published pages available."}
              </p>
            )}
            {pageId && !absolute && (
              <details className={styles.anchor} open={fragment ? true : undefined}>
                <summary>Link to a section</summary>
                <label className={styles.field}>
                  Section anchor
                  <input
                    value={fragment}
                    maxLength={120}
                    placeholder="#section"
                    onChange={(event) => {
                      setFragment(event.target.value);
                      setError("");
                    }}
                  />
                </label>
              </details>
            )}
          </>
        ) : mode === "modal" ? (
          <p className={styles.empty}>Opens on this page in preview and on your published website.</p>
        ) : (
          <label className={styles.field}>
            {mode === "address" ? "Destination URL" : "Email address"}
            <input
              key={mode}
              type="text"
              inputMode={mode === "email" ? "email" : "url"}
              data-picker-focus
              maxLength={2048}
              placeholder={mode === "email" ? "name@example.com" : "https://example.com"}
              value={mode === "email" ? email : address}
              aria-invalid={!!error}
              onChange={(event) => {
                (mode === "email" ? setEmail : setAddress)(event.target.value);
                setError("");
              }}
            />
          </label>
        )}
        {allowNewTab && mode !== "modal" && (
          <label className={styles.switch}>
            <span>Open in a new tab</span>
            <input
              type="checkbox"
              role="switch"
              className={shell.inspectorSwitch}
              checked={newTab}
              onChange={(event) => setNewTab(event.target.checked)}
            />
          </label>
        )}
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <div className={styles.footer}>
          <button
            type="button"
            disabled={!value.href && !value.pageId}
            onClick={() => onSave({ href: "", newTab: false })}
          >
            Remove
          </button>
          <button className={styles.save} type="submit">
            Save link
          </button>
        </div>
      </form>
    </PickerPopover>
  );
}

export function LinkPicker({
  label = "Link",
  value,
  onSave,
  icon,
  disabled,
  ...options
}: DestinationOptions & {
  label?: string;
  icon?: boolean;
  disabled?: boolean;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const destination = { ...value, href: value.href ?? "" };
  const { email } = useContext(LinkSiteContext);
  const absolute = options.absolute ?? email;
  const { pages, origin } = useLinkSite(absolute);
  const id = useId();
  const display =
    options.allowSignInModal && !absolute && destination.href === SIGN_IN_MODAL_HREF
      ? "Sign-in modal"
      : linkedPage(destination, pages, origin)?.name ||
        value.href ||
        (value.pageId ? "Page unavailable" : "Choose destination");
  const open = (button: HTMLButtonElement) => setAnchor(anchor ? null : button);
  return (
    <>
      {icon ? (
        <button
          type="button"
          className={styles.compactTrigger}
          aria-label={label}
          title={label}
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={!!anchor}
          aria-controls={id}
          aria-pressed={!!value.href}
          onClick={(event) => open(event.currentTarget)}
        >
          <EditorIcon name="link" size={16} />
        </button>
      ) : (
        <PickerTrigger
          label={label}
          value={display}
          open={!!anchor}
          id={id}
          disabled={disabled}
          onOpen={open}
        />
      )}
      {anchor && (
        <LinkPickerPanel
          {...options}
          absolute={absolute}
          id={id}
          anchor={anchor}
          value={destination}
          onClose={() => setAnchor(null)}
          onSave={(next) => {
            onSave(next);
            setAnchor(null);
          }}
        />
      )}
    </>
  );
}

export function LinkField(props: Parameters<typeof LinkPicker>[0]) {
  return (
    <div className={shell.fieldRow}>
      <span>{props.label ?? "Link"}</span>
      <LinkPicker {...props} />
    </div>
  );
}
