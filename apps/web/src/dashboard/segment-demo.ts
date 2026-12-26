import { readySegments } from "../components/dashboard/segment-presets.ts";
import { isActivityRule } from "../components/dashboard/segment-rule-language.ts";
import { createSampleSubscribers } from "./data.ts";
import type { CampaignAudience } from "./posts-api";
import type {
  Condition,
  Segment,
  SegmentInput,
  SegmentMember,
  SegmentPatch,
  SegmentRules,
  SegmentReaderPreview,
} from "./segments-api";

const prefix = "mail-budget:segment-demo:";
const day = 86_400_000;
type DemoReader = SegmentMember & { country?: string; acquisition?: string; pending?: boolean };
type Entry = Omit<Segment, "_count"> & { memberIds: string[] };
type DemoState = {
  segments: Entry[];
  readers: Record<string, DemoReader | null>;
  audiences: Record<string, CampaignAudience>;
};

const sizes = new Map<string, number>();
const seedCache = new Map<string, { count: number; readers: DemoReader[] }>();

export function registerDemoSegmentSizes(entries: { publicationId: string; count: number }[]) {
  for (const { publicationId, count } of entries) {
    sizes.set(publicationId, count);
    sessionStorage.setItem(prefix + "size:" + publicationId, String(count));
  }
}

export function readDemo(publicationId: string): DemoState {
  const raw = localStorage.getItem(prefix + publicationId);
  return raw ? (JSON.parse(raw) as DemoState) : { segments: [], readers: {}, audiences: {} };
}

export function writeDemo(publicationId: string, state: DemoState) {
  localStorage.setItem(prefix + publicationId, JSON.stringify(state));
}

function seedReaders(publicationId: string) {
  const savedCount = sessionStorage.getItem(prefix + "size:" + publicationId);
  const count = sizes.get(publicationId) ?? (savedCount === null ? 12480 : Number(savedCount));
  const cached = seedCache.get(publicationId);
  if (cached?.count === count) return cached.readers;

  const countries = ["US", "CA", "GB", "AU", "IN"];
  const readers: DemoReader[] = createSampleSubscribers(publicationId, count).map(
    (subscriber, index) => {
      const sent = subscriber.recentOpens?.sent ?? 0;
      const opens = subscriber.recentOpens?.opened ?? null;
      // These click observations are illustrative and only exist in the sample workspace.
      const clicks = sent ? index % 7 : null;
      return {
        id: subscriber.id,
        name: subscriber.name,
        email: subscriber.email,
        status:
          subscriber.status === "Unsubscribed"
            ? "UNSUBSCRIBED"
            : subscriber.status === "Pending"
              ? "SUPPRESSED"
              : "ACTIVE",
        pending: subscriber.status === "Pending",
        tier: subscriber.plan === "Paid" ? "PAID" : "FREE",
        source: (["WEBSITE", "IMPORT", "REFERRAL"] as const)[index % 3],
        acquisition: subscriber.source,
        subscribedAt: subscriber.joined + "T00:00:00Z",
        tags: index % 9 === 0 ? ["engaged"] : [],
        opens,
        openSample: sent,
        clicks,
        lastActive:
          opens || clicks ? new Date(Date.now() - (index % 45) * day).toISOString() : null,
        country: countries[index % countries.length],
      };
    },
  );
  seedCache.set(publicationId, { count, readers });
  return readers;
}

export function demoReaders(publicationId: string, state = readDemo(publicationId)) {
  const indexed = new Map(seedReaders(publicationId).map((reader) => [reader.id, reader]));
  for (const [id, reader] of Object.entries(state.readers)) {
    if (reader) indexed.set(id, reader);
    else indexed.delete(id);
  }
  return [...indexed.values()];
}

