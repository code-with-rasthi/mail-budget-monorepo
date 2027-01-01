import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as samples from "./automation-demo.ts";
import * as runs from "./automation-demo-runs.ts";

const demo = { ...samples, ...runs };
const store = new Map();
globalThis.localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => void store.set(key, value),
  removeItem: (key) => void store.delete(key),
};
const pub = "publication";
beforeEach(() => store.clear());
const row = (id) => demo.list(pub).items.find((item) => item.id === id);
const turnOn = (automation, input = {}) => demo.activate(pub, automation.id, {
  expectedRevision: automation.revision, confirmationId: "", audience: "FUTURE", welcomePolicy: null, ...input,
});

test("turning on can take the last 30 days, and can replace the older welcome email", () => {
  const made = demo.create(pub, "Noma", { starterKey: "welcome-new-readers" });
  const check = demo.preflight(pub, made.id);
  assert.deepEqual([check.issues, check.emails, check.links, check.affectedReaders], [[], 3, 6, { future: 410, last30Days: 412, notWelcomed: null }]);
  assert.deepEqual([check.welcomeEmailOn, check.otherSignupAutomations], [true, ["Welcome new readers"]]);
  const on = turnOn(made, { audience: "INCLUDE_LAST_30_DAYS", welcomePolicy: "REPLACE" });
  assert.deepEqual([on.state, on.metrics.inside, on.hasUnpublishedChanges], ["ON", 412, false]);
  assert.equal(demo.preflight(pub, made.id).welcomeEmailOn, false);
  assert.deepEqual(demo.results(pub, made.id).emails.map(({ got }) => got), [412, 0, 0]);
});

test("a new automation has no results until a reader is inside", () => {
  const made = demo.create(pub, "Noma", { starterKey: "thank-new-paid-readers" });
  turnOn(made);
  assert.equal(demo.results(pub, made.id), null);
});

test("problems and a lost connection stop it from turning on", () => {
  const gift = demo.get(pub, "sample-gift");
  assert.throws(() => turnOn(gift), /Pick the form/);
  const made = demo.create(pub, "Noma", { starterKey: "welcome-new-readers" });
  demo.setScenario(pub, "no-address");
  assert.throws(() => turnOn(made), /mailing address/);
  demo.setScenario(pub, "connection-lost");
  assert.throws(() => turnOn(made), /lost the connection/);
  assert.equal(row(made.id).state, "DRAFT");
  assert.equal(turnOn(made).state, "ON");
});

test("a change stays a draft until it is saved for readers, and can be undone", () => {
  let live = demo.get(pub, "sample-welcome");
  live = demo.saveEmail(pub, live.id, "email_3", live.revision, { subject: "Pick your favourites", preheader: "One click" });
  assert.equal(live.hasUnpublishedChanges, true);
  assert.equal(live.live.emails.email_3.subject, "What do you like to read?");
  live = demo.publishChanges(pub, live.id, live.revision, "EVERYONE");
  assert.deepEqual([live.live.emails.email_3.subject, live.hasUnpublishedChanges, live.metrics.inside], ["Pick your favourites", false, 86]);
  live = demo.undoPublish(pub, live.id);
  assert.deepEqual([live.emails.email_3.subject, live.live.emails.email_3.subject], ["What do you like to read?", "What do you like to read?"]);
});

test("turning off lets the readers inside finish, or stops them", () => {
  const finishing = demo.turnOff(pub, "sample-welcome", "FINISH");
  assert.deepEqual([finishing.state, finishing.drainMode, finishing.metrics.inside], ["OFF", "FINISH", 86]);
  assert.ok(finishing.drainsUntil);
  const stopped = demo.turnOff(pub, "sample-win-back", "STOP");
  assert.deepEqual([stopped.drainMode, stopped.drainsUntil, stopped.metrics.inside], ["STOP", null, 0]);
});

test("readers can be sent on, taken out and added", () => {
  const id = "sample-welcome";
  const [first, second] = demo.readers(pub, id);
  assert.equal(demo.sendNextNow(pub, id, first.id), "Email 2");
  assert.equal(demo.readers(pub, id)[0].next.stepId, "email_3");
  demo.sendNextNow(pub, id, first.id);
  assert.equal(demo.results(pub, id).finished, 2941);
  demo.takeOutReader(pub, id, second.id);
  assert.equal(row(id).metrics.inside, 84);

  const segment = { segmentId: "segment-instagram" };
  assert.deepEqual(demo.previewAddReaders(pub, id, segment), { count: 272, skipped: [{ reason: "already_enrolled", count: 48 }], warnings: [], selection: null });
  assert.equal(demo.addReaders(pub, id, segment), 272);
  assert.equal(row(id).metrics.inside, 356);
  assert.equal(demo.previewAddReaders(pub, id, segment).count, 0);

  const [found] = demo.searchReaders(pub, second.email);
  assert.equal(found.id, second.id);
  // Who was taken out stays out.
  assert.equal(demo.previewAddReaders(pub, id, { readerId: found.id }).count, 0);
  const other = demo.searchReaders(pub, "nov").find((reader) => !demo.readers(pub, id).some((inside) => inside.id === reader.id));
  assert.equal(demo.addReaders(pub, id, { readerId: other.id }), 1);
  assert.equal(row(id).metrics.inside, 357);
  assert.equal(demo.addReaders(pub, id, { readerId: other.id }), 0);
  assert.deepEqual([demo.readersPage(pub, id, "", 2).items.length, demo.readersPage(pub, id, "", 2).more], [50, true]);
  assert.ok(demo.readersPage(pub, id, other.email, 1).items.some((reader) => reader.id === other.id));
});

test("a test with real waits sends only the first email now", () => {
  const made = demo.create(pub, "Noma", { starterKey: "welcome-new-readers" });
  assert.deepEqual(demo.sendTest(pub, made.id, { to: [], timing: "NOW" }), { sentNow: 3, later: 0 });
  assert.deepEqual(demo.sendTest(pub, made.id, { to: [], timing: "REAL_WAITS" }), { sentNow: 1, later: 2 });
});
