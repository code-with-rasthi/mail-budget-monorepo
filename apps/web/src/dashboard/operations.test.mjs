import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "postcss";
import { previewSubscriberImport, sampleImport } from "./operations.ts";
import { selectEmailTemplate } from "./email-template-selection.ts";
import { createDashboardState } from "./data.ts";
import { presetCopyInput, presetReaderRules, readySegments, suggestedSegments } from "../components/dashboard/segment-presets.ts";
import {
  demoBulk, demoPreview, demoSave, demoList, demoOverview, readDemo, registerDemoSegmentSizes, writeDemo,
} from "./segment-demo.ts";
import { exportDemoSegment } from "./segment-demo-transfers.ts";
import { transferIssueLabel } from "./transfer-issues.ts";
import { notificationForPublication } from "./notifications.ts";
import {
  isSegmentMissing, segmentUpdatedAt,
  readerTagHue, savedSegmentMessage, segmentActivityDate, updatesPatch,
  bulkActionResult,
} from "../components/dashboard/segment-detail-model.ts";
import {
  advancedRuleChoices, comparisonPhrase, conditionFor, describeSegmentRules, operators, ruleChoiceField, ruleChoices,
  rulePhrase, ruleProblem, rulesAreComplete, rulesState, smallerNumber, valueSuffix,
} from "../components/dashboard/segment-rule-language.ts";
import {
  freeSegmentName, isSegmentNameConflict, nameAlreadyUsed, nameTakenMessage, segmentDescription,
} from "../components/dashboard/segment-editor-model.ts";
import {
  audienceBlocker, audienceChanges, audienceLabel, audienceRows, chooseCampaignAudience, missingAudienceSegments, needsWholeTierConfirmation, readerCount, retargetDraftAudience, sameCampaignAudience,
} from "./campaign-audience-model.ts";
import { segmentEmailDraft } from "./segment-email-draft.ts";
import { postEmailFields } from "../puck/newsletter/email-envelope.ts";

