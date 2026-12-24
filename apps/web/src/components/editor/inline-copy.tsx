"use client";

import { useContext, useLayoutEffect, useRef, useState, useEffect, type CSSProperties } from "react";
import { createUsePuck, registerOverlayPortal, useGetPuck } from "@puckeditor/core";
import { baseKeymap, chainCommands, toggleMark } from "@tiptap/pm/commands";
import { keymap } from "@tiptap/pm/keymap";
import { DOMParser, DOMSerializer } from "@tiptap/pm/model";
import { liftListItem, sinkListItem, splitListItem } from "@tiptap/pm/schema-list";
import { EditorState, TextSelection, type Command } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import { escapeContent, renderRichText } from "../../content/render";
import { useEmailAppearance } from "../../puck/newsletter/email-appearance-context";
import { useSiteAppearance } from "../../puck/website/environment";
import { useSiteAppearanceInspector } from "./site-appearance-context";
import { inlineColorVariable } from "../../puck/shared/inline-typography";
import { addFirstName, editFirstName, firstNameSelection, inlineSchema, linkRange, pasteWithoutFirstName, richSchema } from "./inline-format";
import { FIRST_NAME_FALLBACK, firstNameFallback, postHasFirstName, supportsFirstName } from "../../puck/shared/first-name";
import { FirstNamePicker, PostFirstNameContext } from "./first-name-picker";
import { FormattingToolbar, LinkDialog } from "./formatting-toolbar";
import styles from "./formatting-toolbar.module.css";
const useInlinePuck = createUsePuck();

type CopyProps = {
  id: string;
  editing: boolean;
  as?: "p" | "div" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
  text?: unknown;
  html?: unknown;
  compact?: boolean;
  resolveHref?: (href: string) => string;
  className?: string;
  style?: CSSProperties;
};

export function InlineCopy({
  id,
  editing,
  as: Tag = "div",
  text,
  html,
  compact,
  resolveHref,
  className,
  style,
}: CopyProps) {
  const emailAppearance = useEmailAppearance();
  const siteInspector = useSiteAppearanceInspector();
  const siteAppearance = useSiteAppearance();
  const palette = emailAppearance ?? siteInspector ?? siteAppearance;
  const copyStyle: CSSProperties = {
    ...style,
    ...Object.fromEntries((palette?.colors ?? []).map(({ source, value }) => [inlineColorVariable(source), value])),
  };
  const markup =
    typeof html === "string"
      ? renderRichText(html, {
          inlineOnly: Tag !== "div",
          compactParagraphs: compact,
          resolveHref: editing ? undefined : resolveHref,
          palette,
          canvas: editing,
          blockId: id,
        })
      : escapeContent(text).replace(/\r\n?|\n/g, "<br>");
  const classes = [styles.copy, compact && styles.compact, className].filter(Boolean).join(" ");
  return editing ? (
    <EditableCopy id={id} as={Tag} markup={markup} className={classes} style={copyStyle} />
  ) : (
    <Tag className={classes} style={copyStyle} dangerouslySetInnerHTML={{ __html: markup }} />
  );
}

function readDocument(markup: string, schema: typeof inlineSchema) {
  const template = document.createElement("template");
  template.innerHTML = markup;
  return DOMParser.fromSchema(schema).parse(template.content, { preserveWhitespace: "full" });
}

function serialize(doc: EditorState["doc"]) {
  const container = document.createElement("div");
  container.append(DOMSerializer.fromSchema(doc.type.schema).serializeFragment(doc.content));
  return container.innerHTML;
}

function textProps(doc: EditorState["doc"]) {
  const text = doc.textBetween(0, doc.content.size, "\n", "\n");
  const line = doc.inlineContent
    ? doc
    : doc.childCount === 1 && doc.firstChild?.type === doc.type.schema.nodes.paragraph
      ? doc.firstChild
      : null;
  const plain = line?.children.every((node) => !node.marks.length && node.type.name !== "first_name");
  return { text, inlineContent: plain ? undefined : { html: serialize(doc) } };
}

// A Puck slot is a new React component when a descendant changes. Carry
// focus across that commit only, scoped to the owning Puck document.
const remounts = new WeakMap<ReturnType<typeof useGetPuck>, { id: string; state: EditorState; focused: boolean }>();

