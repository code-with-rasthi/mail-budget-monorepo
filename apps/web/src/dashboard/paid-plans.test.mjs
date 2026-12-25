import test from "node:test";
import assert from "node:assert/strict";
import { offerDescription, offerEnded, offerLink, priceChangeNotice, readManagement } from "./paid-plans-management.ts";
import { estimateEarnings, money, newPlanDraft, paidPlanDraftKey, planErrors, planPrice, planPriceChange, readPlanDraft, trialDays } from "./paid-plans.ts";

test("a new draft previews zero for both prices and starts with the three default benefits", () => {
  const draft = newPlanDraft();
  assert.equal(money(planPrice(draft, "monthly")), "$0");
  assert.equal(money(planPrice(draft, "yearly")), "$0");
  assert.deepEqual(draft.benefits, [
    "Every paid story, every week",
    "The full archive",
    "One extra letter on Sundays",
  ]);
});

test("a saved draft restores the current step, removed benefits, unfinished custom text, and switches", () => {
  const draft = {
    ...newPlanDraft(),
    name: "Example Plus",
    phase: "saved",
    step: 2,
    monthly: "8",
    yearly: "80",
    benefits: [],
    custom: "Unfinished benefit",
    bank: "connected",
    placements: { signup: false, website: true, email: true },
  };
  assert.deepEqual(readPlanDraft(JSON.stringify(draft)), draft);
  assert.deepEqual(readPlanDraft("{"), newPlanDraft());
  assert.notEqual(paidPlanDraftKey("account-a", "publication-a"), paidPlanDraftKey("account-b", "publication-a"));
  assert.notEqual(paidPlanDraftKey("account-a", "publication-a"), paidPlanDraftKey("account-a", "publication-b"));
});

test("the calculator updates earnings for both conversion and monthly price", () => {
  assert.deepEqual(estimateEarnings(12480, 2, 8), { payingReaders: 250, monthlyEarnings: 2000 });
  assert.deepEqual(estimateEarnings(12480, 10, 20), { payingReaders: 1248, monthlyEarnings: 24960 });
});

test("the default yearly price follows the monthly price and rounds to whole cents", () => {
  const draft = { ...newPlanDraft(), monthly: "20" };
  assert.equal(money(planPrice(draft, "yearly"), true), "$240.00");
  assert.equal(money(planPrice({ ...draft, monthly: "8,99" }, "yearly"), true), "$107.88");
  assert.equal(planPrice({ ...draft, monthly: "" }, "yearly"), 0);
});

test("monthly edits recalculate a custom yearly price restored from a saved draft", () => {
  const draft = { ...newPlanDraft(), monthly: "20", ...planPriceChange("yearly", "200") };
  const restored = readPlanDraft(JSON.stringify(draft));
  assert.equal(planPrice(restored, "yearly"), 200);

  const edited = { ...restored, ...planPriceChange("monthly", "25") };
  assert.equal(planPrice(edited, "yearly"), 300);
  assert.equal(planPrice({ ...edited, ...planPriceChange("yearly", "270") }, "yearly"), 270);
  assert.equal(planPrice({ ...restored, ...planPriceChange("monthly", "") }, "yearly"), 0);
});

test("saved plans use USD even if their old draft used another currency", () => {
  const draft = readPlanDraft(JSON.stringify({ ...newPlanDraft(), currency: "EUR", monthly: "8.99" }));
  assert.equal(draft.currency, "USD");
  assert.equal(draft.monthly, "8.99");
  assert.equal(money(planPrice(draft, "yearly")), "$107.88");
});

test("free trials offer seven or fourteen days and older drafts fall back to seven", () => {
  assert.deepEqual(trialDays, [7, 14]);
  assert.equal(readPlanDraft(JSON.stringify({ ...newPlanDraft(), days: 30 })).days, 7);
  assert.equal(readPlanDraft(JSON.stringify({ ...newPlanDraft(), days: 14 })).days, 14);
});

test("the minimum price is shown in USD for entered prices", () => {
  const draft = { ...newPlanDraft(), name: "Example", monthly: "0.50" };
  assert.equal(planErrors(draft).monthly, "The lowest price is $1.");
  assert.equal(planErrors(draft).yearly, undefined);
  assert.equal(planErrors({ ...draft, monthly: "8", yearly: "0.50" }).yearly, "The lowest price is $1.");
  assert.deepEqual(planErrors({ ...newPlanDraft(), name: "Example", monthly: "1,50", yearly: "10" }), {
    name: undefined, monthly: undefined, yearly: undefined,
  });
});

test("management opens with the completed plan and restores local plan and offer edits", () => {
  const draft = { ...newPlanDraft(), phase: "complete", name: "Example Plus", monthly: "8" };
  const initial = readManagement(null, draft);
  assert.deepEqual(initial, { plans: [{ id: "first", draft, status: "active" }], offers: [] });
  const changed = { ...initial, plans: [{ ...initial.plans[0], status: "paused" }], offers: [{ id: "example" }] };
  assert.deepEqual(readManagement(JSON.stringify(changed), draft), changed);
  assert.deepEqual(readManagement("{", draft), initial);
});

test("price confirmation shows the changed price and describes who pays it in the preview", () => {
  const previous = { ...newPlanDraft(), monthly: "8", yearly: "80" };
  const monthlyEdit = { ...previous, monthly: "10" };
  assert.deepEqual(priceChangeNotice(previous, monthlyEdit, false), {
    title: "The price is now $10",
    detail: "In this preview, current readers still pay $8 a month.",
  });
  assert.equal(priceChangeNotice(previous, monthlyEdit, true).detail, "In this preview, the change applies to all paid readers.");
  assert.deepEqual(priceChangeNotice(previous, { ...previous, yearly: "100" }, false), {
    title: "The yearly price is now $100",
    detail: "In this preview, current readers still pay $80 a year.",
  });
});

test("offers have readable terms, unique example links, and expire after their end date", () => {
  const offer = { id: "12345678-demo", name: "Winter welcome!", kind: "discount", percent: 20, months: 3, ends: "2027-01-15", ended: false };
  assert.equal(offerDescription(offer), "20% off for 3 months");
  assert.equal(offerDescription({ ...offer, kind: "free-days", days: 14 }), "14 free days");
  assert.equal(offerLink(offer), "https://publication.example/plus/winter-welcome-123456");
  assert.equal(offerEnded(offer, "2027-01-15"), false);
  assert.equal(offerEnded(offer, "2027-01-16"), true);
  assert.equal(offerEnded({ ...offer, ended: true }, "2027-01-14"), true);
});
