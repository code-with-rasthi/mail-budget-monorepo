import test from "node:test";
import assert from "node:assert/strict";
import {
  ASSIGNABLE_ROLES,
  canDeletePost,
  canEditPost,
  canOpen,
  isUnavailable,
  navigation,
  navigationFor,
  ROLE_LABELS,
  roleLabel,
  settingsTabsFor,
} from "./access.ts";
import { permissionsFor } from "../../../api/src/access/permissions.ts";

const ROLES = { Owner: "OWNER", Admin: "ADMIN", Member: "EDITOR", Contributor: "WRITER" };
// The API's own matrix, so the menu can't drift from what the API allows.
const as = (role) => ({ permissions: permissionsFor(ROLES[role]), paymentsAvailable: true, publinnPlansEnabled: true });
const menu = (role) => navigationFor(as(role)).flatMap(({ links }) => links.map(({ label }) => label));

test("people see the four role names, never the stored ones", () => {
  for (const [label, stored] of Object.entries(ROLES)) {
    assert.equal(ROLE_LABELS[stored], label);
    assert.equal(roleLabel(stored.toLowerCase()), label);
  }
});

test("invitations offer every role except Owner, Contributor first, each with a short line", () => {
  assert.deepEqual(ASSIGNABLE_ROLES.map(({ label }) => label), ["Contributor", "Member", "Admin"]);
  for (const { value, label, summary } of ASSIGNABLE_ROLES) {
    assert.equal(ROLE_LABELS[value], label);
    assert.ok(summary.length > 10 && summary.length < 80);
  }
});

test("each role's menu holds only the pages it can use", () => {
  const everything = navigation.flatMap(({ links }) => links.filter(({ off }) => !off).map(({ label }) => label));
  assert.deepEqual(menu("Owner"), everything);
  assert.deepEqual(menu("Admin"), everything);
  assert.deepEqual(menu("Member"), everything.filter((label) => !["Domains", "Paid Plans"].includes(label)));
  assert.deepEqual(menu("Contributor"), ["Dashboard", "Posts", "Media", "Email Templates", "Publications"]);
  // No heading is left without links.
  assert.ok(navigationFor(as("Contributor")).every(({ links }) => links.length));
});

test("Paid Plans is hidden and closed until payments are available", () => {
  const owner = { ...as("Owner"), paymentsAvailable: false };
  const page = "/dashboard/paid-plans";
  assert.ok(!navigationFor(owner).some(({ links }) => links.some(({ href }) => href === page)));
  assert.equal(canOpen(owner, page), false);
  assert.equal(isUnavailable(owner, page), true);
  // An API from before this feature doesn't send the field.
  assert.equal(canOpen({ permissions: owner.permissions }, page), false);
  assert.equal(canOpen(as("Owner"), page), true);
  assert.equal(canOpen(as("Member"), page), false);
  assert.equal(isUnavailable(as("Member"), page), false);
  assert.equal(canOpen(owner, "/dashboard/domains"), true);
});

test("Automations stays hidden and closed until its setting is on", () => {
  assert.ok(!menu("Owner").includes("Automations"));
  for (const page of ["/dashboard/automations", "/dashboard/automations/new"]) {
    assert.equal(canOpen(as("Owner"), page), false);
    assert.equal(isUnavailable(as("Owner"), page), true);
  }
});

test("a hidden page can't be opened by its address either", () => {
  for (const page of ["subscribers", "website", "messages", "web-templates", "email", "domains", "settings"])
    assert.equal(canOpen(as("Contributor"), "/dashboard/" + page), false, page);
  for (const page of ["", "/posts", "/email-templates", "/media", "/publications"])
    assert.equal(canOpen(as("Contributor"), "/dashboard" + page), true, page);
  assert.equal(canOpen(as("Member"), "/dashboard/domains"), false);
  assert.equal(canOpen(as("Member"), "/dashboard/settings"), true);
  assert.equal(canOpen(as("Member"), "/dashboard/messages"), true);
  // Pages below another follow its rule.
  for (const page of ["segments", "segments/new"]) {
    assert.equal(canOpen(as("Contributor"), "/dashboard/subscribers/" + page), false, page);
    assert.equal(canOpen(as("Member"), "/dashboard/subscribers/" + page), true, page);
  }
  // Sample publications have no permissions and show everything.
  assert.equal(canOpen({}, "/dashboard/domains"), true);
});

test("every page's permission exists in the API", () => {
  const known = new Set(as("Owner").permissions);
  for (const { needs, label } of navigation.flatMap(({ links }) => links))
    assert.ok(!needs || known.has(needs), label);
});

test("only the Owner and Admins can open Paid Plans", () => {
  for (const role of ["Owner", "Admin", "Member", "Contributor"]) {
    assert.equal(canOpen(as(role), "/dashboard/paid-plans"), ["Owner", "Admin"].includes(role));
  }
});

test("each role sees its own settings, and the Publinn plan only while plans are on", () => {
  const tabs = (role) => settingsTabsFor(as(role)).map(({ value }) => value);
  const forMembers = ["general", "billing", "notifications", "welcome-email", "subscriber-onboarding"];
  assert.deepEqual(tabs("Member"), forMembers);
  for (const role of ["Owner", "Admin"])
    assert.deepEqual(tabs(role).filter((tab) => !forMembers.includes(tab)), ["team", "payments"]);
  for (const role of Object.keys(ROLES))
    for (const publinnPlansEnabled of [false, undefined])
      assert.ok(!settingsTabsFor({ ...as(role), publinnPlansEnabled }).some(({ value }) => value === "billing"), role);
  // The API lets only the Owner manage it.
  assert.deepEqual(Object.keys(ROLES).filter((role) => as(role).permissions.includes("publinnPlan.manage")), ["Owner"]);
});

test("a contributor's posts become view only once published", () => {
  const draft = { status: "DRAFT", publishedAt: null, createdById: "me" };
  const live = { ...draft, status: "PUBLISHED", publishedAt: "2026-01-01" };
  const taken = { ...live, status: "ARCHIVED" };
  const contributor = as("Contributor");
  assert.equal(canEditPost(contributor, draft), true);
  assert.equal(canEditPost(contributor, { ...draft, createdById: "other" }), true);
  assert.equal(canDeletePost(contributor, draft, "me"), true);
  assert.equal(canDeletePost(contributor, draft, "other"), false);
  for (const post of [live, taken]) {
    assert.equal(canEditPost(contributor, post), false);
    assert.equal(canDeletePost(contributor, post, "me"), false);
    for (const role of ["Owner", "Admin", "Member"]) {
      assert.equal(canEditPost(as(role), post), true);
      assert.equal(canDeletePost(as(role), post, "someone"), true);
    }
  }
});
