import test from "node:test";
import assert from "node:assert/strict";
import {
  blankGraph, dayLabel, delayBefore, emailName, findStep, insertStep, lengthInDays, newStep, orderedSteps, removeStep, updateStep, waitLength,
} from "./automation-workflow.ts";
import {
  checkPaths, checkQuestion, describeChanges, emailTiming, findIssues, joinWords, journeyLength, journeySentence, triggerText, waitExample,
} from "./automation-words.ts";

const order = (graph) => orderedSteps(graph).map(({ step }) => step.id);
const add = (graph, type, after, path = "next") => insertStep(graph, { after, path }, newStep(graph, type, { after, path }));

function welcome(trigger = { type: "SIGNUP" }) {
  let graph = add(blankGraph(trigger), "EMAIL", null);
  graph = add(graph, "WAIT", "email_1");
  graph = add(graph, "EMAIL", "wait_1");
  graph = add(graph, "WAIT", "email_2");
  graph = updateStep(graph, { ...findStep(graph, "wait_2"), amount: 3 });
  return add(graph, "EMAIL", "wait_2");
}
const written = { subject: "Hello", preheader: "Hi" };

test("steps are added at the end, between others and first, without losing any", () => {
  const graph = welcome();
  assert.deepEqual(order(graph), ["email_1", "wait_1", "email_2", "wait_2", "email_3"]);
  const between = add(graph, "ADD_TAG", "email_1");
  assert.deepEqual(order(between), ["email_1", "tag_1", "wait_1", "email_2", "wait_2", "email_3"]);
  assert.equal(order(add(graph, "WAIT", null))[0], "wait_3");
});

test("what followed a new check moves to its Yes path, and each path takes its own steps", () => {
  let graph = add(welcome(), "CHECK", "email_2");
  const check = findStep(graph, "check_1");
  assert.deepEqual([check.yes, check.no], ["wait_2", null]);
  assert.deepEqual(check.rule, { type: "OPENED", emailStepId: "email_2" });
  graph = add(graph, "EMAIL", "check_1", "no");
  assert.equal(findStep(graph, "check_1").no, "email_4");
  assert.deepEqual(order(graph), ["email_1", "wait_1", "email_2", "check_1", "wait_2", "email_3", "email_4"]);
  // A check with nothing to open asks about the plan.
  assert.equal(findStep(add(blankGraph({ type: "SIGNUP" }), "CHECK", null), "check_1").rule.type, "PAID");
});

test("removing a step joins its neighbours, and a check keeps its only path", () => {
  const graph = welcome();
  assert.deepEqual(order(removeStep(graph, "email_1")), ["wait_1", "email_2", "wait_2", "email_3"]);
  const checked = add(graph, "CHECK", "email_2");
  assert.deepEqual(order(removeStep(checked, "check_1")), order(graph));
  const both = add(checked, "EMAIL", "check_1", "no");
  const removed = removeStep(both, "check_1");
  assert.deepEqual(order(removed), ["email_1", "wait_1", "email_2"]);
  assert.equal(removed.steps.length, 3);
  // The check asked about an email that is gone, so it has to be picked again.
  assert.equal(findStep(removeStep(checked, "email_2"), "check_1").rule.emailStepId, null);
});

test("changing a wait moves the day labels, the sentence and the example", () => {
  const graph = welcome();
  assert.deepEqual(["email_1", "email_2", "email_3"].map((id) => dayLabel(graph, id)), ["Right away", "Day 2", "Day 5"]);
  assert.equal(journeySentence(graph), "When someone signs up, they get 3 emails in 5 days.");
  assert.equal(emailTiming(graph, "email_1"), "Goes out right after someone signs up.");
  assert.equal(emailTiming(graph, "email_3"), "Goes out 5 days after someone signs up.");
  assert.equal(waitExample(graph, "wait_1"), "Someone who signs up on Monday gets this on Wednesday at 9:00.");
  assert.equal(lengthInDays(graph), 5);

  const longer = updateStep(graph, { ...findStep(graph, "wait_1"), amount: 1, unit: "WEEK", localTime: "18:00" });
  assert.equal(waitLength(findStep(longer, "wait_1")), "1 week");
  assert.equal(dayLabel(longer, "email_3"), "Day 10");
  assert.equal(journeyLength(longer), "3 emails in 10 days");
  assert.equal(waitExample(longer, "wait_1"), "Someone who signs up on Monday gets this on Monday, 1 week later, at 18:00.");

  const hours = updateStep(graph, { ...findStep(graph, "wait_1"), amount: 3, unit: "HOUR", localTime: null });
  assert.equal(dayLabel(hours, "email_2"), "After 3 hours");
  assert.equal(delayBefore(hours, "email_2"), "3 hours");
  assert.equal(waitExample(hours, "wait_1"), "Someone who signs up on Monday at 10:00 gets this on Monday at 13:00.");
});

