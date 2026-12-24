import test from "node:test";
import assert from "node:assert/strict";
import { AllSelection, EditorState, TextSelection } from "@tiptap/pm/state";
import {
  inlineSchema,
  richSchema,
  formatSelection,
  linkRange,
  selectedMarks,
  typographySelection,
  inheritedEmphasis,
  toggleInheritedEmphasis,
  firstNameSelection,
  addFirstName,
  editFirstName,
  pasteWithoutFirstName,
} from "./inline-format.ts";

test("first name replaces a text selection and removal restores its original formatting", () => {
  const { marks } = inlineSchema;
  const doc = inlineSchema.node("doc", null, [
    inlineSchema.text("Hello "),
    inlineSchema.text("dear ", [marks.bold.create()]),
    inlineSchema.text("reader", [marks.italic.create()]),
    inlineSchema.text("!"),
  ]);
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, 6, 17) });
  const selection = firstNameSelection(state);
  assert.deepEqual(selection, { from: 6, to: 17 });
  state = state.apply(addFirstName(state, selection, "greeting", " friend "));
  const field = state.doc.nodeAt(6);
  assert.equal(field.type.name, "first_name");
  assert.deepEqual({ ...field.attrs }, { owner: "greeting", fallback: "friend" });
  assert.equal(field.textContent, "dear reader");
  const copied = state.doc.slice(6, 6 + field.nodeSize);
  assert.deepEqual(pasteWithoutFirstName(copied).content.toJSON(), field.content.toJSON());
  state = state.apply(editFirstName(state, 6, ""));
  assert.equal(state.doc.nodeAt(6).attrs.fallback, "there");
  state = state.apply(editFirstName(state, 6, null));
  assert.ok(state.doc.eq(doc));
});

test("formatting and clearing part of a link keeps its URL, wording and backward selection", () => {
  const { marks } = inlineSchema;
  const link = marks.link.create({ href: "/story" });
  const doc = inlineSchema.node("doc", null, [
    inlineSchema.text("one ", [link, marks.bold.create()]),
    inlineSchema.text("two", [link, marks.italic.create()]),
    inlineSchema.text(" three"),
  ]);
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, 7, 4) });
  assert.deepEqual(linkRange(state), { from: 4, to: 7, href: "/story" });
  state = state.apply(formatSelection(state, "underline"));
  assert.deepEqual(
    selectedMarks(state).map((m) => m.type.name),
    ["link", "italic", "underline"],
  );
  state = state.apply(formatSelection(state, "clear"));
  assert.deepEqual(selectedMarks(state), [link]);
  assert.equal(state.selection.anchor, 7);
  assert.equal(state.selection.head, 4);
  assert.equal(state.doc.textContent, "one two three");
  assert.ok(state.doc.rangeHasMark(0, 3, marks.bold));
  assert.equal(state.doc.rangeHasMark(7, 13, marks.link), false);
  const caret = TextSelection.create(state.doc, 6);
  assert.deepEqual(linkRange(state.apply(state.tr.setSelection(caret))), {
    from: 0,
    to: 7,
    href: "/story",
  });
});

test("a mixed full-block selection applies a style to every paragraph and toggles it off", () => {
  const { marks } = richSchema;
  const paragraph = (text, styles) =>
    richSchema.node("paragraph", null, [richSchema.text(text, styles)]);
  const doc = richSchema.node("doc", null, [
    paragraph("Already styled", [marks.strike.create()]),
    paragraph("Plain"),
  ]);
  let state = EditorState.create({ doc, selection: new AllSelection(doc) });
  assert.deepEqual(selectedMarks(state), []);
  state = state.apply(formatSelection(state, "strike"));
  assert.ok(marks.strike.isInSet(selectedMarks(state)));
  state = state.apply(formatSelection(state, "strike"));
  assert.equal(state.doc.rangeHasMark(0, state.doc.content.size, marks.strike), false);
  assert.equal(state.doc.childCount, 2);
  assert.equal(state.doc.textContent, doc.textContent);
});

test("toolbar typography changes only the selected words and preserves links and selection direction", () => {
  const { marks } = inlineSchema;
  const link = marks.link.create({ href: "/story" });
  const doc = inlineSchema.node("doc", null, [inlineSchema.text("one two three", [link])]);
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, 7, 4) });
  state = state.apply(typographySelection(state, "font", "Georgia"));
  state = state.apply(typographySelection(state, "size", "24px"));
  state = state.apply(typographySelection(state, "color", "#2370D5FF"));
  assert.equal(state.doc.textContent, doc.textContent);
  assert.equal(state.selection.anchor, 7);
  assert.equal(state.selection.head, 4);
  assert.equal(marks["text-font"].isInSet(selectedMarks(state)).attrs.value, "Georgia");
  assert.equal(marks["text-size"].isInSet(selectedMarks(state)).attrs.value, "24px");
  assert.equal(marks["text-color"].isInSet(selectedMarks(state)).attrs.value, "#2370D5FF");
  assert.equal(state.doc.rangeHasMark(0, 3, marks["text-color"]), false);
  assert.equal(state.doc.rangeHasMark(8, 13, marks["text-size"]), false);
  assert.deepEqual(marks.link.isInSet(selectedMarks(state)), link);
  const cleared = state.apply(formatSelection(state, "clear"));
  assert.deepEqual(selectedMarks(cleared), [link]);
});

test("toolbar emphasis works with no word selection and can unbold an inherited heading", () => {
  const { marks } = inlineSchema;
  const doc = inlineSchema.node("doc", null, [inlineSchema.text("A heading")]);
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, 1) });
  state = state.apply(formatSelection(state, "underline"));
  assert.ok(state.doc.rangeHasMark(0, doc.content.size, marks.underline));
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2, 9)));
  assert.equal(inheritedEmphasis(state, "bold", true), true);
  state = state.apply(toggleInheritedEmphasis(state, "bold", true));
  assert.equal(inheritedEmphasis(state, "bold", true), false);
  assert.equal(marks["text-weight"].isInSet(selectedMarks(state)).attrs.value, "400");
  state = state.apply(toggleInheritedEmphasis(state, "bold", true));
  assert.equal(inheritedEmphasis(state, "bold", true), true);
  assert.equal(state.doc.rangeHasMark(0, doc.content.size, marks["text-weight"]), false);
});
