import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { api, ApiError } from "../lib/api.ts";
import * as live from "./automation-live.ts";
import { toAddPreview, toApiGraph, toPreflight, toResults, toTest, undoWords, whyPaused, withNewestEmails } from "./automation-mapping.ts";
import { command, isGone, isVersionConflict } from "./automation-requests.ts";
import { findStarter } from "./automation-starters.ts";
import { canUndo, keepUndo, pendingUndo, watchUndo } from "./automation-undo.ts";
import { blankGraph, uniqueId } from "./automation-workflow.ts";

let calls = [];
let answers = [];
beforeEach(() => { calls = []; answers = []; });
globalThis.fetch = async (url, { method, headers, body }) => {
  const path = url.replace(/^.*\/v1\/publications\/pub\/automations/, "");
  calls.push({ path, method, headers, body: body && JSON.parse(body) });
  const next = answers.length > 1 ? answers.shift() : answers[0];
  const answer = typeof next === "function" ? next(path, method) : next;
  if (answer instanceof Error) throw answer;
  const [status, data] = answer;
  return new Response(JSON.stringify(data), { status });
};

const design = (subject) => ({ name: subject, body: { root: {}, content: [] }, email: { root: { props: { subject } }, content: [] } });
const email = (stepId, id, revision = 1) => ({ stepId, revision, emailRevisionId: id, subject: "S " + id, preheader: "P", design: design(id) });
const graph = {
  ...blankGraph({ type: "SIGNUP" }), first: "email_1",
  steps: [
    { id: "email_1", type: "EMAIL", emailRevisionId: "r1", next: "wait_1" },
    { id: "wait_1", type: "WAIT", amount: 2, unit: "DAY", localTime: "09:00", useReaderTimezone: true, next: "email_2" },
    { id: "email_2", type: "EMAIL", emailRevisionId: "r2", next: "end_1" },
    { id: "end_1", type: "END", stopsEmails: true },
  ],
};
const answer = (over = {}) => ({
  id: "a1", name: "Welcome", state: "DRAFT", revision: 5, hasUnpublishedChanges: true, offReason: null, lastForm: null, drainMode: null,
  firstActivatedAt: null, graph: toApiGraph(graph), emails: [], metrics: { inside: null, completed: null }, allowedCommands: [], ...over,
});
const open = async () => {
  answers = [(path) => [200, path.includes("/emails/email_1") ? email("email_1", "r1") : path.includes("/emails/email_2") ? email("email_2", "r2") : answer()]];
  const automation = await live.get("pub", "a1");
  calls = [];
  return automation;
};

test("the API client sends extra headers and keeps the details of a problem", async () => {
  answers = [[409, { code: "version_conflict", message: "Changed", details: { currentRevision: 13, current: { a: 1 } } }]];
  await assert.rejects(api("/publications/pub/automations", { method: "PUT", body: {}, headers: { "If-Match": '"12"' } }), (problem) => {
    assert.ok(problem instanceof ApiError);
    assert.deepEqual(problem.details, { currentRevision: 13, current: { a: 1 } });
    assert.deepEqual(problem.current, { a: 1 });
    return isVersionConflict(problem);
  });
  assert.deepEqual(calls[0].headers, { "Content-Type": "application/json", "If-Match": '"12"' });
});

test("a busy or lost answer is asked again with the same key, and each click has its own", async () => {
  answers = [[409, { code: "busy", message: "Busy" }], new TypeError("lost"), [201, { id: "new" }]];
  assert.deepEqual(await command("/publications/pub/automations", { name: "A" }, [0, 0]), { id: "new" });
  await command("/publications/pub/automations", { name: "A" }, [0, 0]);
  const keys = calls.map((call) => call.headers["Idempotency-Key"]);
  assert.equal(keys.length, 4);
  assert.equal(new Set(keys.slice(0, 3)).size, 1);
  assert.notEqual(keys[3], keys[0]);
});

