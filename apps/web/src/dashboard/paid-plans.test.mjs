import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import {
  isCheckoutAvailable, offerDescription, offerLink, offerStatus, planPriceChanges, planPriceChangeSummary,
  planEditPatch, planPricePatch, plansForReaderSale, priceChangeNotice, readerPreviewState, readPlanOffers,
  shouldShowPaidPlansManagement,
} from "./paid-plans-management.ts";
import {
  billingPeriodLabel, formatCurrency, formatFailedCards, formatMonthBar, formatPaymentDate,
  formatReaderChange, formatReaderCount, formatReaderShare, formatSignedCurrency,
  formatStoppedPercent, formatUtcDay, hasNoPaymentsEver, mergePaymentItems,
  paymentReaderDisplay, paymentStatusMeta, payoutNotice, showEmptyPayoutNotice,
} from "./paid-plans-overview.ts";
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
const { getPaymentOverview, getPaymentPayout, listPaymentHistory, savePlan } = await import("./paid-plans-api.ts");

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

test("overview money formatting drops decimals for whole units, keeps two otherwise, and handles zero-decimal currencies", () => {
  assert.equal(formatCurrency(2488000, "USD"), "$24,880");
  assert.equal(formatCurrency(1426, "USD"), "$14.26");
  assert.equal(formatCurrency(1450, "USD"), "$14.50");
  assert.equal(formatCurrency(800, "USD", true), "$8.00");
  assert.equal(formatCurrency(8000, "USD", true), "$80.00");
  assert.equal(formatCurrency(0, "USD"), "$0");
  assert.equal(formatCurrency(0, "USD", true), "$0.00");
  assert.equal(formatCurrency(1200, "EUR"), "€12");
  assert.equal(formatCurrency(1250, "EUR"), "€12.50");
  assert.equal(formatCurrency(500, "JPY"), "¥500");
  assert.equal(formatCurrency(500, "JPY", true), "¥500");
  assert.equal(formatCurrency(1234, "UNKNOWN"), "UNKNOWN 12.34");

  assert.equal(formatSignedCurrency(64000, "USD"), "+$640");
  assert.equal(formatSignedCurrency(-64000, "USD"), "-$640");
  assert.equal(formatSignedCurrency(1250, "USD"), "+$12.50");
  assert.equal(formatSignedCurrency(-1250, "USD"), "-$12.50");
  assert.equal(formatSignedCurrency(500, "JPY"), "+¥500");
  assert.equal(formatSignedCurrency(0, "USD"), null);
});

test("overview shares, deltas, stopped percent and plurals handle zero, singular and over-100% cases", () => {
  assert.equal(formatReaderChange(84), "+84 this month");
  assert.equal(formatReaderChange(-12), "-12 this month");
  assert.equal(formatReaderChange(0), null);

  assert.equal(formatReaderShare(3210, 12480), "26% of your 12,480 readers");
  assert.equal(formatReaderShare(1, 1), "100% of your 1 reader");
  assert.equal(formatReaderShare(0, 10), "0% of your 10 readers");
  assert.equal(formatReaderShare(5, 0), null);
  assert.equal(formatReaderShare(11, 10), null);

  assert.equal(formatStoppedPercent(1.3), "1.3% of your paid readers");
  assert.equal(formatStoppedPercent(12), "12% of your paid readers");
  assert.equal(formatStoppedPercent(0), null);
  assert.equal(formatStoppedPercent(null), null);

  assert.equal(formatReaderCount(0), "0 paid readers");
  assert.equal(formatReaderCount(1), "1 paid reader");
  assert.equal(formatReaderCount(3210), "3,210 paid readers");
});

test("month bar labels parse YYYY-MM in UTC without timezone drift", () => {
  assert.deepEqual(formatMonthBar("2026-01"), { short: "Jan", compact: "Jan 2026", full: "January 2026" });
  assert.deepEqual(formatMonthBar("2026-12"), { short: "Dec", compact: "Dec 2026", full: "December 2026" });
  assert.deepEqual(formatMonthBar("2027-03"), { short: "Mar", compact: "Mar 2027", full: "March 2027" });
});

