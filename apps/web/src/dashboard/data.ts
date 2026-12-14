import type {
  DashboardState,
  Publication,
  Post,
  Subscriber,
  Asset,
  DashboardTemplate,
  WebsiteSettings,
  Member,
  Analytics,
} from "./model";
export const defaultPublication: Publication = {
  id: "your-publication",
  name: "Your Publication",
  description:
    "A little perspective, delivered to your inbox. Ideas, stories and discoveries for curious minds.",
  slug: "your-publication",
  color: "#fa6b43",
  sender: "The editorial team",
  replyTo: "hello@example.com",
  logo: "YP",
  notifications: true,
  weeklyReport: true,
};
const titles = [
  "Three stories that matter today",
  "Inside the new housing plan",
  "The quiet return of the corner shop",
  "Reader questions, answered",
  "What the rate cut means for you",
  "Year in review (outline)",
  "The people shaping our city",
  "A slower kind of Sunday",
  "Five things worth your time",
  "Notes from the editorial desk",
  "The week ahead",
  "An idea worth sharing",
];
const names = [
  "Olivia Rhye",
  "Phoenix Baker",
  "Lana Steiner",
  "Demi Wilkinson",
  "Drew Cano",
  "Natali Craig",
  "Orlando Diggs",
  "Andi Lane",
  "Kate Morrison",
  "Zain Ahmed",
  "Ayesha Khan",
  "Noah Williams",
];
const templates: DashboardTemplate[] = [
  {
    id: "cloudline",
    publicationId: null,
    name: "Cloudline",
    kind: "Web",
    style: "cloud",
    description: "A bright home for your next big idea.",
    preview: { image: "/templates/cloudline/previews/hero.webp", href: "/templates/cloudline" },
    collection: "Editorial",
    tags: ["Newsletter", "Blog"],
  },
  {
    id: "modern",
    publicationId: null,
    name: "Modern",
    kind: "Web",
    style: "studio",
    description:
      "A bright, engaging hero section, a grid showcasing the latest posts, and a simple newsletter sign-up form.",
    preview: { image: "/templates/logoipsum/previews/hero.svg", href: "/templates/logoipsum" },
    collection: "Editorial",
    tags: ["Newsletter"],
  },
  {
    id: "fieldnotes",
    publicationId: null,
    name: "Fieldnotes",
    kind: "Blog",
    style: "editorial",
    description: "A thoughtful, editorial reading experience.",
    collection: "Editorial",
    tags: ["Blog", "Personal"],
  },
  {
    id: "studio",
    publicationId: null,
    name: "Studio",
    kind: "Web",
    style: "studio",
    description: "Bold stories. A lasting impression.",
    collection: "Loud & Clear",
    tags: ["Personal", "Blog"],
  },
  {
    id: "weekly-letter",
    publicationId: null,
    name: "Weekly Letter",
    kind: "Newsletter",
    style: "letter",
    description: "Your stories, beautifully delivered.",
  },
  {
    id: "daily-brief",
    publicationId: null,
    name: "Daily Brief",
    kind: "Newsletter",
    style: "editorial",
    description: "A concise briefing for busy readers.",
  },
  {
    id: "weekend-edit",
    publicationId: "your-publication",
    name: "The Weekend Edit",
    kind: "Newsletter",
    style: "letter",
    description: "A personal note and a few good reads.",
  },
];
function posts(publicationId: string, small: boolean): Post[] {
  return titles.slice(0, small ? 4 : 12).map((title, index) => ({
    id: publicationId + "-post-" + index,
    publicationId,
    title: small
      ? [
          "A note from the studio",
          "New work, new ideas",
          "Our November reading list",
          "Behind the scenes",
        ][index]
      : title,
    excerpt: [
      "The stories behind the headlines, and why they matter to our community.",
      "A closer look at the people and ideas moving things forward.",
      "A few observations, thoughtful links and something to take into your week.",
    ][index % 3],
    status:
      index === 1 || index === 10
        ? "Scheduled"
        : index === 5 || index === 11
          ? "Draft"
          : "Published",
    audience: index === 1 ? "Paid only" : index === 4 ? "Free + paid preview" : "Everyone",
    date:
      index === 1
        ? "2026-12-10"
        : index === 10
          ? "2026-12-14"
          : "2026-" +
            (index < 2 ? "12" : "11") +
            "-" +
            String(index < 2 ? 2 - index : 30 - index).padStart(2, "0"),
    opens:
      index === 1 || index === 5 || index > 9
        ? null
        : [51.2, 0, 67.8, 44.3, 49.3, 0, 52.7, 46.8, 39.8, 36.9][index],
    channels: index === 5 || index === 11 ? [] : index === 3 ? ["email"] : ["web", "email"],
  }));
}
function subscribers(publicationId: string, count: number): Subscriber[] {
  return Array.from({ length: count }, (_, i) => ({
    id: publicationId + "-subscriber-" + i,
    publicationId,
    name: i < names.length ? names[i] : "Reader " + (i + 1),
    email:
      i < names.length
        ? names[i].toLowerCase().replaceAll(" ", ".") + "@example.com"
        : "reader" + (i + 1) + "@example.com",
    status: i >= count - 8 ? "Unsubscribed" : i >= count - 12 ? "Pending" : "Subscribed",
    plan: i % 7 === 0 ? "Paid" : "Free",
    joined:
      "2026-" +
      String(1 + (i % 12)).padStart(2, "0") +
      "-" +
      String(Math.min(1 + (i % 28), i % 12 === 11 ? 9 : 28)).padStart(2, "0"),
    source: ["Website form", "Sample import", "Newsletter referral"][i % 3],
    recentOpens: { opened: i >= count - 8 ? i % 4 : 12 - (i % 5), sent: 12 },
  }));
}
function assets(publicationId: string): Asset[] {
  return [
    ["Clouds at daybreak", "decorations/clouds-left.png", "1.2 MB"],
    ["The next chapter", "articles/ambient-computing.png", "840 KB"],
    ["Notes on innovation", "articles/anthropic-claude.png", "620 KB"],
    ["A world of ideas", "articles/ai-security.png", "780 KB"],
    ["Editorial landscape", "articles/microsoft-campus.png", "920 KB"],
    ["Our publication mark", "brand/logo.svg", "4 KB"],
  ].map(([name, file, size], i) => ({
    id: publicationId + "-asset-" + i,
    publicationId,
    name,
    url: "/templates/cloudline/" + file,
    kind: "Image",
    size,
    alt: name,
    date: "2026-12-02",
  }));
}
export function createWebsiteSettings(
  publicationId: string,
  title: string,
  description: string,
): WebsiteSettings {
  const links = (place: string, items: [string, string][]) =>
    items.map(([label, href], i) => ({
      id: publicationId + "-" + place + "-" + i,
      label,
      href,
      visible: true,
    }));
  return {
    header: links("header", [
      ["Home", "/"],
      ["Archive", "/newsletter"],
      ["About", "/about"],
      ["Subscribe", "/subscribe"],
    ]),
    footer: links("footer", [
      ["Contact", "/contact"],
      ["Privacy Policy", "/privacy"],
      ["Terms and Conditions", "/terms"],
      ["Advertise", "/advertise"],
    ]),
    siteTitle: title,
    metaDescription: description,
    lastPublished: null,
    unpublishedChanges: 0,
  };
}
/** A publication to fill with sample content. "full" is the rich demo set, "small" a lighter one. */
export interface SampleSeed {
  publication: Publication;
  size: "full" | "small";
  owner: { name: string; email: string; role: Member["role"] };
}

