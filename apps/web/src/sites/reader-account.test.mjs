import test from "node:test";
import assert from "node:assert/strict";
import { accountLabels, currentLabels } from "../components/editor/my-account-model.ts";
import { money } from "../lib/money.ts";
import { isSubscribeLink } from "../puck/website/subscribe-link.ts";
import { accountDetails, cancelTerms } from "./reader-account.ts";

const DATE = "2027-01-28T23:30:00.000Z";
const gold = {
  id: "1", name: "Gold", priceCents: 2000, currency: "USD", billingPeriod: "MONTHLY", status: "ACTIVE",
  paymentFailed: false, renewsAt: DATE, cancelsAt: null, canManage: true,
};
const statusOf = (more) => accountDetails({ tier: "PAID", plan: { ...gold, ...more } }).status;

test("the account page says what the reader really has", () => {
  assert.deepEqual(accountDetails({ tier: "FREE", plan: null }), { plan: "Free", status: "Active" });
  assert.deepEqual(accountDetails({ tier: "PAID", plan: null }), { plan: "Paid", status: "Active" });
  assert.deepEqual(accountDetails({ tier: "PAID", plan: gold }), {
    plan: "Gold: $20 per month", status: "Active, renews on January 28, 2027",
  });
  assert.equal(accountDetails({ tier: "PAID", plan: { ...gold, billingPeriod: "YEARLY", priceCents: 9950 } }).plan, "Gold: $99.50 per year");
});

test("the status covers trials, cancelled plans and failed payments", () => {
  assert.equal(statusOf({ status: "TRIALING" }), "Free trial, first payment on January 28, 2027");
  assert.equal(statusOf({ status: "TRIALING", renewsAt: null, cancelsAt: DATE }), "Free trial, ends on January 28, 2027");
  assert.equal(statusOf({ renewsAt: null, cancelsAt: DATE }), "Active, ends on January 28, 2027");
  assert.equal(statusOf({ renewsAt: null }), "Active");
  assert.equal(statusOf({ status: "PAST_DUE", paymentFailed: true }), "Payment failed");
  assert.equal(statusOf({ status: "PAST_DUE", paymentFailed: true, renewsAt: null, cancelsAt: DATE }), "Payment failed, ends on January 28, 2027");
  // Free again, but still with a plan to pay or to cancel.
  assert.deepEqual(accountDetails({ tier: "FREE", plan: { ...gold, status: "UNPAID", paymentFailed: true } }), {
    plan: "Gold: $20 per month", status: "Payment failed",
  });
});

test("cancelling says until when the reader keeps access, and never promises too much", () => {
  assert.match(cancelTerms(gold), /until January 28, 2027\. .*won’t be charged again/);
  assert.match(cancelTerms({ ...gold, renewsAt: null }), /until the end of the period you paid for/);
  const failed = cancelTerms({ ...gold, status: "PAST_DUE", paymentFailed: true });
  assert.doesNotMatch(failed, /won’t be charged/);
  assert.doesNotMatch(cancelTerms({ ...gold, status: "UNPAID", paymentFailed: true }), /can read paid posts/);
});

test("prices use the currency the reader pays in", () => {
  assert.equal(money(2000), "$20");
  assert.equal(money(850, "EUR"), "€8.50");
  assert.equal(money(500, "JPY"), "¥500");
});

test("websites saved earlier get the new button names, and owners' own words stay", () => {
  const { updateCard, ...earlier } = accountLabels;
  assert.equal(updateCard, "Update card");
  assert.deepEqual(currentLabels({ ...earlier, cancel: "Cancel paid plan" }), accountLabels);
  assert.equal(currentLabels({ ...earlier, cancel: "Stop paying" }).cancel, "Stop paying");
});

test("links that ask people to subscribe are recognised by address or words", () => {
  for (const link of [
    { label: "Subscribe →" }, { label: "Join", href: "#subscribe" }, { label: "Join", href: "/#subscribe" },
    { label: "Join", href: "/subscribe/plan?next=%2F" }, { label: "Join", href: "/subscribe" },
  ]) assert.equal(isSubscribeLink(link), true, JSON.stringify(link));
  for (const link of [
    { label: "Unsubscribe", href: "/bye" }, { label: "Our subscribers", href: "/subscribers" },
    { label: "Home", href: "/" }, { label: "Sign in", href: "/subscribe/sign-in" }, {},
  ]) assert.equal(isSubscribeLink(link), false, JSON.stringify(link));
});
