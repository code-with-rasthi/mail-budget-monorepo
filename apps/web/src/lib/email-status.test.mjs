import test from "node:test";
import assert from "node:assert/strict";
import { describeEmailSend, sendButtonLabel, sendTimeText, suggestedTimeZone, toDeliveryStatus } from "./email-status.ts";

const send = (patch) => ({
  id: "s1", postId: "p1", subject: "Hello", audience: "FREE", includeSegments: ["vip"], excludeSegments: ["new"], status: "SENT", state: "sent",
  scheduledAt: null, timeZone: null, undoMs: 0, canStartOver: false, fromAddress: "news@example.com",
  recipientCount: 3, sentCount: 3, failedCount: 0, deliveredCount: 2, openCount: 1, clickCount: 0,
  bounceCount: 1, complaintCount: 0, lastError: null, startedAt: null, completedAt: null,
  createdAt: "2026-12-24T00:00:00Z", ...patch,
});

test("a sent email shows its real numbers", () => {
  const status = toDeliveryStatus(send({}));
  assert.equal(status.state, "sent");
  assert.deepEqual([status.recipientCount, status.deliveredCount, status.bouncedCount], [3, 2, 1]);
  assert.equal(status.canCancelUntil, undefined);
  assert.equal(status.message, undefined);
  assert.deepEqual(status.audience, { audience: "FREE", emailIncludeSegments: ["vip"], emailExcludeSegments: ["new"] });
});

test("nothing is counted before the email starts, and the undo time follows this device's clock", () => {
  const now = Date.parse("2020-01-01T00:00:00Z"); // a wrong clock
  const status = toDeliveryStatus(send({ status: "QUEUED", state: "sending", fromAddress: null, undoMs: 15_000 }), now);
  assert.equal(status.canCancelUntil, "2020-01-01T00:00:15.000Z");
  assert.equal(status.deliveredCount, undefined);
  assert.equal(status.bouncedCount, undefined);
});

test("a scheduled email carries its time and zone", () => {
  const planned = send({ status: "QUEUED", state: "scheduled", fromAddress: null,
    scheduledAt: "2027-01-01T22:00:00.000Z", timeZone: "Australia/Sydney" });
  const status = toDeliveryStatus(planned);
  assert.equal(status.scheduledAt, "2027-01-01T22:00:00.000Z");
  assert.equal(status.timeZone, "Australia/Sydney");
  assert.match(describeEmailSend(planned), /2 Jan 2027.*09:00.*Australia\/Sydney/);
});

test("a publication still on UTC gets this device's time zone suggested", () => {
  const zone = (publication) => suggestedTimeZone(publication, "Asia/Kolkata");
  assert.equal(zone("Australia/Sydney"), "Australia/Sydney");
  assert.deepEqual(["UTC", "Etc/UTC", undefined, "Not/AZone"].map(zone), Array(4).fill("Asia/Kolkata"));
  assert.match(sendTimeText("2026-12-25T22:00:00.000Z", "Asia/Kolkata"), /26 Dec 2026.*03:30 \(Asia\/Kolkata\)/);
});

test("a failed email says why, and whether it can start over", () => {
  const stopped = toDeliveryStatus(send({ status: "FAILED", state: "failed", failedCount: 2, lastError: "Quota reached." }));
  assert.equal(stopped.message, "Quota reached. 2 emails couldn’t be sent.");
  assert.equal(stopped.canStartOver, undefined);
  assert.equal(toDeliveryStatus(send({ state: "failed", canStartOver: true, fromAddress: null })).canStartOver, true);
});

test("the Send button follows the post's email", () => {
  const label = (state) => sendButtonLabel(state && { sendId: "s1", state, scheduledAt: null });
  assert.deepEqual([undefined, "scheduled", "sending", "sent", "failed"].map(label),
    ["Send", "Scheduled", "Sending", "Sent", "Send"]);
  assert.match(describeEmailSend(null), /Use Send/);
  assert.match(describeEmailSend(null, false), /A Member can email it/);
});
