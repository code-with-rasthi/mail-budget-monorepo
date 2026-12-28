import test from "node:test";
import assert from "node:assert/strict";
import { accountDetails } from "./reader-account.ts";

const plan = { name: "Gold", paymentFailed: false, cancelsAt: null };

test("the account page says what the reader really has", () => {
  assert.deepEqual(accountDetails({ tier: "FREE", plan: null }), { plan: "Free", status: "Active" });
  assert.deepEqual(accountDetails({ tier: "PAID", plan }), { plan: "Gold", status: "Active" });
  assert.deepEqual(accountDetails({ tier: "PAID", plan: null }), { plan: "Paid", status: "Active" });
  assert.equal(accountDetails({ tier: "PAID", plan: { ...plan, paymentFailed: true } }).status, "Payment failed");
  assert.equal(
    accountDetails({ tier: "PAID", plan: { ...plan, cancelsAt: "2027-01-31T23:30:00.000Z" } }).status,
    "Ends on January 31, 2027",
  );
});