test("another problem is not asked again, and busy stops after the last wait", async () => {
  answers = [[422, { code: "source_unavailable", message: "Gone" }]];
  await assert.rejects(command("/x", {}, [0, 0]), { code: "source_unavailable" });
  assert.equal(calls.length, 1);
  answers = [[409, { code: "busy", message: "Busy" }]];
  await assert.rejects(command("/x", {}, [0]), { code: "busy" });
  assert.equal(calls.length, 3);
});

test("the list reads every page and keeps what is not measured empty", async () => {
  const row = (id, metrics) => ({ ...answer({ id }), trigger: { type: "SIGNUP" }, emailCount: 2, metrics });
  const none = { inside: null, completed: null, openRate: null, needsAttention: null };
  const metrics = { sent: 0, sentDelta: -3, opened: null, openedDeltaPp: null, newsletterOpened: null, insideNow: 0 };
  answers = [
    [200, { items: [row("a", none)], nextCursor: "next page", summary: { metrics } }],
    [200, { items: [row("b", { ...none, inside: 0, completed: 4, openRate: 51.2 })], nextCursor: null, summary: { metrics } }],
  ];
  const { items, summary } = await live.list("pub");
  assert.deepEqual(calls.map(({ path }) => path), ["?limit=100", "?limit=100&cursor=next%20page"]);
  assert.deepEqual(items.map((item) => item.metrics), [
    { inside: null, completed: null, openRate: null }, { inside: 0, completed: 4, openRate: 51.2 },
  ]);
  assert.deepEqual(summary, { sent: 0, sentChange: -3, opened: null, openedChange: null, newsletterOpened: null, insideNow: 0 });
});

test("opening loads each email's design, and names only for what the steps use", async () => {
  const automation = await open();
  assert.deepEqual(Object.keys(automation.emails), ["email_1", "email_2"]);
  assert.equal(automation.emails.email_2.design.name, "r2");
  assert.equal(automation.metrics.inside, null);

  const tagged = answer({ graph: { ...blankGraph({ type: "STARTS_PAYING", planId: "p1" }), first: "tag_1", steps: [{ id: "tag_1", type: "ADD_TAG", tagId: "t1", next: null }] } });
  answers = [(path) => path.includes("kind=tags") ? [200, { items: [{ id: "t1", name: "VIP" }], nextCursor: null }]
    : path.includes("kind=plans") ? [403, { code: "forbidden", message: "No" }] : [200, tagged]];
  assert.deepEqual((await live.get("pub", "a1")).names, { t1: "VIP" });
});

test("saving the steps leaves out what the API does not know, and does not load known emails again", async () => {
  const automation = await open();
  answers = [[200, answer({ revision: 6 })]];
  const saved = await live.saveDraft("pub", automation, graph);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.expectedRevision, 5);
  assert.deepEqual(calls[0].body.graph.steps[1], { id: "wait_1", type: "WAIT", amount: 2, unit: "DAY", localTime: "09:00", next: "email_2" });
  assert.deepEqual(calls[0].body.graph.steps[3], { id: "end_1", type: "END" });
  assert.equal(saved.revision, 6);
  assert.equal(saved.emails.email_1.design.name, "r1");
});

test("after an email is saved, the next save of the steps uses the new email and revision", async () => {
  const automation = await open();
  answers = [[200, email("email_1", "r9", 6)]];
  const saved = await live.saveEmail("pub", automation, "email_1", { subject: "New", preheader: "P" });
  assert.deepEqual(calls[0].body, { expectedRevision: 5, subject: "New", preheader: "P" });
  assert.equal(saved.revision, 6);
  answers = [[200, answer({ revision: 7, graph: toApiGraph(saved.graph) })]];
  await live.saveDraft("pub", saved, saved.graph);
  assert.equal(calls[1].body.expectedRevision, 6);
  assert.equal(calls[1].body.graph.steps[0].emailRevisionId, "r9");
});

