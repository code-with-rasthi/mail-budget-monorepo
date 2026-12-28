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
    price: "$8", cadence: "a month", action: "Start 7 free days", terms: "Then $8 a month. Cancel any time.",
  });
  assert.deepEqual(planOffer({ ...plan, trialDays: 0, yearlyCents: 7950 }, "YEARLY"), {
    price: "$79.50", cadence: "a year", action: "Start now", terms: "$79.50 a year. Cancel any time.",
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

test("a paywall shows the real price, never the owner's old one", () => {
  const dear = { ...plan, name: "Gold", monthlyCents: 2000, trialDays: 0 };
  assert.equal(priceNote([dear]), "$20 a month.");
  assert.equal(priceNote([{ ...dear, trialDays: 7 }]), "7 days free, then $20 a month.");
  assert.equal(priceNote([dear, plan]), "Plans start at $8 a month.");

  const { paid } = livePaywall(undefined, "paid", [dear]);
  assert.equal(paid.heading, "Keep reading with Gold");
  assert.equal(paid.description, "Get the rest of this story, plus every paid story we send.");
  assert.equal(paid.note, "$20 a month.");

  const own = livePaywall({ paid: {
    heading: "Join the club", description: "We write slowly.\nOnly $5 a month! Try 14 days. Thank you.",
    action: "Start free trial", note: "Just $5.",
  } }, "paid", [dear]).paid;
  assert.equal(own.heading, "Join the club");
  assert.equal(own.description, "We write slowly.\nThank you.");
  assert.equal(own.action, "Unlock now");
  assert.equal(own.note, "$20 a month.");
});

test("a paywall without a known price promises nothing", () => {
  assert.equal(livePaywall(undefined, "paid", null).paid.note, "");
  const none = livePaywall(undefined, "paid", []).paid;
  assert.equal(none.heading, "Keep reading");
  assert.match(none.description, /no paid plan/);
  // Signing up is really free, so that paywall keeps all its words.
  assert.equal(livePaywall(undefined, "signIn", null).signIn.heading, "Keep reading for free");
});

test("the plan screen returns only to pages of the same website", () => {
  assert.equal(nextFrom(new URL(planPath("/articles/a?b=c&d"), "https://a.test").search), "/articles/a?b=c&d");
  for (const bad of ["https://evil.test", "//evil.test", "/\\evil.test", "/a/..//evil.test", ""])
    assert.equal(nextFrom("?next=" + encodeURIComponent(bad)), null);
});

test("a signed-in reader's token replaces the one of an earlier sign-up", () => {
  const saved = new Map();
  globalThis.window = { sessionStorage: { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) } };
  rememberSignup("s", { email: "a@b.test", token: "stand-in", next: "/" });
  rememberSignup("s", { email: "a@b.test", token: "real", next: "/x" }, { signedIn: true });
  assert.equal(readSignup("s").token, "real");
});
