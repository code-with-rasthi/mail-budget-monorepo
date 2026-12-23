import test from "node:test";
import assert from "node:assert/strict";
import { emailSettingsHref } from "./editor-routes.ts";
import { mayLoseReplies, missingReplyAction, replyAddressHint, replyDefaultNotice } from "./reply-address.ts";

test("only a post about to be emailed without a reply address gets the note", () => {
  const draft = { sendEmail: true, everPublished: false };
  assert.equal(mayLoseReplies(draft, null), true);
  assert.equal(mayLoseReplies(draft, "  "), true);
  assert.equal(mayLoseReplies({ everPublished: false }, null), true); // email is on by default
  assert.equal(mayLoseReplies(draft, "me@example.com"), false);
  assert.equal(mayLoseReplies({ ...draft, sendEmail: false }, null), false);
  assert.equal(mayLoseReplies({ ...draft, everPublished: true }, null), false);
});

test("people who can't change the setting are told who can", () => {
  assert.match(missingReplyAction(false), /owner or admin/);
  assert.match(replyAddressHint(false), /owner or admin/);
  assert.doesNotMatch(missingReplyAction(true) + replyAddressHint(true), /owner or admin/);
});

test("the creation notice names the address, and the note links to its own publication", () => {
  assert.match(replyDefaultNotice("me@example.com"), /me@example\.com/);
  assert.equal(emailSettingsHref("abc"), "/dashboard/email?publication=abc#reply-to-email");
});