test("a saved change counts as saved when an email cannot be loaded after it", async () => {
  const automation = await open();
  answers = [(path) => path.includes("/emails/") ? [500, { code: "error", message: "No" }]
    : [200, answer({ revision: 6, graph: { ...toApiGraph(graph), steps: toApiGraph(graph).steps.map((step) => (step.id === "email_2" ? { ...step, emailRevisionId: "r5" } : step)) } })]];
  for (const saved of [await live.saveDraft("pub", automation, graph), await live.rename("pub", automation, "New")]) {
    assert.equal(saved.revision, 6);
    assert.deepEqual(Object.keys(saved.emails), ["email_1"]);
  }
  await assert.rejects(live.get("pub", "a1"));
});

test("undoing a removal keeps newer words of the other emails", () => {
  const now = { graph: { ...graph, steps: [{ ...graph.steps[0], emailRevisionId: "r9" }] } };
  assert.deepEqual(withNewestEmails(graph, now).steps.flatMap((step) => step.emailRevisionId ?? []), ["r9", "r2"]);
});

test("a start from scratch is made first and gets its trigger after", async () => {
  answers = [[201, answer({ revision: 1 })], [200, answer({ revision: 2 })]];
  await live.create("pub", { trigger: { type: "QUIET", days: 30 } });
  assert.deepEqual(calls.map(({ method, path }) => [method, path]), [["POST", ""], ["PUT", "/a1/draft"]]);
  assert.deepEqual(calls[1].body.graph.trigger, { type: "QUIET", days: 30 });
  calls = [];
  answers = [[201, answer()]];
  await live.create("pub", { starterKey: "welcome-new-readers" });
  assert.deepEqual(calls.map(({ body }) => body), [{ name: findStarter("welcome-new-readers").name, starterKey: "welcome-new-readers" }]);
});

test("copying an email tells what differs, and the ready-made one has no made-up link", async () => {
  const automation = await open();
  const told = [];
  answers = [[201, { ...email("email_2", "r7", 6), notices: [{ code: "preview_text_shortened", message: "Cut" }] }]];
  await live.copyEmail("pub", "Noma", automation, "email_2", { type: "SENT_EMAIL", id: "s1", variant: "OPENING" }, (message) => told.push(message));
  assert.deepEqual(told, ["Cut"]);
  assert.deepEqual(calls[0].body, { expectedRevision: 5, source: { type: "SENT_EMAIL", id: "s1", variant: "OPENING" } });
  answers = [[200, email("email_2", "r8", 7)]];
  await live.copyEmail("pub", "Noma", automation, "email_2", { type: "STARTER", id: "QUIET" });
  assert.equal(calls[1].method, "PUT");
  const { content } = calls[1].body.design.body;
  assert.deepEqual(content.map(({ type }) => type), ["BodyHeading", "BodyText", "BodyButton"]);
  assert.equal(content[2].props.href, "");
});

test("the ids of new steps are allowed by the API and never come back", () => {
  const ids = Array.from({ length: 50 }, () => uniqueId("ADD_TAG"));
  assert.equal(new Set(ids).size, 50);
  for (const id of ids) assert.match(id, /^[a-zA-Z0-9_-]{1,64}$/);
});

const switches = (admissionEnabled, dispatchEnabled) => ({ goals: [], triggers: [], emailStarters: [], capabilities: { admissionEnabled, dispatchEnabled } });
const check = (over = {}) => ({
  revision: 5, ready: true, issues: [], warnings: [], emailCount: 2, estimatedMonthly: null,
  linkChecks: [
    { url: "https://a.example/x", syntax: "valid", internal: "valid", reachability: "unverified" },
    { url: "mailto:a@example.com", syntax: "valid", internal: null, reachability: null },
  ],
  affectedReaders: { future: 0, last30Days: 40, last30DaysNotWelcomed: 12 },
  conflicts: { welcomeEmail: { queuedToCancel: 2 }, otherSignupAutomations: [{ id: "x", name: "Other" }] }, confirmationId: "c1", ...over,
});