test("the featured website image cannot size the in-use template panel", () => {
  const css = readFileSync(new URL("../components/dashboard/dashboard.module.css", import.meta.url), "utf8");
  const rule = parse(css).nodes.find((node) =>
    node.type === "rule" && node.selector === ".featuredVisual .templateVisual img");
  const declarations = Object.fromEntries((rule?.nodes ?? [])
    .filter((node) => node.type === "decl")
    .map((node) => [node.prop, node.value]));
  assert.equal(declarations.position, "absolute");
  assert.equal(declarations.inset, "0");
});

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
test("skipped import rows say why in the reader's terms", () => {
  assert.equal(transferIssueLabel({ row: 1, code: "existing" }, true), "Already in this segment");
  assert.equal(transferIssueLabel({ row: 1, code: "existing" }, false), "Already subscribed");
  assert.equal(transferIssueLabel({ row: 1, code: "blocked", reason: "unsubscribed" }, true), "Unsubscribed from this publication");
  assert.equal(transferIssueLabel({ row: 1, code: "blocked" }, true), "Already blocked in this publication");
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

test("a signed-in account's publications get the sample workspace under their own ids", () => {
  const base = createDashboardState().publications[0];
  const seeds = ["pub-a", "pub-b"].map((id, i) => ({
    publication: { ...base, id, name: "Pub " + id, slug: id },
    size: i === 0 ? "full" : "small",
    owner: { name: "Writer", email: "writer@example.com", role: "Owner" },
  }));
  const state = createDashboardState(seeds);
  assert.equal(state.selectedId, "pub-a");
  assert.deepEqual(
    state.publications.map((p) => p.id),
    ["pub-a", "pub-b"],
  );
  assert.deepEqual(state.posts, []);
  const ids = new Set(["pub-a", "pub-b"]);
  for (const list of [state.posts, state.subscribers, state.assets, state.domains, state.members])
    for (const item of list) assert.ok(ids.has(item.publicationId), "no demo ids left behind");
  assert.equal(state.subscribers.filter((s) => s.publicationId === "pub-a").length, 12480);
  assert.equal(state.subscribers.filter((s) => s.publicationId === "pub-b").length, 240);
  assert.deepEqual(
    state.templates.filter((template) => template.kind !== "Newsletter").map((template) => template.id),
    ["cloudline", "logoipsum", "aera", "forma", "avenue", "daily-edit", "journia", "noma", "veeera"],
  );
  assert.ok(state.websites["pub-b"] && state.selectedWeb["pub-b"]);
  assert.ok(state.templates.every((t) => t.publicationId === null || ids.has(t.publicationId)));
});

test("publication addresses are made from names the way the API accepts them", async () => {
  const { slugify } = await import("../lib/publication.ts");
  assert.equal(slugify("Café Weekly!"), "cafe-weekly");
  assert.equal(slugify("  The -- Big   Story  "), "the-big-story");
  assert.equal(slugify("x".repeat(39) + " tail").length <= 40, true);
  assert.match(slugify("a".repeat(39) + " b"), /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

test("website menus are found in header and footer documents and edited without touching the rest", async () => {
  const { findMenus, setMenuItems, linkDestination, menuTitle, normalizeHref } =
    await import("./site-docs.ts");
  const doc = {
    root: { props: { title: "Global footer" } },
    content: [
      {
        type: "Section",
        props: {
          name: "Footer",
          content: [
            {
              type: "Menu",
              props: {
                name: "EXPLORE links",
                items: [{ label: "Latest", href: "#latest", pageId: "c-home" }],
              },
            },
            { type: "Text", props: { text: "hi" } },
            {
              type: "Menu",
              props: {
                name: "COMPANY links",
                items: [{ label: "About", href: "", pageId: "c-about" }],
              },
            },
          ],
        },
      },
    ],
  };
  const menus = findMenus(doc);
  assert.deepEqual(
    menus.map((m) => [m.index, menuTitle(m.name), m.items.length]),
    [
      [0, "Explore", 1],
      [1, "Company", 1],
    ],
  );
  const paths = { "c-home": "/", "c-about": "/about" };
  assert.equal(linkDestination(menus[0].items[0], paths), "/#latest");
  assert.equal(linkDestination(menus[1].items[0], paths), "/about");
  assert.equal(linkDestination({ label: "X", href: "https://x.test" }, paths), "https://x.test");

  const next = setMenuItems(doc, 1, [{ label: "Team", href: "/team" }]);
  assert.deepEqual(findMenus(next)[1].items, [{ label: "Team", href: "/team" }]);
  assert.equal(findMenus(doc)[1].items[0].label, "About", "original document unchanged");
  assert.equal(next.content[0].props.content[1].props.text, "hi");

  assert.equal(normalizeHref("about"), "/about");
  assert.equal(normalizeHref(" https://x.test "), "https://x.test");
  assert.equal(normalizeHref("#top"), "#top");
});

test("email settings and new posts use the saved design, website companion, then Aera", () => {
  const aera = { id: "a", catalogKey: "aera-newsletter" };
  const logo = { id: "l", catalogKey: "logoipsum-newsletter" };
  const mine = { id: "m", catalogKey: null };
  const choices = [logo, aera, mine];
  assert.equal(selectEmailTemplate(choices, "m", "logoipsum").selected, mine);
  assert.equal(selectEmailTemplate(choices, null, "logoipsum").selected, logo);
  assert.equal(selectEmailTemplate(choices, "retired", "logoipsum").selected, logo);
  assert.equal(selectEmailTemplate(choices, null).selected, aera);
  assert.equal(selectEmailTemplate([mine], null).selected, mine);
  assert.equal(selectEmailTemplate([], null).selected, undefined);
});

/** Gives one test its own empty browser storage. */
function emptyStorage(t) {
  for (const key of ["localStorage", "sessionStorage"]) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    const storage = new Map();
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    });
  }
}

test("ready-to-use reader search, export, and an explicit saved copy keep the preset audience", (t) => {
  emptyStorage(t);
  const publicationId = "preset-test";
  const secondary = "preset-test-secondary";
  registerDemoSegmentSizes([{ publicationId, count: 0 }, { publicationId: secondary, count: 240 }]);
  const engaged = readySegments.find(({ id }) => id === "most-engaged");
  const secondaryFirst = demoPreview(secondary, engaged.rules, { limit: 20 });
  const secondaryNext = demoPreview(secondary, engaged.rules, { after: secondaryFirst.next, limit: 20 });
  assert.equal(secondaryFirst.total, 240);
  assert.equal(secondaryNext.total, secondaryFirst.total);
  assert.ok(secondaryNext.sample.length > 0);
  // The ready-made page shows the rates and columns of a saved segment.
  assert.ok(secondaryFirst.openRate > secondaryFirst.allReaders.openRate);
  assert.equal(secondaryFirst.sample[0].status, "ACTIVE");
  const reader = (id, name, email, daysAgo) => ({
    id, name, email, status: "ACTIVE", tier: "FREE", source: "WEBSITE",
    subscribedAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
    clicks: null, opens: null, openSample: 0, lastActive: null, tags: [],
  });
  writeDemo(publicationId, {
    segments: [],
    audiences: {},
    readers: {
      a: reader("a", "Welcome % team", "first@example.test", 1),
      b: reader("b", null, "welcome%tag@example.test", 2),
      c: reader("c", "Welcome % past", "welcome%past@example.test", 40),
      d: reader("d", "Another new reader", "new@example.test", 3),
    },
  });
  const noActivity = demoPreview(publicationId, engaged.rules);
  assert.equal(engaged.requiresActivity, true);
  assert.equal(noActivity.measured, 0);
  assert.equal(noActivity.matches, 0);
  assert.equal(noActivity.openRate, null);
  assert.equal(noActivity.allReaders.openRate, null);
  const preset = readySegments.find(({ id }) => id === "new-readers");
  const rules = presetReaderRules(preset.rules, " % ");
  const first = demoPreview(publicationId, rules, { limit: 1 });
  const second = demoPreview(publicationId, rules, { after: first.next, limit: 1 });
  assert.equal(first.matches, 2);
  assert.deepEqual([...first.sample, ...second.sample].map(({ id }) => id), ["a", "b"]);
  assert.equal(second.next, null);
  assert.deepEqual(presetReaderRules(preset.rules, "  "), preset.rules);
  assert.deepEqual(preset.rules.groups, []);

  const file = exportDemoSegment(publicationId, { segmentId: preset.id, format: "generic", audience: "records" });
  assert.equal(file.count, 3);
  assert.match(file.csv, /welcome%tag@example\.test/);
  assert.doesNotMatch(file.csv, /welcome%past@example\.test/);
  assert.deepEqual(demoList(publicationId), []);

  const copy = demoSave(publicationId, presetCopyInput(preset, "New reader campaign"));
  assert.equal(copy._count.members, 3);
  assert.deepEqual(copy.rules, preset.rules);
  assert.deepEqual(demoList(publicationId).map(({ id }) => id), [copy.id]);

  const fixed = demoSave(publicationId, { ...presetCopyInput(preset, "Fixed audience"), type: "STATIC" });
  const state = readDemo(publicationId);
  state.readers.e = reader("e", "Latest reader", "latest@example.test", 1);
  writeDemo(publicationId, state);
  assert.equal(demoOverview(publicationId, fixed.id).segment._count.members, 3);
  const patch = updatesPatch(fixed);
  assert.deepEqual(patch, { type: "DYNAMIC", version: fixed.version });
  const enabled = demoSave(publicationId, patch, fixed.id);
  assert.equal(enabled.type, "DYNAMIC");
  assert.equal(enabled.version, fixed.version + 1);
  assert.equal(enabled.name, fixed.name);
  assert.equal(enabled.description, fixed.description);
  assert.deepEqual(enabled.rules, fixed.rules);
  assert.equal(enabled._count.members, 4);
  assert.throws(() => demoSave(publicationId, patch, fixed.id), /The segment changed/);
  assert.equal(updatesPatch(enabled), null);
  assert.equal(updatesPatch({ ...fixed, type: "MANUAL" }), null);

  assert.equal(demoBulk(publicationId, fixed.id, "tag", "VIP").count, 4);
  assert.equal(demoBulk(publicationId, fixed.id, "tag", "vip").count, 0);
  assert.equal(demoBulk(publicationId, fixed.id, "untag", "viP").count, 4);
  assert.equal(demoBulk(publicationId, fixed.id, "untag", "VIP").count, 0);

  const statuses = readDemo(publicationId);
  statuses.readers.b.pending = true;
  statuses.readers.e.status = "UNSUBSCRIBED";
  writeDemo(publicationId, statuses);
  assert.equal(demoBulk(publicationId, fixed.id, "unsubscribe").count, 2);
  assert.equal(demoBulk(publicationId, fixed.id, "unsubscribe").count, 0);
  assert.equal(readDemo(publicationId).readers.b.status, "ACTIVE");
});

test("the sample counts an empty profile detail as not matching, as the API does", (t) => {
  emptyStorage(t);
  const pub = "empty-details";
  registerDemoSegmentSizes([{ publicationId: pub, count: 0 }]);
  const blankReader = (id, details) => ({
    id, name: null, email: id + "@example.test", status: "ACTIVE", tier: "FREE", source: "WEBSITE",
    subscribedAt: "2026-01-01T00:00:00Z", tags: [], opens: null, openSample: 0, clicks: null, lastActive: null, ...details,
  });
  writeDemo(pub, {
    segments: [], audiences: {},
    readers: {
      a: blankReader("a", { name: "Ada", country: "US", tier: "PAID", opens: 2, openSample: 4, clicks: 1 }),
      b: blankReader("b", { name: "Ben", country: "CA", opens: 0, openSample: 4, clicks: 0 }),
      c: blankReader("c"),
    },
  });
  const ids = (match, conditions, groups = []) =>
    demoPreview(pub, { match, conditions, groups }).sample.map(({ id }) => id);
  const us = { field: "country", operator: "is", value: "United States" };
  assert.equal(demoPreview(pub, { match: "all", conditions: [], groups: [] }).total, 3);
  assert.deepEqual(ids("none", [{ field: "tier", operator: "is", value: "PAID" }, us]), ["b", "c"]);
  assert.deepEqual(ids("all", [{ ...us, operator: "isNot" }]), ["b", "c"]);
  assert.deepEqual(ids("none", [{ ...us, operator: "oneOf", value: ["US", "CA"] }]), ["c"]);
  assert.deepEqual(ids("all", [{ field: "name", operator: "doesNotContain", value: "ad" }]), ["b", "c"]);
  assert.deepEqual(ids("none", [], [{ match: "all", conditions: [us, { field: "name", operator: "is", value: "Ada" }] }]), ["b", "c"]);
  assert.deepEqual(ids("all", [us]), ["a"]);

  // Unknown activity is still left out.
  assert.deepEqual(ids("none", [{ field: "opens", operator: "gt", value: 0 }]), ["b"]);
});

test("a scoped segment notification is visible only in its originating publication", async () => {
  const original = "publication-a";
  const other = "publication-b";
  const presetPath = "/dashboard/subscribers/segments/presets/new-readers";
  const scoped = {
    message: "Your file is ready",
    detail: "4 readers were saved to new-readers.csv.",
    path: presetPath,
    publicationId: original,
  };
  const generic = { message: "Publication address copied." };

  assert.equal(notificationForPublication(scoped, original), scoped);
  assert.equal(notificationForPublication(scoped, other), null);
  assert.equal(notificationForPublication(generic, original), generic);
  assert.equal(notificationForPublication(generic, other), generic);

  let current = original;
  const duplicate = Promise.resolve("Copy of New readers").then((name) =>
    notificationForPublication({
      message: "Segment duplicated",
      detail: name + " is ready.",
      path: "/dashboard/subscribers/segments",
      publicationId: original,
    }, current),
  );
  const exported = Promise.resolve(scoped).then((notice) =>
    notificationForPublication(notice, current),
  );
  current = other;
  assert.deepEqual(await Promise.all([duplicate, exported]), [null, null]);
});

test("conversational rules use the existing country and engagement predicates", () => {
  const none = { match: "all", conditions: [], groups: [] };
  const country = conditionFor("country");
  assert.deepEqual(country, { field: "country", operator: "oneOf", value: [] });
  assert.equal(rulesAreComplete(none), false);
  assert.equal(rulesAreComplete({ ...none, conditions: [country] }), false);

  const didNotClick = conditionFor("notClicked");
  assert.deepEqual(didNotClick, { field: "clicks", operator: "eq", value: 0, windowDays: 30 });
  assert.equal(ruleChoiceField(didNotClick), "notClicked");
  assert.equal(ruleChoiceField({ ...didNotClick, value: 2 }), "clicks");
  assert.equal(rulesAreComplete({ ...none, conditions: [didNotClick] }), true);
  assert.equal(rulesAreComplete({ ...none, conditions: [{ ...didNotClick, value: -1 }] }), false);
  assert.equal(rulesAreComplete({ ...none, conditions: [{ ...didNotClick, value: 1.5 }] }), false);
  assert.equal(rulesAreComplete({ ...none, conditions: [{ ...conditionFor("openRate"), value: 101 }] }), false);
  assert.equal(rulesAreComplete({ ...none, conditions: [{ field: "postOpened", operator: "is", value: "demo-post-1" }] }), true);
  assert.equal(rulesAreComplete({ ...none, conditions: [didNotClick], groups: [{ match: "any", conditions: [] }] }), false);
});

test("rule summaries read current thresholds, windows, countries and logic", () => {
  const clicks = { field: "clicks", operator: "gte", value: 5, windowDays: 7 };
  const country = { field: "country", operator: "oneOf", value: ["US", "CA"] };
  const rules = { match: "all", conditions: [clicks, country], groups: [] };
  assert.equal(describeSegmentRules(rules),
    "Readers who clicked a link at least 5 times in the last 7 days and are in the United States or Canada.");
  assert.equal(describeSegmentRules({ ...rules, match: "any" }),
    "Readers who clicked a link at least 5 times in the last 7 days or are in the United States or Canada.");
  assert.match(describeSegmentRules({ ...rules, match: "none" }), /match none of these rules/);
  assert.match(describeSegmentRules({ ...rules, conditions: [clicks], groups: [{ match: "any", conditions: [country, conditionFor("tier")] }] }),
    /and \(are in the United States or Canada or are on the free plan\)/);
  assert.equal(describeSegmentRules({ ...rules, conditions: [{ ...conditionFor("openRate"), value: 52.5 }] }),
    "Readers who have an open rate of at least 52.5% in the last 30 days.");
  for (const [operator, phrase] of [["withinDays", "in the last 1 day"], ["outsideDays", "at least 1 day ago"]]) {
    assert.equal(describeSegmentRules({ ...rules, conditions: [{ field: "lastOpened", operator, value: 1 }] }),
      "Readers who last opened an email " + phrase + ".");
  }
});

const ruleSet = (...conditions) => ({ match: "all", conditions, groups: [] });
const ruleRow = (rule) => ["Readers who", rulePhrase(rule), comparisonPhrase(rule.field, rule.operator), rule.value, valueSuffix(rule)]
  .filter((part) => part !== undefined && part !== "").join(" ");
test("summaries use the right article for every field", () => {
  const sentence = (field) => describeSegmentRules(ruleSet({ field, operator: "present" }));
  assert.equal(sentence("email"), "Readers who have an email address that is known.");
  assert.equal(sentence("acquisition"), "Readers who have an acquisition channel that is known.");
  assert.equal(sentence("openRate"), "Readers who have an open rate that is known.");
  assert.equal(sentence("clickRate"), "Readers who have a click rate that is known.");
  assert.equal(sentence("region"), "Readers who have a region that is known.");
});
test("a rule row reads as a sentence", () => {
  assert.equal(ruleRow({ field: "clicks", operator: "gte", value: 3 }), "Readers who clicked a link at least 3 times");
  assert.equal(ruleRow({ field: "clicks", operator: "eq", value: 1 }), "Readers who clicked a link exactly 1 time");
  assert.equal(ruleRow({ field: "tier", operator: "is", value: "Paid" }), "Readers who are on a plan that is Paid");
  assert.equal(ruleRow({ field: "country", operator: "missing" }), "Readers who live in a country we don’t know");
  assert.equal(ruleRow({ field: "openRate", operator: "gte", value: 30 }), "Readers who have an open rate of at least 30 %");
  assert.equal(ruleRow({ field: "openRate", operator: "missing" }), "Readers who have an open rate we don’t know");
  assert.equal(ruleRow({ field: "tag", operator: "has", value: "VIP" }), "Readers who have a tag called VIP");
  assert.equal(ruleRow({ field: "tag", operator: "lacks", value: "VIP" }), "Readers who have no tag called VIP");
  assert.equal(ruleRow({ field: "tag", operator: "missing" }), "Readers who have no tags at all");
  assert.equal(ruleRow({ field: "postOpened", operator: "isNot", value: "News" }), "Readers who did not open the post called News");
  assert.equal(ruleRow({ field: "subscribedAt", operator: "withinDays", value: 30 }), "Readers who joined in the last 30 days");
  assert.equal(ruleRow({ field: "lastOpened", operator: "outsideDays", value: 1 }), "Readers who last opened an email at least 1 day ago");
  assert.equal(ruleRow({ field: "opensLastFive", operator: "gte", value: 4 }), "Readers who opened at least 4 of your last 5 emails");
});
test("every comparison of every rule has words", () => {
  for (const { field } of [...ruleChoices.flatMap(({ choices }) => choices), ...advancedRuleChoices]) {
    const rule = conditionFor(field);
    for (const operator of operators(rule.field))
      assert.doesNotMatch(rulePhrase({ ...rule, operator }) + comparisonPhrase(rule.field, operator), /undefined|choose/);
  }
});
test("an impossible value says what is allowed, and an unfinished rule does not", () => {
  const rate = (value) => ({ field: "openRate", operator: "gte", value });
  assert.equal(ruleProblem(rate(250)), "Enter a number from 0 to 100.");
  assert.equal(ruleProblem(rate(0)), undefined);
  assert.equal(ruleProblem(rate("")), undefined);
  assert.equal(ruleProblem({ field: "subscribedAt", operator: "withinDays", value: 0 }), "Enter a whole number from 1 to 3,650.");
  assert.equal(ruleProblem({ field: "opensLastFive", operator: "gte", value: 2.5 }), "Enter a whole number from 0 to 5.");
  assert.equal(rulesState(ruleSet()), "none");
  assert.equal(rulesState(ruleSet({ field: "", operator: "" })), "none");
  assert.equal(rulesState(ruleSet(rate(""))), "incomplete");
  assert.equal(rulesState(ruleSet(rate(30), rate(250))), "invalid");
  assert.equal(rulesState(ruleSet(rate(30))), "ready");
});
test("old preset summaries follow edits and custom descriptions keep their wording", () => {
  const preset = suggestedSegments.find(({ id }) => id === "frequent-clickers");
  const rules = { ...preset.rules, conditions: [{ ...preset.rules.conditions[0], value: 50 }] };
  const segment = { description: preset.description, rules };
  assert.match(segmentDescription(segment), /50 times/);
  assert.equal(segment.description, preset.description);
  assert.equal(segmentDescription({ ...segment, description: "Potential beta readers" }), "Potential beta readers");
  assert.equal(segmentDescription({ ...segment, description: "Import history", rules: null }), "Import history");
  const reset = smallerNumber(rules, preset.rules);
  assert.equal(reset.value, 3);
  assert.deepEqual(reset.rules, preset.rules);
  assert.equal(smallerNumber({ ...rules, match: "none" }, preset.rules), undefined);
});

test("name validation ignores the edited segment and handles API or demo conflicts", () => {
  const segments = [{ id: "a", name: "Frequent clickers" }, { id: "b", name: "Most engaged" }];
  assert.equal(nameAlreadyUsed(" frequent CLICKERS ", segments), true);
  assert.equal(nameAlreadyUsed("Frequent clickers", segments, "a"), false);
  assert.equal(nameAlreadyUsed("Frequent clickers", segments, "b"), true);
  assert.equal(nameAlreadyUsed("A unique segment", segments), false);
  assert.equal(isSegmentNameConflict(Object.assign(new Error("Conflict"), { code: "segment_name_taken" })), true);
  assert.equal(isSegmentNameConflict(new Error("A segment with that name already exists.")), true);
  assert.equal(isSegmentNameConflict(new Error("Network error")), false);
});

test("a taken name comes with a free one", () => {
  const taken = ["Frequent clickers", "frequent clickers 2"];
  assert.equal(nameTakenMessage("Frequent clickers"), "You already have a segment with this name. Try “Frequent clickers 2”.");
  assert.equal(freeSegmentName("Frequent clickers", taken), "Frequent clickers 3");
  assert.equal(freeSegmentName("Frequent clickers 2", taken), "Frequent clickers 3");
  assert.equal(freeSegmentName("Class of 2026", []), "Class of 2026 2");
  assert.equal(freeSegmentName("x".repeat(120), []).length, 120);
});
test("segment detail distinguishes saved changes and local calendar activity", () => {
  assert.equal(savedSegmentMessage("STATIC"), "Fixed list saved");
  assert.equal(savedSegmentMessage("DYNAMIC", "STATIC"), "Automatic updates are on");
  assert.equal(savedSegmentMessage("STATIC", "STATIC"), "Changes saved");
  assert.equal(savedSegmentMessage("DYNAMIC"), "Segment saved");

  const now = new Date(2027, 0, 1, 18);
  const today = new Date(2027, 0, 1, 2);
  const yesterday = new Date(2026, 11, 31, 2);
  const older = new Date(2026, 11, 30, 23);
  assert.equal(segmentActivityDate(today.toISOString(), now), "Today");
  assert.equal(segmentActivityDate(yesterday.toISOString(), now), "Yesterday");
  assert.equal(segmentActivityDate(older.toISOString(), now),
    older.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }));
  assert.equal(readerTagHue("VIP"), readerTagHue("vip"));
  assert.notEqual(readerTagHue("VIP"), readerTagHue("Engaged"));
});