function EditableCopy({
  id,
  as: Tag,
  markup,
  className,
  style,
}: {
  id: string;
  as: NonNullable<CopyProps["as"]>;
  markup: string;
  className: string;
  style?: CSSProperties;
}) {
  const getPuck = useGetPuck();
  const selected = useInlinePuck((state) => state.selectedItem?.props.id === id);
  const type = useInlinePuck((state) => state.getItemById(id)?.type ?? "");
  const firstNameScope = useContext(PostFirstNameContext);
  const firstNameEnabled = firstNameScope.enabled && supportsFirstName(type);
  const mount = useRef<HTMLElement | null>(null);
  const editor = useRef<EditorView | null>(null);
  const [selection, setSelection] = useState<{ view: EditorView; state: EditorState } | null>(null);
  const [link, setLink] = useState<{
    view: EditorView;
    range: ReturnType<typeof linkRange>;
  } | null>(null);
  const [firstName, setFirstName] = useState<{
    view: EditorView;
    doc: EditorState["doc"];
    anchor: HTMLElement;
    field: { from: number; to: number } | { pos: number; fallback: string };
  } | null>(null);
  const schema = Tag === "div" ? richSchema : inlineSchema;
  const initial = useRef(markup);

  useLayoutEffect(() => {
    const element = mount.current!;
    const unregister = registerOverlayPortal(element, { disableDrag: true });
    const lineBreak: Command = (state, dispatch) => {
      dispatch?.(state.tr.replaceSelectionWith(schema.nodes.hard_break.create()).scrollIntoView());
      return true;
    };
    const item = schema.nodes.list_item;
    const shortcuts = keymap({
      "Mod-k": (state, _, view) => {
        if (view) setLink({ view, range: linkRange(state) });
        return true;
      },
      "Mod-b": toggleMark(schema.marks.bold),
      "Mod-i": toggleMark(schema.marks.italic),
      "Mod-u": toggleMark(schema.marks.underline),
      "Shift-Enter": lineBreak,
      Enter:
        schema === inlineSchema ? lineBreak : chainCommands(splitListItem(item), baseKeymap.Enter),
      Tab: sinkListItem(item),
      "Shift-Tab": liftListItem(item),
    });
    const view = new EditorView(
      { mount: element },
      {
        state: EditorState.create({
          doc: readDocument(initial.current, schema),
          plugins: [shortcuts, keymap(baseKeymap)],
        }),
        editable: () => {
          const api = getPuck();
          const item = api.getItemById(id);
          return !!item && api.getPermissions({ item }).edit;
        },
        transformPasted: pasteWithoutFirstName,
        nodeViews: {
          first_name(node, activeView, getPos) {
            const dom = document.createElement("span");
            dom.contentEditable = "false";
            const contentDOM = document.createElement("span");
            contentDOM.hidden = true;
            const trigger = document.createElement(firstNameEnabled ? "button" : "span");
            trigger.textContent = firstNameEnabled ? "First name" : firstNameFallback(node.attrs.fallback);
            if (trigger instanceof HTMLButtonElement) {
              trigger.type = "button";
              trigger.className = styles.firstNameChip;
              trigger.setAttribute("aria-label", "Edit first name");
              trigger.setAttribute("aria-haspopup", "dialog");
              trigger.addEventListener("mousedown", (event) => event.preventDefault());
              trigger.addEventListener("click", (event) => {
                event.stopPropagation();
                const pos = getPos();
                if (!activeView.editable || typeof pos !== "number") return;
                const current = activeView.state.doc.nodeAt(pos);
                if (current?.type !== node.type) return;
                setFirstName({
                  view: activeView, doc: activeView.state.doc, anchor: trigger,
                  field: { pos, fallback: firstNameFallback(current.attrs.fallback) },
                });
              });
            }
            dom.append(trigger, contentDOM);
            return {
              dom,
              contentDOM,
              stopEvent: (event) => firstNameEnabled && event.target instanceof Node && trigger.contains(event.target),
            };
          },
        },
        handleDOMEvents: {
          focus(view) {
            const { dispatch, getSelectorForId } = getPuck();
            dispatch({
              type: "setUi",
              ui: { itemSelector: getSelectorForId(id) },
              recordHistory: false,
            });
            setSelection({ view, state: view.state });
          },
          click(_, event) {
            event.stopPropagation();
            if (event.target instanceof Element && event.target.closest("a"))
              event.preventDefault();
          },
        },
        dispatchTransaction(tr) {
          const state = view.state.apply(tr);
          view.updateState(state);
          setSelection({ view, state });
          if (!tr.docChanged) return;
          const { getItemById, getSelectorForId, dispatch } = getPuck();
          const selector = getSelectorForId(id);
          if (!selector) return;
          const block = getItemById(id);
          if (!block) return;
          // Plain blocks retain a readable fallback. Existing rich fields keep
          // their original path, so history and autosave see one block edit.
          const patch =
            "text" in block.props ? textProps(state.doc) : { html: serialize(state.doc) };
          dispatch({
            type: "replace",
            destinationZone: selector.zone,
            destinationIndex: selector.index,
            data: { ...block, props: { ...block.props, ...patch } },
          });
        },
      },
    );
    editor.current = view;
    const pending = remounts.get(getPuck);
    if (pending?.id === id && pending.state.doc.eq(view.state.doc)) {
      remounts.delete(getPuck);
      view.updateState(
        view.state.apply(
          view.state.tr.setSelection(pending.state.selection.getBookmark().resolve(view.state.doc)),
        ),
      );
      if (pending.focused) view.focus();
    }
    queueMicrotask(() => {
      if (!view.isDestroyed) setSelection({ view, state: view.state });
    });
    return () => {
      if (view.hasFocus() || getPuck().selectedItem?.props.id === id) {
        const saved = { id, state: view.state, focused: view.hasFocus() };
        remounts.set(getPuck, saved);
        queueMicrotask(() => {
          if (remounts.get(getPuck) === saved) remounts.delete(getPuck);
        });
      }
      unregister?.();
      view.destroy();
      editor.current = null;
    };
  }, [Tag, firstNameEnabled, getPuck, id, schema]);

  useEffect(() => {
    const view = editor.current;
    if (!selected && view && !view.hasFocus() && !view.state.selection.empty) {
      view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(0))));
    }
  }, [selected]);

  // Undo, redo and inspector changes arrive as external Puck updates. Don't
  // rebuild the editor or its selection when our own change comes back.
  useLayoutEffect(() => {
    if (initial.current === markup) return;
    initial.current = markup;
    const view = editor.current!;
    const doc = readDocument(markup, schema);
    if (doc.eq(view.state.doc)) return;
    const { anchor, head } = view.state.selection;
    const pos = (offset: number) => doc.resolve(Math.min(offset, doc.content.size));
    const selection = TextSelection.between(pos(anchor), pos(head));
    view.updateState(EditorState.create({ doc, selection, plugins: view.state.plugins }));
    setSelection({ view, state: view.state });
  }, [markup, schema]);

  const firstNameRange = firstNameEnabled && !firstNameScope.added && selection
    ? firstNameSelection(selection.state) : null;

  function closeFirstName() {
    setFirstName(null);
    if (firstName && !firstName.view.isDestroyed) firstName.view.focus();
  }

  function applyFirstName(fallback: string | null) {
    if (!firstName) return;
    const { view, doc, field } = firstName;
    const api = getPuck();
    const item = api.getItemById(id);
    if (view.isDestroyed || !view.state.doc.eq(doc) || !item || !api.getPermissions({ item }).edit || !firstNameEnabled) {
      closeFirstName();
      return;
    }
    if ("pos" in field) {
      view.dispatch(editFirstName(view.state, field.pos, fallback));
    } else if (fallback !== null && !firstNameScope.added && !postHasFirstName(api.appState.data)) {
      view.dispatch(addFirstName(view.state, field, id, fallback));
    }
    closeFirstName();
  }

  return (
    <>
      <Tag
        ref={(node) => {
          mount.current = node;
        }}
        className={className}
        style={style}
      />
      {selected && selection && !selection.view.isDestroyed && !link && !firstName && (
        <FormattingToolbar
          id={id}
          view={selection.view}
          onFirstName={firstNameRange ? () => setFirstName({
            view: selection.view, doc: selection.state.doc, anchor: selection.view.dom, field: firstNameRange,
          }) : undefined}
          onLink={() => {
            const range = linkRange(selection.state);
            setLink({
              view: selection.view,
              range: selection.state.selection.empty && !range.href && selection.state.doc.textContent.length
                ? { from: 0, to: selection.state.doc.content.size, href: "" }
                : range,
            });
          }}
        />
      )}
      {link && <LinkDialog {...link} id={id} onClose={() => setLink(null)} />}
      {firstName && !firstName.view.isDestroyed && firstNameEnabled && (
        <FirstNamePicker anchor={firstName.anchor}
          fallback={"fallback" in firstName.field ? firstName.field.fallback : FIRST_NAME_FALLBACK}
          onClose={closeFirstName} onSave={applyFirstName} onRemove={() => applyFirstName(null)} />
      )}
    </>
  );
}
