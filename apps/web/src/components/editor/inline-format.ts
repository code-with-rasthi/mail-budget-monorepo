import { Fragment, Schema, Slice, type MarkSpec, type Node as ProseNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { contentUrl } from "../../content/render.ts";
import { INLINE_TYPOGRAPHY, inlineTypographyStyle, inlineTypographyValue, type InlineTypography } from "../../puck/shared/inline-typography.ts";
import { FIRST_NAME_TAG, firstNameFallback, firstNameOwner } from "../../puck/shared/first-name.ts";

function mark(tag: string, ...aliases: string[]): MarkSpec {
  return {
    parseDOM: [tag, ...aliases].map((tag) => ({ tag })),
    toDOM: () => [tag, 0],
  };
}

// The block owns its heading level. An inline document can't introduce a
// paragraph or another heading inside it, even when pasting rich text.
function schema(inline: boolean) {
  return new Schema({
    nodes: {
      doc: { content: inline ? "inline*" : "block+" },
      text: { group: "inline" },
      first_name: {
        group: "inline",
        inline: true,
        atom: true,
        content: "text*",
        marks: "_",
        attrs: { owner: {}, fallback: {} },
        parseDOM: [{
          tag: `${FIRST_NAME_TAG}[data-owner][data-fallback]`,
          getAttrs: (element) => ({
            owner: element.getAttribute("data-owner"),
            fallback: firstNameFallback(element.getAttribute("data-fallback")),
          }),
        }],
        toDOM: (node) => [FIRST_NAME_TAG, { "data-owner": node.attrs.owner, "data-fallback": node.attrs.fallback }, 0],
      },
      hard_break: {
        inline: true,
        group: "inline",
        selectable: false,
        parseDOM: [{ tag: "br" }],
        toDOM: () => ["br"],
      },
      paragraph: {
        group: "block",
        content: "inline*",
        parseDOM: [{ tag: "p" }],
        toDOM: () => ["p", 0],
      },
      blockquote: {
        group: "block",
        content: "block+",
        parseDOM: [{ tag: "blockquote" }],
        toDOM: () => ["blockquote", 0],
      },
      bullet_list: {
        group: "block",
        content: "list_item+",
        parseDOM: [{ tag: "ul" }],
        toDOM: () => ["ul", 0],
      },
      ordered_list: {
        group: "block",
        content: "list_item+",
        parseDOM: [{ tag: "ol" }],
        toDOM: () => ["ol", 0],
      },
      list_item: {
        content: "paragraph block*",
        parseDOM: [{ tag: "li" }],
        toDOM: () => ["li", 0],
      },
    },
    marks: {
      link: {
        attrs: { href: {} },
        inclusive: false,
        parseDOM: [
          {
            tag: "a[href]",
            getAttrs: (node) => {
              const href = contentUrl(node.getAttribute("href"), { web: true });
              return href ? { href } : false;
            },
          },
        ],
        toDOM: (link) => ["a", { href: link.attrs.href }, 0],
      },
      bold: mark("strong", "b"),
      italic: mark("em", "i"),
      underline: mark("u"),
      strike: mark("s", "strike", "del"),
      code: mark("code"),
      ...Object.fromEntries(INLINE_TYPOGRAPHY.map((kind) => [`text-${kind}`, {
        attrs: { value: {} },
        parseDOM: [{
          tag: `span[data-budgetly-${kind}]`,
          getAttrs: (node: HTMLElement) => {
            const value = inlineTypographyValue(kind, node.getAttribute(`data-budgetly-${kind}`));
            return value ? { value } : false;
          },
        }],
        toDOM: (mark) => ["span", {
          [`data-budgetly-${kind}`]: mark.attrs.value,
          style: inlineTypographyStyle(kind, mark.attrs.value, { canvas: true }),
        }, 0],
      } satisfies MarkSpec])),
    },
  });
}

export const inlineSchema = schema(true);
export const richSchema = schema(false);
export const inlineStyles = ["bold", "italic", "underline", "strike"] as const;
export type InlineStyle = (typeof inlineStyles)[number];

export function formattingRange(state: EditorState) {
  return state.selection.empty ? { from: 0, to: state.doc.content.size } : state.selection;
}

export function selectedMarks({ doc, selection }: EditorState, range: { from: number; to: number } = selection) {
  const { from, to } = range;
  let active: ProseNode["marks"] | undefined;
  doc.nodesBetween(from, to, (node) => {
    if (!node.isText) return;
    active = active ? active.filter((mark) => mark.isInSet(node.marks)) : node.marks;
  });
  return active ?? [];
}

export function firstNameSelection({ doc, selection }: EditorState) {
  const { from, to, $from, $to } = selection;
  if (selection.empty || !$from.sameParent($to) || !doc.textBetween(from, to).trim()) return null;
  const content = doc.slice(from, to).content;
  let onlyText = true;
  content.forEach((child) => { if (!child.isText) onlyText = false; });
  return onlyText ? { from, to } : null;
}

export function addFirstName(state: EditorState, range: { from: number; to: number }, blockId: string, fallback: string) {
  const original = state.doc.slice(range.from, range.to).content;
  const marks = selectedMarks(state, range).filter(({ type }) => type !== state.schema.marks.link);
  const field = state.schema.nodes.first_name.createChecked({
    owner: firstNameOwner(blockId), fallback: firstNameFallback(fallback),
  }, original, marks);
  return state.tr.replaceWith(range.from, range.to, field);
}

export function editFirstName(state: EditorState, pos: number, fallback: string | null) {
  const field = state.doc.nodeAt(pos);
  if (field?.type !== state.schema.nodes.first_name) return state.tr;
  return fallback === null
    ? state.tr.replaceWith(pos, pos + field.nodeSize, field.content)
    : state.tr.setNodeMarkup(pos, undefined, { ...field.attrs, fallback: firstNameFallback(fallback) });
}

export function pasteWithoutFirstName(slice: Slice) {
  function unwrap(fragment: Fragment) {
    const children: ProseNode[] = [];
    fragment.forEach((child) => {
      if (child.type.name === "first_name") child.content.forEach((text) => children.push(text));
      else children.push(child.isLeaf ? child : child.copy(unwrap(child.content)));
    });
    return Fragment.fromArray(children);
  }
  const content = unwrap(slice.content);
  const open = Slice.maxOpen(content);
  return new Slice(content, Math.min(slice.openStart, open.openStart), Math.min(slice.openEnd, open.openEnd));
}

export function formatSelection(state: EditorState, style: InlineStyle | "clear", range = formattingRange(state)) {
  const { from, to } = range;
  const tr = state.tr;
  if (style === "clear") {
    for (const type of Object.values(state.schema.marks)) {
      if (type !== state.schema.marks.link) tr.removeMark(from, to, type);
    }
    return tr;
  }
  const type = state.schema.marks[style];
  return type.isInSet(selectedMarks(state, range))
    ? tr.removeMark(from, to, type)
    : tr.addMark(from, to, type.create());
}

export function typographySelection(state: EditorState, kind: InlineTypography, value: string) {
  const valid = inlineTypographyValue(kind, value);
  if (!valid) return state.tr;
  const { from, to } = formattingRange(state);
  const type = state.schema.marks[`text-${kind}`];
  return state.tr.removeMark(from, to, type).addMark(from, to, type.create({ value: valid }));
}

export function inheritedEmphasis(state: EditorState, style: "bold" | "italic", inherited: boolean) {
  const { from, to } = formattingRange(state);
  const mark = state.schema.marks[style];
  const override = state.schema.marks[style === "bold" ? "text-weight" : "text-slant"];
  const enabled = style === "bold" ? "700" : "italic";
  let hasText = false;
  let active = true;
  state.doc.nodesBetween(from, to, (node) => {
    if (!node.isText) return;
    hasText = true;
    const explicit = override.isInSet(node.marks);
    if (explicit ? explicit.attrs.value !== enabled : !inherited && !mark.isInSet(node.marks)) active = false;
  });
  return hasText ? active : inherited;
}

export function toggleInheritedEmphasis(state: EditorState, style: "bold" | "italic", inherited: boolean) {
  const { from, to } = formattingRange(state);
  const mark = state.schema.marks[style];
  const override = state.schema.marks[style === "bold" ? "text-weight" : "text-slant"];
  const next = !inheritedEmphasis(state, style, inherited);
  const tr = state.tr.removeMark(from, to, mark).removeMark(from, to, override);
  if (next !== inherited) {
    tr.addMark(from, to, next ? mark.create() : override.create({ value: style === "bold" ? "400" : "normal" }));
  }
  return tr;
}

// Ctrl+K with a caret edits the whole link (including differently styled
// runs), or the current word. Explicit selections always take precedence.
export function linkRange(state: EditorState) {
  const { from, to, $from, empty } = state.selection;
  const link = state.schema.marks.link;
  if (!empty)
    return { from, to, href: String(link.isInSet(selectedMarks(state))?.attrs.href ?? "") };
  const parent = $from.parent;
  const offset = $from.parentOffset;
  const after = parent.childAfter(offset);
  const before = parent.childBefore(offset);
  const child = after.node && link.isInSet(after.node.marks) ? after : before;
  const mark = child.node && link.isInSet(child.node.marks);
  if (child.node && mark) {
    let start = $from.start() + child.offset;
    let end = start + child.node.nodeSize;
    for (let i = child.index - 1; i >= 0 && mark.isInSet(parent.child(i).marks); i--)
      start -= parent.child(i).nodeSize;
    for (let i = child.index + 1; i < parent.childCount && mark.isInSet(parent.child(i).marks); i++)
      end += parent.child(i).nodeSize;
    return { from: start, to: end, href: String(mark.attrs.href) };
  }
  const text = parent.textBetween(0, parent.content.size, "", " ");
  const left = text.slice(0, offset).match(/\S+$/u)?.[0] ?? "";
  const right = text.slice(offset).match(/^\S+/u)?.[0] ?? "";
  return { from: from - left.length, to: to + right.length, href: "" };
}