test("the check never says that a link works, and keeps what is not known empty", () => {
  const result = toPreflight(check({ warnings: [{ code: "paid", message: "Paid content" }] }), null);
  assert.equal(result.links, 0);
  assert.equal(result.uncheckedLinks, 1);
  assert.deepEqual(result.affectedReaders, { future: null, last30Days: 40, notWelcomed: 12 });
  assert.deepEqual([result.welcomeEmailOn, result.welcomeEmailsWaiting, result.otherSignupAutomations, result.warnings[0].message], [true, 2, ["Other"], "Paid content"]);
  assert.equal(toPreflight(check({ ready: false }), null).confirmationId, null);
});

test("nothing can be turned on while the server does not let readers in or does not send", async () => {
  assert.equal(whyPaused(switches(true, true)), null);
  const automation = await open();
  for (const off of [switches(false, true), switches(true, false)]) {
    calls = [];
    answers = [[200, off]];
    await assert.rejects(live.activate("pub", automation, { expectedRevision: 5, confirmationId: "c1", audience: "FUTURE", welcomePolicy: "REPLACE" }), /paused/);
    assert.deepEqual(calls.map(({ path }) => path), ["/catalog"]);
  }
});

test("turning on sends a welcome choice only when there is one, and follows earlier readers", async () => {
  const automation = await open();
  const input = { expectedRevision: 5, confirmationId: "c1", audience: "INCLUDE_LAST_30_DAYS" };
  answers = [(path) => path === "/catalog" ? [200, switches(true, true)] : [202, { ...answer({ state: "ON", revision: 6 }), batchId: "b1" }]];
  const on = await live.activate("pub", automation, { ...input, welcomePolicy: null });
  assert.deepEqual(calls[1].body, input);
  assert.deepEqual([on.state, on.revision, on.adding], ["ON", 6, "b1"]);
  await live.activate("pub", automation, { ...input, welcomePolicy: "BOTH" });
  assert.equal(calls[3].body.welcomePolicy, "BOTH");
  answers = [[200, { status: "PROCESSING", processed: 3, total: 9, enrolled: 2 }], [200, { status: "COMPLETED", processed: 9, total: 9 }]];
  assert.deepEqual(await live.operation("pub", "a1", "b1"), { done: false, failed: false, processed: 3, total: 9, added: 2 });
  assert.equal((await live.operation("pub", "a1", "b1")).done, true);
});

test("only a check that is out of date is done again", () => {
  assert.equal(live.needsNewCheck(new ApiError(409, "preflight_stale", "")), true);
  assert.equal(live.needsNewCheck(new ApiError(0, "network", "")), false);
  assert.equal(live.needsNewCheck(new Error("x")), false);
});

test("turning off can be undone with the token and revision of that answer", async () => {
  const automation = await open();
  answers = [[200, { ...answer({ state: "OFF", revision: 8, drainMode: "FINISH" }), insideCount: 5, estimatedLastDueAt: "2027-01-05T09:00:00.000Z", undo: { token: "t0k" } }]];
  const off = await live.turnOff("pub", { ...automation, revision: 7 }, "FINISH");
  assert.deepEqual(calls[0].body, { expectedRevision: 7, mode: "FINISH" });
  assert.deepEqual([off.drainsUntil, off.wasInside], ["2027-01-05T09:00:00.000Z", 5]);
  const told = [];
  answers = [[200, {
    ...answer({ state: "ON", revision: 9 }), undoneOperation: "TURN_OFF_FINISH",
    restored: { state: "ON", admissionReopened: true, activeRunsResumed: 5 }, notRestored: { consentChangedRuns: 1, endedDuringWindowRuns: 0 },
  }]];
  const back = await live.undoOpen("pub", off, off.undo, (words) => told.push(words));
  assert.deepEqual(calls[1].body, { expectedRevision: 8, token: "t0k" });
  assert.deepEqual([back.state, back.undo], ["ON", undefined]);
  assert.deepEqual(told, ["New readers get these emails again. 5 readers inside go on where they were. 1 reader does not go on, because they unsubscribed or cannot get email now. Who came in the meantime is not added."]);
});