test("failed cards copy handles singular, plural, scheduled retry date and missing retry date", () => {
  const localNoon = (year, month, day) => new Date(year, month - 1, day, 12).toISOString();
  const now = new Date(2026, 11, 26, 12);
  assert.equal(formatFailedCards({ readers: 0, nextAttemptAt: null }, now), null);
  assert.deepEqual(formatFailedCards({ readers: 1, nextAttemptAt: localNoon(2026, 12, 27) }, now), {
    title: "1 card did not go through",
    detail: "Stripe will try again on Dec 27.",
  });
  assert.deepEqual(formatFailedCards({ readers: 6, nextAttemptAt: null }, now), {
    title: "6 cards did not go through",
    detail: "Stripe is trying again.",
  });
  assert.equal(formatPaymentDate(localNoon(2025, 11, 5), now), "Nov 5, 2025");
  assert.equal(formatPaymentDate(localNoon(2026, 12, 24), now), "Dec 24");
});

test("payout notice prefers an active payout with UTC arrival date, else positive balances per currency", () => {
  assert.equal(formatUtcDay("2026-12-28T00:00:00.000Z"), "Dec 28");
  assert.deepEqual(
    payoutNotice({
      payout: { amount: 592000, currency: "USD", arrivesAt: "2026-12-28T00:00:00.000Z" },
      balance: [{ currency: "USD", amount: 1426 }],
    }),
    {
      kind: "payout",
      title: "$5,920 is on its way",
      detail: "Expected at your bank on Dec 28. Includes everything in your Stripe account.",
    },
  );
  assert.deepEqual(
    payoutNotice({
      payout: null,
      balance: [
        { currency: "USD", amount: 1426 },
        { currency: "JPY", amount: 1200 },
        { currency: "EUR", amount: 0 },
        { currency: "GBP", amount: -500 },
      ],
    }),
    {
      kind: "balance",
      lines: ["$14.26 is waiting in Stripe", "¥1,200 is waiting in Stripe"],
      detail: "It hasn’t been sent to your bank yet. Includes everything in your Stripe account.",
    },
  );
  assert.deepEqual(
    payoutNotice({ payout: null, balance: [{ currency: "USD", amount: 0 }, { currency: "USD", amount: -200 }] }),
    { kind: "none" },
  );
});

test("payment statuses, periods, reader display, empty detection and deduplication work as expected", () => {
  assert.deepEqual(paymentStatusMeta("PAID"), { label: "Paid", tone: "green" });
  assert.deepEqual(paymentStatusMeta("PARTLY_REFUNDED"), { label: "Partly refunded", tone: "blue" });
  assert.deepEqual(paymentStatusMeta("REFUNDED"), { label: "Refunded", tone: "gray" });
  assert.deepEqual(paymentStatusMeta("TRYING_AGAIN"), { label: "Trying again", tone: "yellow" });
  assert.deepEqual(paymentStatusMeta("FAILED"), { label: "Failed", tone: "red" });

  assert.equal(billingPeriodLabel("MONTHLY"), "Monthly");
  assert.equal(billingPeriodLabel("YEARLY"), "Yearly");

  assert.deepEqual(paymentReaderDisplay({ id: "r1", name: "Sara Malik", email: "sara@example.com" }), {
    primary: "Sara Malik", secondary: "sara@example.com", initials: "SM",
  });
  assert.deepEqual(paymentReaderDisplay({ id: "r2", name: null, email: "anon@example.com" }), {
    primary: "anon@example.com", secondary: null, initials: "AN",
  });
  assert.deepEqual(paymentReaderDisplay({ id: "r3", name: "   ", email: "blank@example.com" }), {
    primary: "blank@example.com", secondary: null, initials: "BL",
  });
  assert.deepEqual(paymentReaderDisplay(null), {
    primary: "Deleted reader", secondary: null, initials: null,
  });

  const zeroOverview = {
    paidReaders: { now: 0, changeThisMonth: 0 },
    totalReaders: 50,
    monthlyEarnings: { cents: 0, changeCents: 0, currency: "USD" },
    stoppedThisMonth: { readers: 0, percent: null },
    months: [{ month: "2026-11", paidReaders: 0 }, { month: "2026-12", paidReaders: 0 }],
    failedCards: { readers: 0, nextAttemptAt: null },
  };
  const sampleItem = {
    id: "pay-1", reader: null, planName: "Plus", billingPeriod: "MONTHLY",
    amountCents: 800, refundedCents: 0, currency: "USD", date: "2026-12-24T00:00:00Z", status: "PAID",
  };
  assert.equal(hasNoPaymentsEver(zeroOverview, { items: [], next: null }), true);
  assert.equal(hasNoPaymentsEver(zeroOverview, { items: [sampleItem], next: null }), false);
  assert.equal(
    hasNoPaymentsEver({ ...zeroOverview, months: [{ month: "2026-11", paidReaders: 1 }, { month: "2026-12", paidReaders: 0 }] }, { items: [], next: null }),
    false,
  );

  const merged = mergePaymentItems([sampleItem], [sampleItem, { ...sampleItem, id: "pay-2" }, { ...sampleItem, id: "pay-2" }]);
  assert.deepEqual(merged.map((item) => item.id), ["pay-1", "pay-2"]);
});