function evaluate(reader: DemoReader, rule: Condition, now: number): boolean | null {
  const age = (now - Date.parse(reader.subscribedAt)) / day;
  const openAge = reader.lastActive ? (now - Date.parse(reader.lastActive)) / day : null;
  const inWindow = !rule.windowDays || openAge === null || openAge < rule.windowDays;
  const clicks = reader.clicks === null ? null : inWindow ? reader.clicks : 0;
  const opens = reader.opens === null ? null : inWindow ? reader.opens : 0;
  const percent = (n: number | null, d: number) => (d && n !== null ? (100 * n) / d : null);
  const fields: Record<string, string | number | null> = {
    status: reader.status,
    tier: reader.tier,
    source: reader.source,
    acquisition: reader.acquisition ?? reader.source,
    email: reader.email,
    name: reader.name,
    country: reader.country ?? null,
    region: null,
    city: null,
    clicks,
    opens,
    delivered: reader.openSample || null,
    bounces: reader.openSample ? Number(reader.status === "BOUNCED") : null,
    complaints: reader.openSample ? Number(reader.status === "COMPLAINED") : null,
    openRate: percent(opens, reader.openSample),
    clickRate: percent(clicks, reader.openSample),
    clickToOpenRate: percent(
      clicks === null || opens === null ? null : Math.min(clicks, opens),
      opens ?? 0,
    ),
    opensLastFive:
      reader.openSample && reader.opens !== null
        ? Math.min(5, Math.max(0, reader.opens - (reader.openSample - 5)))
        : null,
    subscribedAt: reader.subscribedAt.slice(0, 10),
    lastOpened: reader.opens ? openAge : null,
  };
  const value = rule.field === "tag" ? reader.tags : (fields[rule.field] ?? null);
  const expected = rule.value;
  if (rule.operator === "present" || rule.operator === "missing") {
    const present = value !== null && value !== "" && (!Array.isArray(value) || value.length > 0);
    return rule.operator === "present" ? present : !present;
  }
  // As in the API: an empty profile detail doesn't match, and unknown activity stays unknown.
  if (value === null)
    return isActivityRule(rule) ? null : ["isNot", "doesNotContain", "lacks"].includes(rule.operator);
  if (Array.isArray(value) && typeof expected === "string") {
    const has = value.some((item) => item.toLowerCase() === expected.toLowerCase());
    return rule.operator === "lacks" ? !has : has;
  }
  if (rule.operator === "withinDays" || rule.operator === "outsideDays") {
    const days = rule.field === "subscribedAt" ? age : openAge;
    return days === null || typeof expected !== "number"
      ? null
      : rule.operator === "withinDays"
        ? days >= 0 && days < expected
        : days >= expected;
  }
  if (typeof value === "number" && typeof expected === "number") {
    switch (rule.operator) {
      case "eq":
        return value === expected;
      case "gt":
        return value > expected;
      case "gte":
        return value >= expected;
      case "lt":
        return value < expected;
      case "lte":
        return value <= expected;
    }
  }
  if (typeof value !== "string") return null;
  const countryAliases: Record<string, string> = {
    "united states": "us",
    usa: "us",
    canada: "ca",
    "united kingdom": "gb",
    australia: "au",
    india: "in",
  };
  const country = (input: string) => countryAliases[input.toLowerCase()] ?? input.toLowerCase();
  const normalize = rule.field === "country" ? country : (text: string) => text.toLowerCase();
  const actual = normalize(value);
  if (rule.operator === "oneOf" && Array.isArray(expected))
    return expected.some((item) => actual === normalize(item));
  if (typeof expected !== "string") return null;
  const target = normalize(expected);
  switch (rule.operator) {
    case "is":
    case "on":
      return actual === target;
    case "isNot":
      return actual !== target;
    case "contains":
      return actual.includes(target);
    case "doesNotContain":
      return !actual.includes(target);
    case "before":
      return actual < target;
    case "after":
      return actual > target;
    default:
      return null;
  }
}

function check(mode: SegmentRules["match"], values: (boolean | null)[]) {
  if (mode === "all" && values.includes(false)) return false;
  if (mode !== "all" && values.includes(true)) return mode === "any";
  return values.includes(null) ? null : mode !== "any";
}

function matching(readers: DemoReader[], rules: SegmentRules) {
  const now = Date.now();
  return readers.filter(
    (reader) =>
      check(rules.match, [
        ...rules.conditions.map((rule) => evaluate(reader, rule, now)),
        ...rules.groups.map((group) =>
          check(
            group.match,
            group.conditions.map((rule) => evaluate(reader, rule, now)),
          ),
        ),
      ]) === true,
  );
}

export function demoPreview(
  publicationId: string,
  rules: SegmentRules,
  page?: { after?: string; limit: number },
): SegmentReaderPreview {
  const readers = demoReaders(publicationId);
  const matches = matching(readers, rules).sort((a, b) => a.id.localeCompare(b.id));
  const start = page?.after ? matches.findIndex(({ id }) => id === page.after) + 1 : 0;
  const sample = matches.slice(start, start + (page?.limit ?? 5));
  return {
    matches: matches.length,
    total: readers.length,
    measured: readers.filter((reader) => reader.openSample > 0).length,
    sample,
    next: start + sample.length < matches.length ? (sample.at(-1)?.id ?? null) : null,
    openRate: rate(matches, "opens"),
    clickRate: rate(matches, "clicks"),
    allReaders: { openRate: rate(readers, "opens"), clickRate: rate(readers, "clicks") },
  };
}

