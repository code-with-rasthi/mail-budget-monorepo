import test from "node:test";
import assert from "node:assert/strict";
import { previewSubscriberImport, sampleImport } from "./operations.ts";
import { createDashboardState } from "./data.ts";

test("subscriber imports normalize addresses and reject existing and within-file duplicates", () => {
  const existing = [{ email: " OlIvIa.RhYe@example.com " }];
  const input = [
    { name: " Maya ", email: " MAYA@EXAMPLE.COM " },
    { name: "Maya copy", email: "maya@example.com" },
    { name: "Olivia", email: "olivia.rhye@example.com" },
  ];
  const snapshot = structuredClone({ existing, input });
  const rows = previewSubscriberImport(input, existing);
  assert.deepEqual(
    rows.map((row) => row.result),
    ["Ready", "Duplicate", "Duplicate"],
  );
  assert.equal(rows[0].email, "maya@example.com");
  assert.equal(rows[0].name, "Maya");
  assert.deepEqual({ existing, input }, snapshot);
});
test("invalid names and addresses are skipped without reserving a valid address", () => {
  const rows = previewSubscriberImport(
    [
      { name: " ", email: "new@example.com" },
      { name: "New Reader", email: "new@example.com" },
      { name: "Invalid", email: "broken" },
    ],
    [],
  );
  assert.deepEqual(
    rows.map((row) => row.result),
    ["Invalid", "Ready", "Invalid"],
  );
});
test("import duplicate checks are scoped to the supplied publication audience", () => {
  const state = createDashboardState();
  const scoped = state.subscribers.filter((s) => s.publicationId === state.selectedId);
  assert.equal(
    previewSubscriberImport(sampleImport, scoped).filter((r) => r.result === "Ready").length,
    3,
  );
  const isolated = previewSubscriberImport(
    [{ name: "Only elsewhere", email: "elsewhere@example.com" }],
    scoped,
  );
  assert.equal(isolated[0].result, "Ready");
});
test("fixtures have unique IDs and valid publication/template relationships", () => {
  const state = createDashboardState();
  for (const collection of [
    state.publications,
    state.posts,
    state.subscribers,
    state.assets,
    state.templates,
    state.domains,
    state.members,
  ])
    assert.equal(new Set(collection.map((item) => item.id)).size, collection.length);
  for (const item of [
    ...state.posts,
    ...state.subscribers,
    ...state.assets,
    ...state.domains,
    ...state.members,
  ])
    assert.ok(state.publications.some((p) => p.id === item.publicationId));
  for (const pub of state.publications) {
    for (const id of [state.selectedWeb[pub.id], state.selectedEmail[pub.id]])
      assert.ok(
        state.templates.some(
          (t) => t.id === id && (t.publicationId === null || t.publicationId === pub.id),
        ),
      );
    assert.equal(
      state.members.filter((m) => m.publicationId === pub.id && m.role === "Owner").length,
      1,
    );
  }
  assert.equal(state.subscribers.filter((s) => s.publicationId === state.selectedId).length, 12480);
  assert.equal(state.subscribers.filter((s) => s.publicationId === "studio-notes").length, 240);
  assert.ok(state.subscribers.every((s) => s.joined <= "2026-12-09"));
});
