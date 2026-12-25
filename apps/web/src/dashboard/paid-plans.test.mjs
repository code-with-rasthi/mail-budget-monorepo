import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import {
  isCheckoutAvailable, offerDescription, offerLink, offerStatus, planPriceChanges, planPriceChangeSummary,
  planEditPatch, planPricePatch, plansForReaderSale, priceChangeNotice, readerPreviewState, readPlanOffers,
} from "./paid-plans-management.ts";
import { draftFromPlan, estimateEarnings, money, newPlanDraft, planErrors, planFromDraft, planPrice, planPriceChange, trialDays } from "./paid-plans.ts";

const apiCalls = [];
globalThis.__paidPlansApiCalls = apiCalls;
const apiMock = `export const api = async (path, options = {}) => {
  globalThis.__paidPlansApiCalls.push({ path, method: options.method ?? "GET", body: options.body });
  return { id: "plan-1", status: "LIVE", name: "Example Plus", monthlyCents: 1000, yearlyCents: 12000, currency: "USD", benefits: ["No ads"], trialDays: 0 };
};`;
const asModule = (source) => "data:text/javascript," + encodeURIComponent(source);
register(
  asModule(`export const resolve = (name, context, next) => name === "@/lib/api"
    ? { url: ${JSON.stringify(asModule(apiMock))}, shortCircuit: true }
    : next(name, context);`),
);
const { savePlan } = await import("./paid-plans-api.ts");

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

const plan = {
  id: "plan-1", status: "DRAFT", name: "Example Plus", monthlyCents: 899, yearlyCents: 8000, currency: "USD",
  benefits: ["No ads"], trialDays: 14,
};

test("a saved plan opens in the form and saves back unchanged", () => {
  const { id, status, ...input } = plan;
  assert.deepEqual(planFromDraft(draftFromPlan(plan)), input, id + status);
});

test("prices are saved as whole cents, and an unfinished draft has none", () => {
  const cents = (monthly, yearly = "") => {
    const { monthlyCents, yearlyCents } = planFromDraft({ ...newPlanDraft(), monthly, yearly });
    return [monthlyCents, yearlyCents];
  };
  assert.deepEqual(cents("8,99"), [899, 10788]);
  assert.deepEqual(cents("19.99", "1.15"), [1999, 115]);
  assert.deepEqual(cents(""), [null, null]);
  assert.deepEqual(planFromDraft(draftFromPlan({ ...plan, monthlyCents: null, yearlyCents: null })).monthlyCents, null);
});