test("a missing segment is told apart from a passing problem", () => {
  const failed = (status) => Object.assign(new Error("Invalid UUID"), { status });
  assert.equal(isSegmentMissing(failed(400)), true);
  assert.equal(isSegmentMissing(failed(404)), true);
  assert.equal(isSegmentMissing(failed(0)), false);
  assert.equal(isSegmentMissing(failed(503)), false);
  assert.equal(isSegmentMissing(undefined), false);
});
test("the last update shows its time", () => {
  const now = new Date(2026, 10, 30, 12);
  assert.match(segmentUpdatedAt(new Date(2026, 10, 30, 6).toISOString(), now), /^today at 0?6:00/);
  assert.match(segmentUpdatedAt(new Date(2026, 10, 29, 6).toISOString(), now), /^yesterday at 0?6:00/);
  assert.match(segmentUpdatedAt(new Date(2026, 10, 2, 6).toISOString(), now), /^on .+ at 0?6:00/);
});
test("New Post uses the same subject and template without targeting a segment", () => {
  const draft = segmentEmailDraft({
    subject: " A new post ", preheader: " ", templateId: "chosen",
    email: { root: { props: { preheader: "Sample" } }, content: [] },
  });
  assert.equal(draft.title, "A new post");
  assert.equal(draft.emailTemplateId, "chosen");
  assert.equal(draft.publishOnWeb, true);
  assert.equal(draft.sendEmail, true);
  assert.equal("emailIncludeSegments" in draft, false);
  assert.equal("emailAudience" in draft, false);
  assert.equal(postEmailFields({ ...draft, emailTemplate: draft.emailLayout }).emailPreheader, "");
});