export function demoEntry(state: DemoState, id: string) {
  const entry = state.segments.find((segment) => segment.id === id);
  if (!entry) throw new Error("Segment not found.");
  return entry;
}

export function demoExportEntry(state: DemoState, id: string): Entry {
  const preset = readySegments.find((item) => item.id === id);
  if (!preset) return demoEntry(state, id);
  return {
    ...preset,
    type: "DYNAMIC",
    version: 1,
    calculatedAt: null,
    recalculateAfter: null,
    memberIds: [],
  };
}

export function demoMembers(readers: DemoReader[], entry: Entry) {
  if (entry.type === "DYNAMIC" && entry.rules) return matching(readers, entry.rules);
  const ids = new Set(entry.memberIds);
  return readers.filter(({ id }) => ids.has(id));
}

const eligible = (reader: DemoReader) => reader.status === "ACTIVE" && !reader.pending;
const rate = (readers: DemoReader[], key: "opens" | "clicks") => {
  const observed = readers.filter((reader) => reader[key] !== null && reader.openSample > 0);
  const sample = observed.reduce((total, reader) => total + reader.openSample, 0);
  return sample
    ? (observed.reduce((total, reader) => total + (reader[key] ?? 0), 0) / sample) * 100
    : null;
};

function view(entry: Entry, members: DemoReader[]): Segment {
  const { id, name, description, type, rules, version, calculatedAt, recalculateAfter } = entry;
  return {
    id,
    name,
    description,
    type,
    rules,
    version,
    calculatedAt,
    recalculateAfter,
    _count: { members: members.length },
    openRate: rate(members, "opens"),
  };
}

export function demoList(publicationId: string) {
  const state = readDemo(publicationId);
  const readers = demoReaders(publicationId, state);
  return state.segments.map((entry) => view(entry, demoMembers(readers, entry)));
}

export function demoOverview(publicationId: string, id: string) {
  const state = readDemo(publicationId);
  const entry = demoEntry(state, id);
  const members = demoMembers(demoReaders(publicationId, state), entry);
  return {
    segment: view(entry, members),
    active: members.filter(eligible).length,
    unsubscribed: members.filter((reader) => reader.status === "UNSUBSCRIBED").length,
    openRate: rate(members, "opens"),
    clickRate: rate(members, "clicks"),
    clickToOpenRate: null,
  };
}

export function demoOptions(publicationId: string) {
  const readers = demoReaders(publicationId);
  const countries = new Map<string, number>();
  for (const { country } of readers)
    if (country) countries.set(country, (countries.get(country) ?? 0) + 1);
  return {
    countries: [...countries].map(([country, count]) => ({ country, count })),
    tags: [...new Set(readers.flatMap(({ tags }) => tags))],
    fields: [],
    posts: [],
  };
}

export function demoMemberPage(publicationId: string, id: string, q: string, after?: string) {
  const state = readDemo(publicationId);
  const query = q.trim().toLowerCase();
  const members = demoMembers(demoReaders(publicationId, state), demoEntry(state, id)).filter(
    ({ name, email }) =>
      !query || (name ?? "").toLowerCase().includes(query) || email.toLowerCase().includes(query),
  );
  const start = after ? members.findIndex(({ id: key }) => key === after) + 1 : 0;
  const items = members.slice(start, start + 50);
  return { items, next: start + items.length < members.length ? (items.at(-1)?.id ?? null) : null };
}