test("skipping weekends moves the example to Monday", () => {
  const graph = welcome();
  const friday = { ...findStep(graph, "wait_2"), skipWeekends: true };
  assert.match(waitExample(updateStep(graph, friday), "wait_2"), /this on Monday, 1 week later, at 9:00/);
  assert.match(waitExample(graph, "wait_2"), /this on Saturday at 9:00/);
});

test("sentences follow what starts the automation", () => {
  assert.equal(triggerText({ type: "QUIET", days: 30 }), "someone opens nothing for 30 days");
  assert.equal(triggerText({ type: "FREE_OPEN_THRESHOLD", count: 5 }), "a free reader opens 5 emails");
  assert.equal(triggerText({ type: "FORM_SUBMITTED", formId: "f" }, { f: "City guide" }), "someone fills in “City guide”");
  const paying = add(blankGraph({ type: "STARTS_PAYING", planId: null }), "EMAIL", null);
  assert.equal(journeySentence(paying), "When someone starts paying, they get 1 email, right away.");
  assert.match(waitExample(welcome({ type: "QUIET", days: 30 }), "wait_1"), /^If this starts on Monday, they get this on Wednesday/);
});

test("a check is named after its question", () => {
  const graph = welcome();
  assert.equal(checkQuestion(graph, { type: "OPENED", emailStepId: "email_2" }), "Did they open Email 2?");
  assert.equal(checkQuestion(graph, { type: "CLICKED", emailStepId: "email_1" }), "Did they click a link in Email 1?");
  assert.equal(checkQuestion(graph, { type: "PAID" }), "Are they on a paid plan?");
  assert.equal(checkQuestion(graph, { type: "IN_SEGMENT", segmentId: "s" }, { s: "VIP" }), "Are they in “VIP”?");
  assert.equal(emailName(graph, "email_3"), "Email 3");
  assert.equal(checkPaths(welcome({ type: "QUIET", days: 30 }), { type: "OPENED", emailStepId: "email_1" }).no, "No, still quiet");
});

test("problems name the step and the field to fix", () => {
  const graph = add(add(welcome({ type: "FORM_SUBMITTED", formId: null }), "ADD_TAG", "email_3"), "CHECK", "tag_1");
  const emails = { email_1: written, email_2: written, email_3: { subject: " ", preheader: "" } };
  assert.deepEqual(findIssues(graph, emails).map(({ code, stepId }) => [code, stepId]), [
    ["form_required", null], ["subject_required", "email_3"], ["preheader_required", "email_3"], ["tag_required", "tag_1"],
  ]);
  assert.deepEqual(findIssues(blankGraph({ type: "SIGNUP" }), {}).map(({ code }) => code), ["no_action_steps"]);
  assert.deepEqual(findIssues(welcome(), { email_1: written, email_2: written, email_3: written }), []);
  const nested = Array.from({ length: 11 }).reduce((made) => add(made, "CHECK", null), welcome());
  assert.deepEqual(findIssues(nested, { email_1: written, email_2: written, email_3: written }).map(({ code }) => code), ["too_many_nested_checks"]);
  const orphan = updateStep(graph, { ...findStep(graph, "check_1"), rule: { type: "OPENED", emailStepId: null } });
  assert.ok(findIssues(orphan, emails).some(({ code }) => code === "check_email_required"));
});

test("changes to a live automation are described in words", () => {
  const graph = welcome();
  const emails = { email_1: written, email_2: written, email_3: written };
  const live = { graph, emails };
  assert.deepEqual(describeChanges(live, live), []);
  assert.deepEqual(describeChanges(live, { graph, emails: { ...emails, email_3: { ...written, subject: "New" } } }), ["the subject of Email 3"]);
  const waits = updateStep(graph, { ...findStep(graph, "wait_1"), amount: 4 });
  assert.deepEqual(describeChanges(live, { graph: waits, emails }), ["a wait, now 4 days"]);
  assert.deepEqual(describeChanges(live, { graph: removeStep(graph, "wait_2"), emails }), ["the steps"]);
  assert.equal(joinWords(["a", "b", "c"]), "a, b and c");
});