test("segment composer creates an email-only draft with the explicit envelope and selected template", () => {
  const email = { root: { props: { subject: "Template subject", preheader: "Template preview", subjectOverride: "Old subject" } }, content: [] };
  const draft = segmentEmailDraft({
    subject: "  A new issue  ", preheader: "  A preview for the inbox  ", templateId: "template",
    segmentId: "paid-readers-segment", email,
  });
  assert.equal(draft.emailTemplateId, "template");
  assert.equal(draft.sendEmail, true);
  assert.equal(draft.publishOnWeb, false);
  assert.equal(draft.emailAudience, "EVERYONE");
  assert.deepEqual(draft.emailIncludeSegments, ["paid-readers-segment"]);
  assert.deepEqual(draft.emailExcludeSegments, []);
  assert.deepEqual(postEmailFields({ ...draft, emailTemplate: draft.emailLayout }), {
    emailSubject: "A new issue",
    emailPreheader: "A preview for the inbox",
  });
  assert.equal(email.root.props.subjectOverride, "Old subject");
  const blank = segmentEmailDraft({ subject: "Issue", preheader: "", templateId: "template", segmentId: "segment", email });
  assert.equal(postEmailFields({ ...blank, emailTemplate: blank.emailLayout }).emailPreheader, "");
});