export function demoSave(publicationId: string, input: SegmentInput | SegmentPatch, id?: string) {
  const state = readDemo(publicationId);
  const current = id ? demoEntry(state, id) : undefined;
  const name = input.name?.trim() ?? current?.name;
  if (!name) throw new Error("Give the segment a name.");
  if (current && (!("version" in input) || current.version !== input.version))
    throw new Error("The segment changed. Reopen it and try again.");
  if (
    state.segments.some(
      (segment) => segment.id !== id && segment.name.toLowerCase() === name.toLowerCase(),
    )
  ) {
    throw new Error("A segment with that name already exists.");
  }
  const type = input.type ?? current?.type ?? "DYNAMIC";
  const rules = type === "MANUAL" ? null : (input.rules ?? current?.rules ?? null);
  const readers = demoReaders(publicationId, state);
  const changed =
    !current || current.type !== type || JSON.stringify(current.rules) !== JSON.stringify(rules);
  const entry: Entry = {
    id: current?.id ?? crypto.randomUUID(),
    name,
    type,
    rules,
    description: input.description ?? current?.description ?? "",
    version: (current?.version ?? 0) + 1,
    calculatedAt: changed ? new Date().toISOString() : (current?.calculatedAt ?? null),
    recalculateAfter: type === "DYNAMIC" ? new Date(Date.now() + day).toISOString() : null,
    memberIds:
      changed && rules ? matching(readers, rules).map(({ id }) => id) : (current?.memberIds ?? []),
  };
  state.segments = current
    ? state.segments.map((item) => (item.id === id ? entry : item))
    : [entry, ...state.segments];
  writeDemo(publicationId, state);
  return view(entry, demoMembers(readers, entry));
}

export function demoSegmentAction(
  publicationId: string,
  id: string,
  action: "recalculate" | "duplicate",
) {
  const state = readDemo(publicationId);
  const entry = demoEntry(state, id);
  const readers = demoReaders(publicationId, state);
  if (action === "duplicate") {
    let name = "Copy of " + entry.name;
    for (let suffix = 2; state.segments.some((segment) => segment.name === name); suffix++)
      name = "Copy of " + entry.name + " (" + suffix + ")";
    const copy = { ...entry, id: crypto.randomUUID(), name, version: 1 };
    state.segments.unshift(copy);
    writeDemo(publicationId, state);
    return view(copy, demoMembers(readers, copy));
  }
  entry.calculatedAt = new Date().toISOString();
  entry.recalculateAfter = new Date(Date.now() + day).toISOString();
  writeDemo(publicationId, state);
  return view(entry, demoMembers(readers, entry));
}

export function demoDelete(publicationId: string, id: string) {
  const state = readDemo(publicationId);
  state.segments = state.segments.filter((segment) => segment.id !== id);
  writeDemo(publicationId, state);
}

export function demoBulk(publicationId: string, id: string, action: string, tag?: string) {
  const state = readDemo(publicationId);
  const members = demoMembers(demoReaders(publicationId, state), demoEntry(state, id));
  const tagName = tag?.trim();
  const tagKey = tagName?.toLowerCase();
  const sameTag = (name: string) => name.trim().toLowerCase() === tagKey;
  let count = 0;
  for (const reader of members) {
    if (action === "delete") {
      state.readers[reader.id] = null;
    } else if (action === "unsubscribe" && eligible(reader)) {
      state.readers[reader.id] = { ...reader, status: "UNSUBSCRIBED" };
    } else if (action === "tag" && tagName && !reader.tags.some(sameTag)) {
      state.readers[reader.id] = { ...reader, tags: [...reader.tags, tagName] };
    } else if (action === "untag" && tagName && reader.tags.some(sameTag)) {
      state.readers[reader.id] = { ...reader, tags: reader.tags.filter((name) => !sameTag(name)) };
    } else {
      continue;
    }
    count++;
  }
  if (count) writeDemo(publicationId, state);
  return { count };
}

export function demoCampaignCount(publicationId: string, selection: CampaignAudience) {
  const state = readDemo(publicationId);
  const readers = demoReaders(publicationId, state);
  const ids = (segments: string[]) =>
    new Set(
      segments.flatMap((id) =>
        demoMembers(readers, demoEntry(state, id)).map((reader) => reader.id),
      ),
    );
  const included = ids(selection.emailIncludeSegments);
  const excluded = ids(selection.emailExcludeSegments);
  return {
    count: readers.filter(
      (reader) =>
        eligible(reader) &&
        (selection.audience === "EVERYONE" || selection.audience === reader.tier) &&
        (!selection.emailIncludeSegments.length || included.has(reader.id)) &&
        !excluded.has(reader.id),
    ).length,
  };
}

export function demoSavedAudience(publicationId: string, postId: string) {
  return readDemo(publicationId).audiences[postId];
}

export function saveDemoAudience(
  publicationId: string,
  postId: string,
  audience: CampaignAudience,
) {
  const state = readDemo(publicationId);
  state.audiences[postId] = audience;
  writeDemo(publicationId, state);
}
