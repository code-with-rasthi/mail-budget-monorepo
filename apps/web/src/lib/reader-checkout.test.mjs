import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// Node can't run api.ts (it only strips types), so its two exports are stood in for here.
const api = `export const API_URL = "http://api.test";
export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    Object.assign(this, { status, code });
  }
}`;
const asModule = (source) => "data:text/javascript," + encodeURIComponent(source);
register(
  asModule(`export const resolve = (name, context, next) => name === "./api"
    ? { url: ${JSON.stringify(asModule(api))}, shortCircuit: true }
    : next(name, context);`),
);
const { planOffer, yearlyLabel, readSignup, rememberSignup, startCheckout, nextFrom, planPath } = await import("./reader-checkout.ts");
const { livePaywall, priceNote } = await import("../sites/live-paywall-copy.ts");
const { articlePaywall } = await import("../puck/website/article-paywall.ts");
const { siteLook } = await import("../sites/site-look.ts");

const plan = { id: "p", name: "Plus", monthlyCents: 800, yearlyCents: 8000, benefits: [], trialDays: 7 };

test("the yearly label says only what is really saved", () => {
  const label = (monthlyCents, yearlyCents) => yearlyLabel({ monthlyCents, yearlyCents });
  assert.equal(label(800, 8000), "Yearly, 2 months free");
  assert.equal(label(800, 8800), "Yearly, 1 month free");
  assert.equal(label(1550, 17000), "Yearly, save 8%");
  assert.equal(label(800, 9600), "Yearly");
  assert.equal(label(800, 9590), "Yearly");
  assert.equal(label(800, 12000), "Yearly");
});

test("the button and small text match the trial, period and price", () => {
  assert.deepEqual(planOffer(plan, "MONTHLY"), {
    price: "$8", cadence: "a month", action: "Start 7 free days", terms: "Then $8 a month.",
  });
  assert.deepEqual(planOffer({ ...plan, trialDays: 0, yearlyCents: 7950 }, "YEARLY"), {
    price: "$79.50", cadence: "a year", action: "Start now", terms: "$79.50 a year.",
  });
});

test("a tab remembers its sign-up for a while, and keeps an address's first token", (t) => {
  const saved = new Map();
  globalThis.window = { sessionStorage: {
    getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value),
  } };
  t.after(() => delete globalThis.window);
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  assert.equal(readSignup("noma"), null);
  assert.equal(rememberSignup("noma", { email: "a@x.test", token: "first", next: "/" }), true);
  rememberSignup("noma", { email: "a@x.test", token: "second", next: "/about" });
  assert.deepEqual(readSignup("noma"), { email: "a@x.test", token: "first", next: "/about", at: 1_000 });
  assert.equal(readSignup("other"), null);
  rememberSignup("noma", { email: "b@x.test", token: "third", next: "/" });
  assert.equal(readSignup("noma").token, "third");
  t.mock.timers.setTime(56 * 60_000);
  assert.equal(readSignup("noma"), null);
});

test("without storage there is no plan screen, and the sign-up goes on as before", (t) => {
  globalThis.window = { get sessionStorage() { throw new Error("blocked"); } };
  t.after(() => delete globalThis.window);
  assert.equal(rememberSignup("noma", { email: "a@x.test", token: "t", next: "/" }), false);
});

test("checkout sends only the reader's choice, and explains a refusal", async (t) => {
  const calls = [];
  let answer = new Response(JSON.stringify({ url: "https://checkout.test" }), { status: 200 });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return answer;
  });
  const choice = { token: "t", planId: "p", period: "YEARLY" };
  assert.equal(await startCheckout("noma", choice), "https://checkout.test");
  assert.deepEqual(calls, [{ url: "http://api.test/v1/public/sites/noma/checkout", body: choice }]);
  answer = new Response(JSON.stringify({ code: "plan_unavailable", message: "Gone." }), { status: 409 });
  await assert.rejects(startCheckout("noma", choice), { code: "plan_unavailable", message: "Gone." });
  answer = new Response("oops", { status: 502 });
  await assert.rejects(startCheckout("noma", choice), { message: "Something went wrong. Please try again." });
});

