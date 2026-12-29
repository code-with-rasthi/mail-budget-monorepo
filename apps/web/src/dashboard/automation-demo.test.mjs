import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as demo from "./automation-demo.ts";
import { emailPeek } from "./automation-emails.ts";
import { findStarter, startChoices, starters } from "./automation-starters.ts";
import { emailSteps, findStep, insertStep, newStep, orderedSteps, updateStep } from "./automation-workflow.ts";
import { findIssues, journeyLength } from "./automation-words.ts";

const store = new Map();
globalThis.localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => void store.set(key, value),
  removeItem: (key) => void store.delete(key),
};
const pub = "publication";
beforeEach(() => store.clear());
test("the list starts with the sample rows and totals that add up", () => {
  const { items, summary } = demo.list(pub);
  assert.deepEqual(items.map(({ name, state, emailCount, metrics }) => [name, state, emailCount, metrics.inside]), [
    ["Welcome new readers", "ON", 3, 86], ["Win back quiet readers", "ON", 2, 214], ["Thank new paid readers", "ON", 1, 0],
    ["Celebrate one year", "OFF", 1, 0], ["Send a free gift", "DRAFT", 1, 0], ["Send the city guide", "OFF", 1, 0],
  ]);
  assert.deepEqual(summary, { sent: 1284, sentChange: 212, opened: 61, openedChange: 4, newsletterOpened: 48.6, insideNow: 300 });
});

test("every ready-made goal opens its own steps and emails", () => {
  const lengths = starters.map(({ key }) => journeyLength(demo.create(pub, "Noma", { starterKey: key }).graph));
  assert.deepEqual(lengths, [
    "3 emails in 5 days", "1 email, right away", "2 emails in 7 days", "2 emails in 4 days", "1 email, right away", "1 email, on the day",
  ]);
  for (const { key, name } of starters) {
    const made = demo.create(pub, "Noma", { starterKey: key });
    assert.equal(made.name, name);
    assert.deepEqual(made.graph.trigger, findStarter(key).graph.trigger);
    assert.ok(emailSteps(made.graph).every((step) => step.emailRevisionId === made.emails[step.id].emailRevisionId));
    const problems = findIssues(made.graph, made.emails).map(({ code }) => code);
    assert.deepEqual(problems, key === "send-free-gift" ? ["form_required"] : [], key);
  }
  assert.equal(demo.create(pub, "Noma", { starterKey: "welcome-new-readers" }).emails.email_1.subject, "Welcome to Noma");
});

test("an automation from scratch keeps the start that was picked, and gets that start's email", () => {
  for (const { type, trigger, first } of startChoices) {
    let made = demo.create(pub, "Noma", { trigger });
    assert.deepEqual([made.graph.trigger, made.graph.steps], [trigger, []]);
    const at = { after: null, path: "next" };
    made = demo.saveDraft(pub, made.id, made.revision, insertStep(made.graph, at, newStep(made.graph, "EMAIL", at)));
    made = demo.copyEmail(pub, "Noma", made.id, "email_1", made.revision, { type: "STARTER", id: type });
    assert.ok(made.emails.email_1.subject, first.email);
    assert.equal(emailSteps(made.graph).length, 1);
  }
});

test("an edit of an older revision is refused", () => {
  const made = demo.create(pub, "Noma", { starterKey: "welcome-new-readers" });
  const saved = demo.saveEmail(pub, made.id, "email_3", made.revision, { subject: "New", preheader: "Words" });
  assert.deepEqual([saved.emails.email_3.subject, saved.emails.email_3.design.email.root.props.subject], ["New", "New"]);
  assert.notEqual(saved.emails.email_3.emailRevisionId, made.emails.email_3.emailRevisionId);
  assert.throws(() => demo.rename(pub, made.id, made.revision, "Late"), /changed since you opened it/);
  assert.equal(emailPeek(saved.emails.email_1.design).button, "Read our best story");
});

test("deleting changes the totals, and undo brings everything back", () => {
  demo.setDeleted(pub, "sample-welcome", true);
  assert.equal(demo.list(pub).summary.insideNow, 214);
  assert.throws(() => demo.get(pub, "sample-welcome"), /not found/);
  demo.setDeleted(pub, "sample-welcome", false);
  assert.equal(demo.list(pub).summary.insideNow, 300);
  assert.equal(demo.list(pub).items[0].id, "sample-welcome");
  const copied = demo.copy(pub, "sample-welcome");
  assert.deepEqual([copied.name, copied.state, copied.metrics.inside], ["Copy of Welcome new readers", "DRAFT", 0]);
});

test("a changed wait is kept with the automation", () => {
  const made = demo.create(pub, "Noma", { starterKey: "welcome-new-readers" });
  const wait = findStep(made.graph, "wait_1");
  demo.saveDraft(pub, made.id, made.revision, updateStep(made.graph, { ...wait, amount: 4 }));
  assert.equal(findStep(demo.get(pub, made.id).graph, "wait_1").amount, 4);
  assert.equal(orderedSteps(demo.get(pub, made.id).graph).length, 5);
});