test("reader actions say what happened, and say so when nothing did", () => {
  assert.equal(bulkActionResult("delete", 3).message, "3 readers deleted.");
  assert.equal(bulkActionResult("unsubscribe", 1).message, "1 reader unsubscribed.");
  assert.equal(bulkActionResult("unsubscribe", 0).message, "Nothing changed. No readers were unsubscribed.");
  assert.equal(bulkActionResult("untag", 2, "VIP").detail, "“VIP” was removed from 2 readers.");
  assert.deepEqual(bulkActionResult("untag", 0, "VIP"), { message: "Nothing changed", detail: "No readers had that tag." });
  assert.equal(bulkActionResult("tag", 0, "VIP").message, "Nothing changed");
});
test("draft reassignment preserves the tier and exclusions, and fails closed for an excluded target", () => {
  const saved = {
    audience: "PAID",
    emailIncludeSegments: ["previous", "second"],
    emailExcludeSegments: ["excluded", "suppressed-group"],
  };
  const reassigned = retargetDraftAudience(saved, "fresh");
  assert.deepEqual(reassigned, { ...saved, emailIncludeSegments: ["fresh"] });
  assert.deepEqual(saved.emailIncludeSegments, ["previous", "second"]);
  assert.equal(retargetDraftAudience(saved, "EXCLUDED"), null);
  const update = audienceChanges(reassigned, false);
  assert.deepEqual(update, { emailIncludeSegments: ["fresh"], emailExcludeSegments: saved.emailExcludeSegments });
  assert.equal("emailAudience" in update, false);
  assert.equal(audienceChanges(reassigned).emailAudience, "PAID");
});