test("our screens take the website's own button colour and fonts", () => {
  const button = (buttonBackground) => ({ type: "SubscribeForm", props: { theme: { buttonBackground } } });
  const page = (...content) => [{ path: "/", data: { root: {}, content } }];
  const heading = { type: "Heading", props: { style: { font: "Lora" } } };
  const inSection = { type: "Section", props: { content: [heading, button("#1D4938")] } };
  const look = siteLook({ header: null, pages: page(inSection) });
  assert.equal(look.accent, "#1D4938");
  assert.match(look.headingFont, /lora/);
  // White words would not be readable on a pale button.
  assert.equal(siteLook({ header: null, pages: page(button("#FFFFFF"), button("#7B3030")) }).accent, "#7B3030");
  assert.equal(siteLook({ header: null, pages: [] }).accent, "#171717");
  const header = { root: { props: { siteAppearance: {
    colors: [{ source: "#1D4938", value: "#102A3A" }], headingFont: "Outfit",
  } } }, content: [] };
  const themed = siteLook({ header, pages: page(inSection) });
  assert.equal(themed.accent, "#102A3A");
  assert.match(themed.headingFont, /outfit/i);
});

const gold = { ...plan, name: "Gold", monthlyCents: 2000, trialDays: 0 };

test("the paywall's sample text becomes the real plan", () => {
  assert.equal(priceNote([gold]), "$20 a month.");
  assert.equal(priceNote([{ ...gold, trialDays: 14 }]), "14 days free, then $20 a month.");
  assert.equal(priceNote([gold, plan]), "Plans start at $8 a month.");

  const samples = articlePaywall();
  for (const saved of [
    undefined,
    // The editor saves the samples into the website, today's and the ones we shipped before.
    samples,
    { paid: { ...samples.paid, note: "Then $8 a month. Cancel any time." } },
  ]) {
    const { paid } = livePaywall(saved, "paid", [gold]);
    assert.equal(paid.heading, "Keep reading with Gold");
    assert.equal(paid.description, "Get the rest of this story, plus every paid story we send.");
    assert.equal(paid.note, "$20 a month.");
    assert.doesNotMatch(JSON.stringify(paid), /cancel/i);
  }
});

test("the owner's own paywall text is shown as they wrote it", () => {
  const own = {
    heading: "Join free for 14 days", description: "We write slowly.\nOnly $5 a month! Cancel any time.",
    action: "Start free trial", note: "Just $5.",
  };
  const { paid } = livePaywall({ paid: own }, "paid", [gold]);
  for (const field of Object.keys(own)) assert.equal(paid[field], own[field]);
  // Also when no plan is on sale, and when they left a text out on purpose.
  assert.equal(livePaywall({ paid: own }, "paid", []).paid.description, own.description);
  assert.equal(livePaywall({ paid: { note: "" } }, "paid", [gold]).paid.note, "");

  // Each text is judged by itself: one edit doesn't bring the other samples back.
  const mixed = livePaywall({ paid: { ...articlePaywall().paid, heading: "Join the club" } }, "paid", [gold]).paid;
  assert.equal(mixed.heading, "Join the club");
  assert.equal(mixed.note, "$20 a month.");
});

test("sample text promises nothing without a known price", () => {
  for (const plans of [null, []]) {
    const { paid } = livePaywall(undefined, "paid", plans);
    assert.equal(paid.heading, "Keep reading");
    assert.equal(paid.note, "");
    assert.doesNotMatch(paid.description, /free|\$/);
  }
  // Signing up is really free, so that paywall keeps all its words.
  assert.equal(livePaywall(undefined, "signIn", null).signIn.heading, "Keep reading for free");
});

test("the plan screen returns only to pages of the same website", () => {
  assert.equal(nextFrom(new URL(planPath("/articles/a?b=c&d"), "https://a.test").search), "/articles/a?b=c&d");
  assert.equal(nextFrom("?next=" + encodeURIComponent("/dashboard?x=1#y")), "/dashboard?x=1#y");
  for (const bad of [
    "https://evil.test", "//evil.test", "/\\evil.test", "/a/..//evil.test", "",
    "/\t/evil.test", "/\n/evil.test", "/\r/evil.test", "/\t/[bad", "//[bad",
  ])
    assert.equal(nextFrom("?next=" + encodeURIComponent(bad)), null);
  for (const bad of ["/%09/evil.test", "/%09/[bad"]) assert.equal(nextFrom("?next=" + bad), null);
  assert.equal(nextFrom(""), null);
});

test("a signed-in reader's token replaces the one of an earlier sign-up", () => {
  const saved = new Map();
  globalThis.window = { sessionStorage: { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) } };
  rememberSignup("s", { email: "a@b.test", token: "stand-in", next: "/" });
  rememberSignup("s", { email: "a@b.test", token: "real", next: "/x" }, { signedIn: true });
  assert.equal(readSignup("s").token, "real");
});