const sentTo = (to, state, dueAt, failure = null) => ({ stepId: "email_1", subject: "Hello", to, dueAt, state, failure });
test("a test uses the newest revision and tells what happened to each email", async () => {
  const automation = await open();
  answers = [[202, { testRunId: "t1", messageCount: 4, estimatedLastSendAt: "2027-01-03T09:00:00.000Z" }]];
  assert.equal(await live.startTest("pub", { ...automation, revision: 7 }, { to: ["a@example.com"], timing: "REAL_WAITS" }), "t1");
  assert.deepEqual(calls[0].body, { expectedRevision: 7, to: ["a@example.com"], timing: "REAL_WAITS" });
  assert.ok(calls[0].headers["Idempotency-Key"]);
  const now = Date.parse("2027-01-01T09:00:00.000Z");
  const run = toTest({
    finished: false, startedAt: "2027-01-01T09:00:00.000Z", sent: 1,
    messages: [
      sentTo("a", "ACCEPTED", "2027-01-01T09:00:00.000Z"), sentTo("b", "SENDING", "2027-01-01T09:00:00.000Z"),
      sentTo("c", "QUEUED", "2027-01-03T09:00:00.000Z"), sentTo("d", "UNKNOWN", "2027-01-01T09:00:00.000Z", { code: "send_unknown", message: "We can’t tell" }),
      sentTo("e", "FAILED", "2027-01-01T09:00:00.000Z", { code: "cannot_render", message: "We couldn’t build this email." }),
    ],
  }, now);
  assert.deepEqual(run.messages.map(({ state, later, reason, canFix }) => [state, later, reason, canFix]), [
    ["SENT", false, null, false], ["WAITING", false, null, false], ["WAITING", true, null, false],
    ["UNKNOWN", false, "We can’t tell", false], ["NOT_SENT", false, "We couldn’t build this email.", true],
  ]);
});

test("a test that is refused gives the problems of its emails, or only a message", async () => {
  const automation = await open();
  const issue = { code: "subject_required", stepId: "email_1", path: "subject", message: "Add a subject" };
  const refused = async (status, body) => { answers = [[status, body]]; return live.startTest("pub", automation, { to: ["a@example.com"], timing: "NOW" }).catch((problem) => problem); };
  assert.deepEqual(live.testIssues(await refused(422, { code: "email_not_ready", message: "Not ready", details: { issues: [issue] } })), [issue]);
  const limited = await refused(429, { code: "too_many_tests", message: "You’ve sent a lot of test emails" });
  assert.deepEqual([live.testIssues(limited), limited.message], [[], "You’ve sent a lot of test emails"]);
  answers = [[404, { code: "test_not_found", message: "Test not found" }]];
  await assert.rejects(live.test("pub", "a1", "t1"), isGone);
});

test("deleting sends the revision in a header, and only its answer can bring it back", async () => {
  answers = [[200, { id: "a1", revision: 6, deletedAt: "2027-01-01T09:00:00.000Z", fencedRuns: 2, undo: { token: "t0k" } }]];
  const token = await live.remove("pub", { id: "a1", revision: 5 });
  assert.deepEqual([calls[0].method, calls[0].headers["If-Match"], calls[0].body], ["DELETE", '"5"', undefined]);
  assert.ok(calls[0].headers["Idempotency-Key"]);
  answers = [[200, {
    ...answer({ state: "OFF", revision: 7 }), undoneOperation: "DELETE",
    restored: { state: "OFF", admissionReopened: false, activeRunsResumed: 0 }, notRestored: { consentChangedRuns: 0, endedDuringWindowRuns: 0 },
  }]];
  assert.equal(await live.undo("pub", "a1", token), "It is in your list again, and still off.");
  assert.deepEqual(calls[1].body, { expectedRevision: 6, token: "t0k" });
});

test("another change, or the time, ends the undo", async () => {
  const pending = { publicationId: "pub", id: "a1", name: "Welcome", kind: "off", title: "Off", token: "t0k", revision: 6 };
  assert.equal(canUndo(pending, { id: "a1", revision: 6 }), true);
  assert.equal(canUndo(pending, { id: "a1", revision: 7 }), false);
  assert.equal(canUndo(pending, { id: "b", revision: 1 }), true);
  let told = 0;
  const stop = watchUndo(() => { told++; });
  keepUndo(pending, 5);
  assert.equal(pendingUndo(), pending);
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.deepEqual([pendingUndo(), told], [null, 2]);
  stop();
});