test("management stays open when plans are gone but payment history exists", () => {
  assert.equal(shouldShowPaidPlansManagement(0, false), false);
  assert.equal(shouldShowPaidPlansManagement(0, true), true);
  assert.equal(shouldShowPaidPlansManagement(1, false), true);
  assert.equal(shouldShowPaidPlansManagement(2, true), true);
});

test("empty-state payout panel stays hidden on first load, stays visible while retrying, and respects owner access", () => {
  const withPayout = { state: "ready", data: { payout: { amount: 5000, currency: "USD", arrivesAt: "2026-12-28T00:00:00.000Z" }, balance: [] } };
  const withBalance = { state: "ready", data: { payout: null, balance: [{ currency: "USD", amount: 1200 }] } };
  const empty = { state: "ready", data: { payout: null, balance: [] } };

  assert.equal(showEmptyPayoutNotice(true, { state: "loading" }, false), false);
  assert.equal(showEmptyPayoutNotice(true, { state: "loading" }, true), true);
  assert.equal(showEmptyPayoutNotice(true, { state: "error" }, false), true);
  assert.equal(showEmptyPayoutNotice(true, withPayout, false), true);
  assert.equal(showEmptyPayoutNotice(true, withBalance, false), true);
  assert.equal(showEmptyPayoutNotice(true, empty, false), false);

  assert.equal(showEmptyPayoutNotice(false, { state: "loading" }, true), false);
  assert.equal(showEmptyPayoutNotice(false, { state: "error" }, false), false);
  assert.equal(showEmptyPayoutNotice(false, withPayout, false), false);
});

test("overview, history and payout API helpers target the expected publication routes", async () => {
  apiCalls.length = 0;
  await getPaymentOverview("pub-1");
  await listPaymentHistory("pub-1", { limit: 1 });
  await listPaymentHistory("pub-1", { limit: 5 });
  await listPaymentHistory("pub-1", { status: "TRYING_AGAIN", after: "pay-5", limit: 25 });
  await getPaymentPayout("pub-1");
  assert.deepEqual(apiCalls, [
    { path: "/publications/pub-1/payments/overview", method: "GET", body: undefined },
    { path: "/publications/pub-1/payments/history?limit=1", method: "GET", body: undefined },
    { path: "/publications/pub-1/payments/history?limit=5", method: "GET", body: undefined },
    { path: "/publications/pub-1/payments/history?status=TRYING_AGAIN&after=pay-5&limit=25", method: "GET", body: undefined },
    { path: "/publications/pub-1/payments/payout", method: "GET", body: undefined },
  ]);
});