const DEMO_SEEDS: SampleSeed[] = [
  {
    publication: { ...defaultPublication },
    size: "full",
    owner: { name: "Alex Morgan", email: "alex@example.com", role: "Owner" },
  },
  {
    publication: {
      ...defaultPublication,
      id: "studio-notes",
      name: "Studio Notes",
      slug: "studio-notes",
      logo: "SN",
      color: "#75886e",
      description: "A journal of work, ideas and the creative process.",
    },
    size: "small",
    owner: { name: "Alex Morgan", email: "alex@example.com", role: "Owner" },
  },
];

/**
 * Sample workspace state. With no seeds it is the standalone demo; the
 * dashboard passes the signed-in account's publications instead, so the
 * sample content sits under their real names until each screen uses the API.
 */
export function createDashboardState(seeds: SampleSeed[] = DEMO_SEEDS): DashboardState {
  const full = seeds.filter((seed) => seed.size === "full");
  return {
    selectedId: seeds[0]?.publication.id ?? "",
    publications: seeds.map((seed) => ({ ...seed.publication })),
    posts: seeds.flatMap((seed) => posts(seed.publication.id, seed.size === "small")),
    subscribers: seeds.flatMap((seed) =>
      subscribers(seed.publication.id, seed.size === "full" ? 12480 : 240),
    ),
    assets: full.flatMap((seed) => assets(seed.publication.id)),
    templates: templates.map((t) =>
      t.publicationId ? { ...t, publicationId: seeds[0]?.publication.id ?? null } : { ...t },
    ),
    domains: full.map((seed, i) => ({
      id: "domain-" + (i + 1),
      publicationId: seed.publication.id,
      name: "journal.example.com",
      status: "Pending",
    })),
    members: seeds.flatMap((seed, i) => [
      { id: "owner-" + (i + 1), publicationId: seed.publication.id, ...seed.owner },
      ...(seed.size === "full"
        ? [
            {
              id: "member-" + (i + 1),
              publicationId: seed.publication.id,
              name: "Sam Taylor",
              email: "sam@example.com",
              role: "Editor" as const,
            },
          ]
        : []),
    ]),
    activity: full.flatMap((seed) =>
      [
        ["Three stories that matter today was published in the sample library.", "Dec 2"],
        ["The Weekend Edit was added to your templates.", "Dec 1"],
        ["Your editorial team is ready to collaborate.", "Nov 28"],
      ].map(([text, time], i) => ({
        id: seed.publication.id + "-activity-" + (i + 1),
        publicationId: seed.publication.id,
        text,
        time,
      })),
    ),
    selectedWeb: Object.fromEntries(seeds.map((seed) => [seed.publication.id, "cloudline"])),
    selectedEmail: Object.fromEntries(seeds.map((seed) => [seed.publication.id, "weekly-letter"])),
    websites: Object.fromEntries(
      seeds.map((seed) => [
        seed.publication.id,
        createWebsiteSettings(
          seed.publication.id,
          seed.publication.name,
          seed.publication.description,
        ),
      ]),
    ),
    analytics: Object.fromEntries(
      seeds.map((seed) => [
        seed.publication.id,
        sampleAnalytics[seed.size === "full" ? "your-publication" : "studio-notes"],
      ]),
    ),
  };
}

export const sampleAnalytics: Record<string, Analytics> = {
  "your-publication": {
    visitors: 24860,
    clickRate: 6.1,
    subscriberChange: "+3.2%",
    visitorChange: "+12.4%",
    growth: [280, 370, 460, 390, 300, 380, 460, 510, 530, 370, 450, 430],
  },
  "studio-notes": {
    visitors: 1840,
    clickRate: 4.8,
    subscriberChange: "+2.8%",
    visitorChange: "+8.6%",
    growth: [80, 100, 120, 160, 130, 190, 210, 180, 230, 220, 260, 240],
  },
};