test("the audience menu keeps exclusions, tier filters and whole-tier confirmation", () => {
  const saved = { audience: "PAID", emailIncludeSegments: ["one"], emailExcludeSegments: ["skip"] };
  const all = chooseCampaignAudience(saved, ["one", "two"]);
  assert.deepEqual(all, { ...saved, emailIncludeSegments: ["one", "two"] });
  const whole = chooseCampaignAudience(all, "EVERYONE");
  assert.deepEqual(whole, { audience: "EVERYONE", emailIncludeSegments: [], emailExcludeSegments: ["skip"] });
  assert.equal(needsWholeTierConfirmation(all, whole), true);
  assert.equal(needsWholeTierConfirmation(all, chooseCampaignAudience(all, [])), true);
  assert.deepEqual(saved.emailIncludeSegments, ["one"]);
});

test("audience labels show all filters and flag missing segments without widening", () => {
  const selection = {
    audience: "FREE",
    emailIncludeSegments: ["one", "missing-include", "two"],
    emailExcludeSegments: ["three", "missing-exclude"],
  };
  const options = [
    { id: "one", name: "Patrons", members: 0 },
    { id: "two", name: "New readers", members: 4 },
    { id: "three", name: "Away", members: 20 },
  ];
  assert.deepEqual(audienceLabel(selection, options), {
    label: "Patrons, Unavailable segment, New readers",
    details: "Free subscribers · Excluding Away, Unavailable segment",
  });
  assert.deepEqual(missingAudienceSegments(selection, options), ["missing-include", "missing-exclude"]);
  assert.deepEqual(audienceLabel(selection).label, "Selected segment, Selected segment, Selected segment");
  assert.equal(needsWholeTierConfirmation(selection, { ...selection, emailIncludeSegments: [] }), true);
  assert.equal(needsWholeTierConfirmation(selection, { ...selection, emailIncludeSegments: ["two"] }), false);
  assert.equal(sameCampaignAudience(selection, { ...selection, emailIncludeSegments: [...selection.emailIncludeSegments].reverse() }), true);
  assert.equal(sameCampaignAudience(selection, { ...selection, audience: "PAID" }), false);
  assert.equal(sameCampaignAudience(selection, { ...selection, emailExcludeSegments: ["three"] }), false);
});

