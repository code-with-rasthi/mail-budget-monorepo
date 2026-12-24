import test from "node:test";
import assert from "node:assert/strict";
import {
  answerText,
  emptyReason,
  formLabel,
  messageEmail,
  messageForms,
  messagePreview,
  messageSender,
  pickForm,
  RECEIVER_STATUS,
  receiverRole,
  receiversWarning,
  replyLink,
} from "./messages.ts";

const form = (id, more = {}) => ({
  id,
  name: "Contact form",
  isLive: true,
  acceptingSubmissions: true,
  page: { id: "p1", path: "/contact", title: "Contact" },
  submissionCount: 0,
  subscriberOnboarding: false,
  ...more,
});
const message = (...answers) => ({
  id: "m1",
  createdAt: "2026-01-01T00:00:00.000Z",
  fields: answers.map(([type, label, , choices], index) => ({ id: "f" + index, type, label, choices })),
  data: Object.fromEntries(answers.map(([, , value], index) => ["f" + index, value])),
});

test("shows live forms and old forms that hold messages, never the subscriber questions", () => {
  const forms = [
    form("live"),
    form("old-empty", { isLive: false }),
    form("old-used", { isLive: false, submissionCount: 2 }),
    form("onboarding", { subscriberOnboarding: true, submissionCount: 9 }),
  ];
  assert.deepEqual(messageForms(forms).map(({ id }) => id), ["live", "old-used"]);
  assert.equal(pickForm(forms, "old-used").id, "old-used");
  for (const wanted of [null, "gone", "onboarding"]) assert.equal(pickForm(forms, wanted).id, "live");
});

test("each empty page has its own reason", () => {
  assert.equal(emptyReason([], false), "not-published");
  assert.equal(emptyReason([form("x", { subscriberOnboarding: true })], true), "no-form");
  assert.equal(emptyReason([form("x")], true), null);
  // Messages stay readable after the website was taken down.
  assert.equal(emptyReason([form("x", { isLive: false, submissionCount: 1 })], false), null);
});

test("a form is named after its page", () => {
  assert.equal(formLabel(form("x")), "Contact: Contact form");
  assert.equal(formLabel(form("x", { page: null })), "Contact form");
});

test("answers read as people wrote them", () => {
  const choices = [{ id: "a", label: "Ads" }, { id: "b", label: "Events" }];
  assert.equal(answerText({ type: "checkbox" }, true), "Yes");
  assert.equal(answerText({ type: "checkbox" }, undefined), "No");
  assert.equal(answerText({ type: "multi-select", choices }, ["b", "a", "gone"]), "Ads, Events");
  assert.equal(answerText({ type: "multi-select" }, undefined), "");
  assert.equal(answerText({ type: "text" }, undefined), "");
  assert.equal(answerText({ type: "textarea" }, "<b>one</b>\ntwo"), "<b>one</b>\ntwo");
});

test("a message is listed by the person's name, then email, then as a visitor", () => {
  const email = ["email", "Email", "ada@example.test"];
  assert.equal(
    messageSender(message(["text", "Company name", "Acme"], ["text", "First name", "Ada"], ["text", "Last name", "L"], email)),
    "Ada L",
  );
  assert.equal(messageSender(message(["text", "Company name", "Acme"], email)), "ada@example.test");
  assert.equal(messageSender(message(["text", "Topic", "Hi"])), "Visitor");
  assert.equal(messageEmail(message(["text", "Topic", "Hi"])), undefined);
});

test("the preview is what they wrote, not who they are", () => {
  const who = [["text", "Name", "Ada"], ["email", "Email", "ada@example.test"], ["checkbox", "Agree", true]];
  assert.equal(messagePreview(message(...who, ["text", "Topic", "Ads"], ["textarea", "Message", "Hello"])), "Hello");
  assert.equal(messagePreview(message(...who, ["text", "Topic", "Ads"])), "Ads");
  assert.equal(messagePreview(message(...who)), "");
  assert.equal(messagePreview(message(["textarea", "Message", "x".repeat(900)])).length, 200);
});

test("a reply link can't carry extra recipients or a subject", () => {
  assert.equal(replyLink("ada@example.test"), "mailto:ada@example.test");
  const { pathname, search } = new URL(replyLink("a?bcc=x,y@example.test"));
  assert.equal(search, "");
  assert.ok(!pathname.includes(","));
});

test("the receiver list says who gets emails, and when nobody does", () => {
  const items = (...statuses) => statuses.map((status) => ({ status }));
  assert.equal(RECEIVER_STATUS.PENDING.label, "Waiting for confirmation");
  assert.equal(receiverRole({ owner: true, teamMember: true }), "Owner");
  assert.equal(receiverRole({ owner: false, teamMember: true }), "Team member");
  assert.equal(receiverRole({ owner: false, teamMember: false }), "");
  assert.equal(receiversWarning({ enabled: true, items: items("PENDING", "ACTIVE") }), "");
  assert.match(receiversWarning({ enabled: true, items: items("PENDING", "BOUNCED") }), /^Nobody/);
  assert.match(receiversWarning({ enabled: true, items: [] }), /^Nobody/);
  assert.match(receiversWarning({ enabled: false, items: items("ACTIVE") }), /off/);
});
