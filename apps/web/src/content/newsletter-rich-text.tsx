"use client";

import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ActionBar, RichTextMenu, useGetPuck, type Field } from "@puckeditor/core";
import { EditorIcon } from "../components/editor/editor-icon";
import { contentUrl } from "./render";
import styles from "./newsletter-editor.module.css";

type RichTextField = Extract<Field, { type: "richtext" }>;
type MenuProps = Parameters<NonNullable<RichTextField["renderInlineMenu"]>>[0];
type LinkEditor = NonNullable<MenuProps["editor"]>;
type OpenLink = (editor: LinkEditor, trigger: HTMLButtonElement) => void;
const LinkMenu = createContext<OpenLink | null>(null);

export function NewsletterLinkProvider({ children }: { children: ReactNode }) {
  const getPuck = useGetPuck();
  const [target, setTarget] = useState<{
    editor: LinkEditor; id: string; from: number; to: number; original: string;
    trigger: HTMLButtonElement; left: number; top: number; above: boolean;
  }>();
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!target || !element) return;
    element.showModal();
    input.current?.select();
    return () => element.close();
  }, [target]);

  function open(editor: LinkEditor, trigger: HTMLButtonElement) {
    const { getItemById, dispatch } = getPuck();
    const id = editor.view.dom.closest<HTMLElement>("[data-puck-component]")?.dataset.puckComponent;
    if (!id) return;
    const item = getItemById(id);
    if (!item || !["BodyText", "BodyList", "EmailText"].includes(item.type)) return;
    const { top, bottom, right } = trigger.getBoundingClientRect();
    const above = bottom + 180 > window.innerHeight;
    const left = Math.max(8, right - Math.min(270, window.innerWidth * 0.75));
    const { from, to } = editor.state.selection;
    const href = editor.getAttributes("link").href;
    const original = typeof href === "string" ? href : "";
    dispatch({ type: "setUi", ui: { field: { focus: null } }, recordHistory: false });
    setValue(original);
    setError("");
    setTarget({ editor, id, trigger, from, to, original, left, top: above ? top - 8 : bottom + 8, above });
  }

  function close() {
    dialog.current?.close();
    target?.trigger.focus();
    setTarget(undefined);
  }

  function finish(remove: boolean) {
    if (!target || target.editor.isDestroyed) return;
    const href = remove ? undefined : contentUrl(value, { web: true });
    if (!remove && !href) {
      setError("Enter a valid URL, such as https://example.com.");
      return;
    }
    const { dispatch, getItemById, getSelectorForId } = getPuck();
    const item = getItemById(target.id);
    const selector = getSelectorForId(target.id);
    if (!item || !selector) return close();

    // Send a single block edit through Puck instead of the typing debounce.
    const { editor, from, to } = target;
    const previous = editor.getHTML();
    const chain = editor.chain().setTextSelection({ from, to }).setMeta("preventUpdate", true);
    if (from === to) chain.extendMarkRange("link");
    if (href) chain.setLink({ href }).run();
    else chain.unsetLink().run();

    const html = editor.getHTML();
    if (html !== previous) {
      dispatch({
        type: "replace",
        destinationZone: selector.zone,
        destinationIndex: selector.index,
        data: {
          ...item,
          props: item.type === "EmailText"
            ? { ...item.props, inlineContent: { html } }
            : { ...item.props, html },
        },
      });
    }
    close();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    finish(false);
  }

  return (
    <LinkMenu.Provider value={open}>
      {children}
      {target && (
        <dialog ref={dialog} className={styles.richTextLinkForm} aria-label="Edit text link"
          style={{ left: target.left, top: target.top, transform: target.above ? "translateY(-100%)" : undefined }}
          onCancel={(event) => { event.preventDefault(); close(); }}>
          <form onSubmit={submit}>
            <label>
              Link URL
              <input ref={input} value={value} maxLength={2048} placeholder="https://example.com"
                aria-invalid={!!error} onChange={(event) => { setValue(event.target.value); setError(""); }} />
            </label>
            {error && <p role="alert">{error}</p>}
            <div>
              {target.original && <button type="button" onClick={() => finish(true)}>Remove link</button>}
              <button type="button" onClick={close}>Cancel</button>
              <button type="submit">Apply</button>
            </div>
          </form>
        </dialog>
      )}
    </LinkMenu.Provider>
  );
}

function NewsletterTextMenu({ children, editor, editorState, readOnly }: MenuProps) {
  const open = useContext(LinkMenu);
  const trigger = useRef<HTMLButtonElement>(null);
  const disabled = readOnly || !editorState?.canEditLink;
  return (
    <RichTextMenu>
      {children}
      <RichTextMenu.Group>
        <div onPointerDown={(event) => {
          if (event.button !== 0 || disabled || !editor || !trigger.current) return;
          event.preventDefault();
          event.stopPropagation();
          open?.(editor, trigger.current);
        }}>
          <ActionBar.Action ref={trigger} label="Link" aria-label="Link" disabled={disabled}
            active={!!editorState?.hasLink} onClick={(event) => {
              event.stopPropagation();
              if (editor && trigger.current &&
                (!(event.nativeEvent instanceof MouseEvent) || event.nativeEvent.detail === 0)) {
                open?.(editor, trigger.current);
              }
            }}>
            <EditorIcon name="link" size={15} />
          </ActionBar.Action>
        </div>
      </RichTextMenu.Group>
    </RichTextMenu>
  );
}

export const newsletterRichTextField: RichTextField = {
  type: "richtext",
  contentEditable: true,
  options: { heading: false },
  tiptap: {
    selector: ({ editor }, readOnly) => {
      const hasLink = !!editor?.isActive("link");
      return { hasLink, canEditLink: !!editor && !readOnly && (!editor.state.selection.empty || hasLink) };
    },
  },
  renderInlineMenu: (props) => <NewsletterTextMenu {...props} />,
};