test("the audience list opens with what needs removing, then what is selected", () => {
  const segments = ["a", "b", "c", "d"].map((id) => ({ id, name: id.toUpperCase() }));
  const rows = audienceRows(segments, ["d", "gone", "b"]);
  assert.deepEqual(rows.map(({ id }) => id), ["gone", "b", "d", "a", "c"]);
  assert.deepEqual(rows.filter(({ unavailable }) => unavailable).map(({ name }) => name), ["Unavailable segment"]);
});
test("an audience can only be emailed once its saved selection has readers", () => {
  const ready = { saving: false, missing: false, count: 1 };
  assert.equal(audienceBlocker(ready), undefined);
  assert.equal(audienceBlocker({ ...ready, saveError: "" }), undefined);
  assert.equal(audienceBlocker({ ...ready, paused: "Emails are paused." }).message, "Emails are paused.");
  assert.equal(audienceBlocker({ ...ready, saving: true }).pending, true);
  assert.equal(audienceBlocker({ ...ready, count: undefined }).pending, true);
  for (const [state, message] of [
    [{ saveError: "Conflict" }, /wasn’t saved/],
    [{ missing: true }, /no longer available/],
    [{ error: "Offline" }, /couldn’t be counted/],
    [{ count: 0 }, /no eligible readers/],
  ]) {
    const blocker = audienceBlocker({ ...ready, ...state });
    assert.match(blocker.message, message);
    assert.equal(blocker.pending, undefined);
  }
  assert.equal(readerCount(1), "1 reader");
  assert.equal(readerCount(0), "0 readers");
  assert.equal(readerCount(764, true), "764 sample readers");
});