test("a yearly price of twelve months keeps following the monthly price", () => {
  const draft = draftFromPlan({ ...plan, monthlyCents: 500, yearlyCents: 6000 });
  assert.equal(draft.yearly, "");
  assert.equal(planFromDraft({ ...draft, ...planPriceChange("monthly", "6") }).yearlyCents, 7200);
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

test("monthly edits recalculate a custom yearly price", () => {
  const draft = { ...newPlanDraft(), monthly: "20", ...planPriceChange("yearly", "200") };
  const restored = { ...draft };
  assert.equal(planPrice(restored, "yearly"), 200);

  const edited = { ...restored, ...planPriceChange("monthly", "25") };
  assert.equal(planPrice(edited, "yearly"), 300);
  assert.equal(planPrice({ ...edited, ...planPriceChange("yearly", "270") }, "yearly"), 270);
  assert.equal(planPrice({ ...restored, ...planPriceChange("monthly", "") }, "yearly"), 0);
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

test("free trials offer seven or fourteen days, or none", () => {
  assert.deepEqual(trialDays, [7, 14]);
  assert.equal(draftFromPlan(plan).days, 14);
  assert.deepEqual([draftFromPlan({ ...plan, trialDays: 0 })].map(({ trial, days }) => [trial, days]), [[false, 7]]);
  assert.equal(planFromDraft({ ...newPlanDraft(), trial: true }).trialDays, 7);
  assert.equal(planFromDraft(newPlanDraft()).trialDays, 0);
});

test("a monthly edit shows the recalculated yearly amount before and after saving", () => {
  const previous = { ...newPlanDraft(), monthly: "8", yearly: "80" };
  const next = { ...previous, ...planPriceChange("monthly", "10") };
  assert.deepEqual(planPriceChanges(previous, next), [
    { period: "monthly", from: 8, to: 10 },
    { period: "yearly", from: 80, to: 120 },
  ]);
  assert.equal(
    planPriceChangeSummary(previous, next),
    "Monthly price changes from $8 to $10. Yearly price changes from $80 to $120. The yearly price is calculated from the monthly price × 12.",
  );
  assert.deepEqual(priceChangeNotice(previous, next), {
    title: "The monthly price is now $10",
    detail: "The yearly price is now $120.",
  });
  const yearlyEdit = { ...previous, ...planPriceChange("yearly", "100") };
  assert.equal(planPriceChangeSummary(previous, yearlyEdit), "Yearly price changes from $80 to $100.");
  assert.equal(priceChangeNotice(previous, yearlyEdit).title, "The yearly price is now $100");
  assert.equal(priceChangeNotice(previous, yearlyEdit).detail, undefined);
});

test("the full editor only writes fields the admin changed", () => {
  const before = draftFromPlan(plan);
  const same = { ...before, benefits: [...before.benefits], name: "  " + plan.name };
  assert.equal(planEditPatch(plan, same), null);
  const unfinished = { ...plan, yearlyCents: null };
  assert.deepEqual(planEditPatch(unfinished, draftFromPlan(unfinished)), { yearlyCents: 10788 });
  assert.deepEqual(planEditPatch(plan, { ...before, yearly: "95" }), { yearlyCents: 9500 });
  assert.deepEqual(planEditPatch(plan, { ...before, trial: false, benefits: [], name: "Updated" }),
    { trialDays: 0, benefits: [], name: "Updated" });
});

test("price change patch sends only changed price fields and skips no-op writes", async () => {
  const previous = { ...newPlanDraft(), name: "Stale Name", monthly: "8", yearly: "80", benefits: ["Stale"] };

  const monthlyRecalc = { ...previous, ...planPriceChange("monthly", "10") };
  assert.deepEqual(planPricePatch(previous, monthlyRecalc), { monthlyCents: 1000, yearlyCents: 12000 });

  const yearlyOnly = { ...previous, ...planPriceChange("yearly", "100") };
  assert.deepEqual(planPricePatch(previous, yearlyOnly), { yearlyCents: 10000 });

  const monthlyOnly = { ...previous, monthly: "10", yearly: "80" };
  assert.deepEqual(planPricePatch(previous, monthlyOnly), { monthlyCents: 1000 });

  // Re-formatted or unchanged values produce no patch.
  assert.equal(planPricePatch(previous, { ...previous, monthly: "8.00", yearly: "80.00" }), null);
  assert.equal(planPriceChangeSummary(previous, { ...previous, monthly: "8.00", yearly: "80.00" }), null);
  const autoYearly = { ...newPlanDraft(), monthly: "8", yearly: "" };
  assert.equal(planPricePatch(autoYearly, { ...autoYearly, yearly: "96" }), null);

  apiCalls.length = 0;
  await savePlan("pub-1", "plan-1", planPricePatch(previous, yearlyOnly));
  await savePlan("pub-1", "plan-1", planPricePatch(previous, monthlyRecalc));
  await savePlan("pub-1", null, planFromDraft(previous));
  assert.deepEqual(apiCalls, [
    { path: "/publications/pub-1/paid-plans/plan-1", method: "PATCH", body: { yearlyCents: 10000 } },
    { path: "/publications/pub-1/paid-plans/plan-1", method: "PATCH", body: { monthlyCents: 1000, yearlyCents: 12000 } },
    { path: "/publications/pub-1/paid-plans", method: "POST", body: planFromDraft(previous) },
  ]);
});

test("reader preview matches checkout forSale: all live plans only when payments are available and READY", () => {
  const liveOne = { ...plan, id: "live-1", status: "LIVE", name: "Plus", monthlyCents: 800, yearlyCents: 8000 };
  const liveTwo = { ...plan, id: "live-2", status: "LIVE", name: "Patron", monthlyCents: 2000, yearlyCents: 20000 };
  const draftPlan = { ...plan, id: "draft-1", status: "DRAFT", name: "Draft" };
  const all = [liveOne, draftPlan, liveTwo];

  const ready = { available: true, status: "READY" };
  assert.equal(isCheckoutAvailable(ready), true);
  assert.deepEqual(plansForReaderSale(all, ready).map(({ id }) => id), ["live-1", "live-2"]);
  const readyState = readerPreviewState(all, ready, true);
  assert.equal(readyState.status, "ready");
  assert.deepEqual(readyState.plans.map(({ id }) => id), ["live-1", "live-2"]);

  // Payments unavailable hides all live plans even if status were READY.
  const unavailable = { available: false, status: "READY" };
  assert.equal(isCheckoutAvailable(unavailable), false);
  assert.deepEqual(plansForReaderSale(all, unavailable), []);
  assert.equal(readerPreviewState(all, unavailable, true).reason, "stripe-unavailable");

  // Stripe not READY hides all live plans and adapts copy by Owner vs Admin.
  for (const status of ["NOT_CONNECTED", "NEEDS_INFORMATION", "IN_REVIEW"]) {
    assert.deepEqual(plansForReaderSale(all, { available: true, status }), []);
    assert.equal(readerPreviewState(all, { available: true, status }, true).reason, "stripe-not-ready");
  }
  const ownerNeedsSetup = readerPreviewState(all, { available: true, status: "NEEDS_INFORMATION" }, true);
  const adminNeedsSetup = readerPreviewState(all, { available: true, status: "NEEDS_INFORMATION" }, false);
  assert.match(ownerNeedsSetup.title, /Finish setting up Stripe/);
  assert.match(adminNeedsSetup.description, /Owner/);

  // READY with only drafts shows an empty state.
  const emptyState = readerPreviewState([draftPlan], ready, true);
  assert.equal(emptyState.status, "empty");
  assert.equal(emptyState.reason, "no-live-plans");
  assert.deepEqual(emptyState.plans, []);

  // Offers cannot be shared when checkout is unavailable even if their plan is LIVE.
  const availableIdsWhenNotReady = new Set(plansForReaderSale([liveOne], { available: true, status: "IN_REVIEW" }).map(({ id }) => id));
  assert.equal(offerStatus({ ...offer, planId: liveOne.id }, availableIdsWhenNotReady, "2027-01-15"), "unavailable");
});

const offer = {
  id: "b03e34de-2d2f-44fe-8afb-8cac0544043c", planId: "plan-1", name: "Winter welcome!", kind: "discount",
  percent: 20, months: 3, days: 14, ends: "2027-01-15", audience: "link", ended: false,
};

test("offer previews restore valid records and skip malformed entries", () => {
  assert.deepEqual(readPlanOffers(JSON.stringify({ offers: [offer] })), [offer]);
  const stored = { plans: [null], offers: [
    null, { planId: "plan-1" }, { ...offer, id: 1 }, { ...offer, id: "winter-welcome" }, { ...offer, planId: "" }, { ...offer, name: null },
    { ...offer, kind: "coupon" }, { ...offer, percent: "20" }, { ...offer, months: -1 }, { ...offer, days: 5 },
    { ...offer, ends: "tomorrow" }, { ...offer, ends: "2027-02-30" }, { ...offer, audience: "all" },
    { ...offer, ended: "false" }, offer,
  ] };
  assert.deepEqual(readPlanOffers(JSON.stringify(stored)), [offer]);
  assert.deepEqual(readPlanOffers('{"plans":[null],"offers":[]}'), []);
  assert.deepEqual(readPlanOffers("{"), []);
  assert.deepEqual(readPlanOffers(null), []);
});

test("example offer links use the opaque identifier and never the internal name", () => {
  const link = offerLink(offer);
  assert.equal(link, `https://publication.example/plus/offers/${offer.id}`);
  assert.equal(offerLink({ ...offer, name: "A different private name" }), link);
  assert.ok(!link.includes("winter-welcome"));
  assert.equal(offerDescription(offer), "20% off for 3 months");
  assert.equal(offerDescription({ ...offer, kind: "free-days", days: 14 }), "14 free days");
});

test("offer previews can be shared only while their own plan is live and the offer has not ended", () => {
  const live = new Set([offer.planId]);
  assert.equal(offerStatus(offer, live, "2027-01-15"), "preview");
  assert.equal(offerStatus(offer, new Set(), "2027-01-15"), "unavailable");
  assert.equal(offerStatus(offer, new Set(["another-plan"]), "2027-01-15"), "unavailable");
  assert.equal(offerStatus(offer, live, "2027-01-16"), "ended");
  assert.equal(offerStatus({ ...offer, ended: true }, live, "2027-01-14"), "ended");
});