test("a change of an automation that is on is checked, published and undone", async () => {
  const automation = await open();
  const check = (scope) => ({
    ready: true, issues: [], warnings: [], emailCount: 2, linkChecks: [], affectedReaders: { last30Days: null, last30DaysNotWelcomed: null }, estimatedMonthly: null,
    conflicts: { welcomeEmail: null, otherSignupAutomations: [] }, confirmationId: "c1", changeScopes: { UNSENT_AND_NEW: scope },
  });
  assert.equal(toPreflight(check({ available: true, reason: null, impactedCount: 3 }), null).insideCanGet, 3);
  assert.equal(toPreflight(check({ available: false, reason: "structure_changed", impactedCount: 0 }), null).insideCanGet, null);
  answers = [(path) => [200, path === "/catalog" ? { capabilities: { admissionEnabled: true, dispatchEnabled: true } } : check({ available: true, reason: null, impactedCount: 3 })]];
  await live.preflight("pub", automation, "PUBLISH_CHANGES");
  assert.deepEqual(calls.find(({ method }) => method === "POST").body, { expectedRevision: 5, intent: "PUBLISH_CHANGES" });
  calls = [];
  answers = [[200, { ...answer({ state: "ON", revision: 6, hasUnpublishedChanges: false }), undo: { token: "t0k" } }]];
  const input = { expectedRevision: 5, confirmationId: "c1", welcomePolicy: null };
  const published = await live.publishChanges("pub", automation, { ...input, readers: "EVERYONE" });
  assert.deepEqual(calls[0].body, { expectedRevision: 5, confirmationId: "c1", scope: "UNSENT_AND_NEW" });
  assert.deepEqual(published.undo, { token: "t0k", revision: 6 });
  await live.publishChanges("pub", automation, { ...input, readers: "NEW_READERS", welcomePolicy: "BOTH" });
  assert.deepEqual(calls[1].body, { expectedRevision: 5, confirmationId: "c1", scope: "NEW_ONLY", welcomePolicy: "BOTH" });
  assert.match(undoWords({ undoneOperation: "PUBLISH_CHANGES" , restored: {}, notRestored: {} }), /before your change/);
  assert.ok(live.needsNewCheck(new ApiError(409, "scope_not_allowed", "New readers only")));
});

test("results say why a number is missing, and keep removed emails apart", async () => {
  const sent = { accepted: 3, delivered: 3, openRate: 66.7, openRateUnavailableReason: null, clickRate: null, clickRateUnavailableReason: "tracking_off" };
  const nobody = { accepted: 0, delivered: 0, openRate: null, openRateUnavailableReason: "no_deliveries", clickRate: null, clickRateUnavailableReason: "no_deliveries" };
  const results = {
    firstActivatedAt: "2027-01-01T00:00:00.000Z", activityState: "has_activity", hasConditionalPaths: false,
    summary: { insideNow: 2, completed: 1, completedThisMonth: 1, openRate: 66.7, newsletterBenchmark: { openRate: null } },
    weakestStep: { stepId: "email_1" },
    emails: [
      { stepId: "email_1", ordinal: 1, removed: false, subject: "One", ...sent },
      { stepId: "email_2", ordinal: 2, removed: false, subject: "Two", ...nobody },
      { stepId: "old", ordinal: null, removed: true, subject: "Old", ...sent, delivered: 0, openRate: null, openRateUnavailableReason: "no_deliveries" },
    ],
  };
  answers = [[200, results]];
  const shown = await live.results("pub", "a1");
  assert.equal(calls[0].path, "/a1/results");
  assert.deepEqual(shown.emails.map(({ name, sent: out, got, opened }) => [name, out, got, opened]), [["Email 1", 3, 3, 66.7], ["Email 2", 0, 0, null], ["Removed email", 3, 0, null]]);
  assert.deepEqual(shown.emails.map(({ whyNotOpened, whyNotClicked }) => [whyNotOpened, whyNotClicked]), [
    [undefined, "Click tracking was off"], ["Nobody got it yet", "Nobody got it yet"], ["No inbox has confirmed it yet", "Click tracking was off"],
  ]);
  assert.deepEqual([shown.least.name, shown.newsletterOpenRate, shown.inside], ["Email 1", null, 2]);
  assert.equal(toResults({ ...results, activityState: "empty" }), null);
  assert.equal(toResults({ ...results, weakestStep: null }).least, null);
});

test("what needs attention comes along with the automation", async () => {
  const item = { kind: "HOLD", code: "plan_not_found", count: 3, summary: "Held.", action: "Take them out." };
  answers = [[200, answer({ graph: { ...toApiGraph(graph), steps: [], first: null }, attention: { reason: "plan_not_found", items: [item] } })]];
  assert.deepEqual((await live.get("pub", "a1")).attention, [item]);
});

test("the readers inside load page by page, and each one keeps their own revision", async () => {
  const reader = (id, over = {}) => ({
    enrollmentId: id, revision: 3, subscriber: { id: "s-" + id, name: null, email: id + "@example.com", subscribedAt: "2027-01-01T00:00:00.000Z" },
    nextEmail: { stepId: "email_2", subject: "Two", dueAt: "2027-01-03T04:00:00.000Z" }, timeZone: "Asia/Karachi", opened: 0, delivered: 1,
    status: "WAITING", waitingReason: "waiting_for_email", waitingMessage: "Waiting for the next email.", hold: null, allowedActions: ["SEND_NEXT", "TAKE_OUT"], ...over,
  });
  const check = { nextEmail: null, waitingReason: "check_comes_first", waitingMessage: "A check comes first.", allowedActions: ["TAKE_OUT"] };
  const held = { status: "HELD", waitingReason: null, waitingMessage: null, hold: { reason: "x", heldAt: null, summary: "Held.", action: "Fix it." } };
  answers = [
    [200, { items: [reader("a"), reader("b", check)], nextCursor: "c2" }],
    [200, { items: [reader("c", held), reader("d", { status: "DUE", waitingReason: "email_due", waitingMessage: "It is due." })], nextCursor: "c3" }],
  ];
  const { items, more } = await live.readers("pub", "a1", "ann b", 2);
  assert.deepEqual(calls.map(({ path }) => path), ["/a1/readers?search=ann%20b&limit=100", "/a1/readers?search=ann%20b&limit=100&cursor=c2"]);
  assert.equal(more, true);
  assert.deepEqual(items.map(({ name, waiting, canSendNext, hold }) => [name, waiting, canSendNext, hold]), [
    ["a@example.com", undefined, true, undefined], ["b@example.com", "A check comes first.", false, undefined],
    ["c@example.com", undefined, true, { summary: "Held.", action: "Fix it." }], ["d@example.com", "It is due.", true, undefined],
  ]);
  assert.deepEqual(items.map(({ next }) => next && next.at), ["2027-01-03T04:00:00.000Z", null, null, null]);

  calls = [];
  answers = [[200, {}], [200, { emailBeingSent: true }]];
  assert.equal(await live.sendNext("pub", "a1", items[0]), "“Two”");
  assert.equal(await live.takeOut("pub", "a1", items[0]), true);
  assert.deepEqual(calls.map(({ path, method, body }) => [path, method, body]), [
    ["/a1/readers/a/send-next", "POST", { expectedEnrollmentRevision: 3, expectedStepId: "email_2" }], ["/a1/readers/a", "DELETE", undefined],
  ]);
  assert.equal(calls[1].headers["If-Match"], '"3"');
});

test("adding readers shows who is skipped, and uses the revision of that preview", async () => {
  answers = [[200, { revision: 13, chosen: 5, entering: 3, skipped: 2, skippedByReason: { already_enrolled: 1, do_not_send: 1 }, selectionId: "sel" }], [202, { operationId: "op" }]];
  const preview = await live.previewAdd("pub", "a1", { readerId: "s1" });
  assert.deepEqual(preview, { count: 3, skipped: [{ reason: "already_enrolled", count: 1 }, { reason: "do_not_send", count: 1 }], warnings: [], selection: { id: "sel", revision: 13 } });
  assert.equal(await live.addReaders("pub", "a1", preview.selection), "op");
  assert.deepEqual(calls.map(({ path, body }) => [path, body]), [["/a1/readers/preview", { subscriberId: "s1" }], ["/a1/readers", { expectedRevision: 13, selectionId: "sel" }]]);
  assert.equal(toAddPreview({ revision: 1, entering: 0, skippedByReason: {}, selectionId: null }).selection, null);
  assert.deepEqual(["preflight_stale", "selection_not_found", "version_conflict", "forbidden"].map((code) => live.needsNewPreview(new ApiError(409, code, ""))), [true, true, true, false]);
});

test("what readers start with now is not the change that is being made", async () => {
  const liveVersion = { trigger: { type: "PAYMENT_PROBLEM" } };
  const empty = { graph: { ...toApiGraph(graph), steps: [], first: null }, liveVersion };
  answers = [[200, answer({ ...empty, state: "ON" })]];
  assert.equal((await live.get("pub", "a1")).trigger.type, "PAYMENT_PROBLEM");
  answers = [[200, answer({ ...empty, state: "OFF" })]];
  assert.equal((await live.get("pub", "a1")).trigger.type, "SIGNUP");
});

test("a form is repaired with its two fields, and only when nothing else changed", async () => {
  const off = (over) => answer({ state: "OFF", hasUnpublishedChanges: false, offReason: "form_removed", allowedCommands: ["REPAIR_FORM"], graph: { ...toApiGraph(graph), steps: [], first: null }, ...over });
  answers = [[200, off()]];
  const automation = await live.get("pub", "a1");
  assert.equal(automation.canRepairForm, true);
  assert.equal(automation.offReason, "form_deleted");
  answers = [[200, off({ offReason: "form_fields_changed", allowedCommands: [] })]];
  const changed = await live.get("pub", "a1");
  assert.deepEqual([changed.offReason, changed.canRepairForm], ["form_changed", false]);

  calls = [];
  const on = { capabilities: { admissionEnabled: true, dispatchEnabled: true } };
  answers = [(path) => [200, path.endsWith("/catalog") ? on : answer({ state: "ON", revision: 6, graph: off().graph })]];
  const repaired = await live.repairForm("pub", automation, { formId: "f2", emailFieldId: "e", consentFieldId: "c" });
  assert.deepEqual([repaired.state, repaired.revision, repaired.canRepairForm], ["ON", 6, false]);
  const sent = calls.find(({ path }) => path.endsWith("/repair-form"));
  assert.deepEqual(sent.body, { expectedRevision: 5, formId: "f2", emailFieldId: "e", consentFieldId: "c" });
  assert.ok(sent.headers["Idempotency-Key"]);

  calls = [];
  answers = [[200, { capabilities: { admissionEnabled: false, dispatchEnabled: true } }]];
  await assert.rejects(live.repairForm("pub", automation, { formId: "f2", emailFieldId: "e", consentFieldId: "c" }));
  assert.equal(calls.length, 1);
});

test("a refused repair leads to the start, or to what has to be fixed", () => {
  const issue = { code: "x", stepId: null, path: "trigger.formId", message: "M" };
  assert.ok(live.needsNormalTurnOn(new ApiError(409, "unpublished_changes", "")));
  assert.ok(!live.needsNormalTurnOn(new ApiError(404, "form_not_found", "")));
  assert.deepEqual(live.turnOnIssues(new ApiError(422, "automation_not_ready", "", [], undefined, { issues: [issue] })), [issue]);
  assert.deepEqual(live.turnOnIssues(new ApiError(404, "form_not_found", "")), []);
});
