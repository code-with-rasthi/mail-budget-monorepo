import { defaultArchive } from "../../archive.ts";
import { defaultProcess, type ProcessStep } from "../../builder-model.ts";
import { defaultCarousel, defaultQuery } from "../../model.ts";
import { aeraAssets as a } from "../aera/assets.ts";
import { formaAssets as f } from "../forma/assets.ts";
import { logoipsumAssets as l } from "../logoipsum/assets.ts";
import {
  block, brown, copy, cream, description, field, form, grid, group, heading,
  link, page, photo, posts, publication, section, signup, titleBand,
} from "./blocks.ts";

export const hero = block("Section", "hero", "Avenue hero", { background: cream }, {
  content: [
    section("hero-introduction", "Hero introduction", [
      group("hero-columns", "Headline and signup", [
        heading("hero-title", "Beyond the\nordinary.", { fontSize: 88, minFontSize: 50, letterSpacing: -3 }, "h1",
          "<em>Beyond</em> the<br>ordinary."),
        group("hero-signup-details", "Newsletter introduction", [
          copy("hero-description", description, { maxWidth: 450 }),
          signup("hero-signup"),
        ], { gap: 16 }),
      ], { ...grid(), cssClass: "avenue-split", gap: 24 }),
    ], { paddingTop: 96, paddingBottom: 116 }),
    block("Carousel", "hero-stories", "Hero stories", { maxWidth: 1440, align: "center" }, {
      source: "posts", dataSource: "shared-demo", query: { ...defaultQuery, count: 7 },
      content: [], videos: [],
      settings: { ...defaultCarousel, layout: "arc", startingSlide: 2, cardRadius: 0 },
    }),
  ],
});

const archiveLink = (id: string) => link(id, "View all", "/newsletter", "newsletter");
const storiesCopy = "Stories that challenge convention, spark conversations, and offer something more.";
const storiesIntro = (id: string, title: string, centered = false) =>
  group(`${id}-intro`, title, [
    heading(`${id}-title`, title, { align: centered ? "center" : "left" }),
    copy(`${id}-description`, storiesCopy, { align: centered ? "center" : "left" }),
  ], { gap: 12 });

const featured = section("featured", "Featured articles", [
  group("featured-top", "Featured article links", [
    storiesIntro("featured", "Featured articles"), archiveLink("featured-all"),
  ], { direction: "Horizontal", verticalAlign: "bottom", justifyContent: "space-between", gap: 16 }),
  posts("featured-posts", 4, { source: "featured" }, { cssClass: "avenue-featured" }),
]);

const categories = section("categories", "Explore our categories", [
  group("categories-photos", "Culture and creativity", [
    group("categories-left", "Explore culture", [
      group("categories-small-photos", "Culture photos", [
        photo("categories-culture", a.portrait, "A person in patterned clothing", "avenue-portrait"),
        photo("categories-editorial", f.culture, "People working through ideas together", "avenue-portrait"),
      ], grid(2, 2)),
      heading("categories-title", "Explore our\nCategories", { fontSize: 52 }, "h2", "Explore our<br><em>Categories</em>"),
      copy("categories-description", "Explore fresh ideas in culture, design, and creative work."),
    ]),
    posts("categories-story", 1, { category: "Culture" }, { cardAppearance: "overlay", cssClass: "avenue-category-story" }),
    group("categories-right", "Explore design", [
      archiveLink("categories-all"),
      group("categories-architecture", "Architecture photos", [
        photo("categories-towers", a.cityTowers, "Contemporary towers viewed from the street", "avenue-portrait"),
        photo("categories-glass", a.glassTower, "A glass tower seen from below", "avenue-portrait"),
      ], grid(2, 2)),
    ], { verticalAlign: "bottom" }),
  ], { ...grid(3), gap: 24, alignItems: "stretch", cssClass: "avenue-categories" }),
], { background: cream });

const aboutPublication = section("publication", "About the publication", [
  group("publication-columns", "Publication photos and introduction", [
    photo("publication-readers", f.culture, "Two people reading together in a bright room", "avenue-tall"),
    group("publication-intro", "About Avenue", [
      heading("publication-title", "About the Publication"),
      copy("publication-copy", publication),
      copy("publication-approach", "We bring together independent voices and thoughtful perspectives on the things that shape our world."),
      photo("publication-magazine", f.coffee, "An open magazine and a cup of coffee", "avenue-wide"),
    ]),
  ], { ...grid(), gap: 44, alignItems: "center" }),
], { background: cream });

export const home = page("home", "Home", "/", [
  hero, featured, categories,
  section("benefits", "What you will get", [
    storiesIntro("benefits", "What you will get", true),
    posts("benefits-posts", 3, { order: "oldest" }, { cssClass: "avenue-benefits" }),
  ]),
  aboutPublication,
  section("latest", "Latest articles", [
    storiesIntro("latest", "What you will get"),
    posts("latest-posts", 5, {}, { cssClass: "avenue-mosaic" }),
  ]),
]);

export const newsletter = page("newsletter", "Articles", "/newsletter", [
  titleBand("newsletter", "Articles", "Explore original stories on culture, creativity, and a world in motion."),
  section("archive", "Article archive", [posts("archive-posts", 18, {}, {
    layout: "archive-grid", cssClass: "avenue-archive", archive: { ...defaultArchive, initialCount: 10, batchSize: 6 },
  })]),
]);

const note = (id: string, title: string, text: string) =>
  group(id, title, [heading(`${id}-title`, title, { fontSize: 31, minFontSize: 24, letterSpacing: -0.5 }, "h3"),
    copy(`${id}-description`, text)], { gap: 8 });
const values = [
  ["Independent voices", "Make room for different ways of seeing the world."],
  ["Original stories", "Follow questions worth asking and tell the stories behind the answer."],
  ["Thoughtful perspectives", "Give each story the context and care it deserves."],
] as const;
const team = [
  ["Alex Example", "Editor", f.alexander],
  ["Sam Sample", "Creative director", f.victoria],
  ["Jamie Demo", "Editorial producer", f.james],
  ["Casey Example", "Writer", f.sebastian],
] as const;

export const about = page("about", "About", "/about", [
  titleBand("about", "About Us", "Meet the people and ideas behind this sample publication."),
  section("story", "Where it began", [group("story-columns", "The Avenue story", [
    group("story-intro", "Where it began", [
      heading("story-title", "Where it began"), copy("story-copy", publication),
    ]),
    photo("story-gallery", a.gallery, "A visitor walking through a modern gallery", "avenue-portrait", "eager"),
    copy("story-aside", "Avenue began with a simple idea. The most interesting stories are often just beyond the obvious."),
  ], { ...grid(3), gap: 28, alignItems: "center" })]),
  section("mission", "Why Avenue exists", [
    heading("mission-title", "Why Avenue Exists", { align: "center" }),
    group("mission-values", "Avenue values", [
      note("mission-first", ...values[0]),
      photo("mission-gallery", a.aboutOpening, "Visitors in an architectural space", "avenue-image"),
      group("mission-notes", "Editorial approach", values.slice(1).map(([title, text], index) =>
        note(`mission-${index + 2}`, title, text))),
    ], { ...grid(3), alignItems: "center", gap: 24 }),
  ], { background: cream }),
  section("team", "Meet the team", [
    heading("team-title", "Meet the team"),
    group("team-portraits", "Sample editorial team", team.map(([name, role, src], index) =>
      group(`team-${index}`, name, [
        photo(`team-photo-${index}`, src, `Sample portrait for ${name}`, "avenue-portrait"),
        note(`team-member-${index}`, name, role),
      ], { gap: 14 })), { ...grid(4, 2), gap: 22 }),
  ]),
]);

const benefits = [
  ["An engaged audience", "Reach readers who make time for thoughtful stories.", a.magazine, "An open magazine"],
  ["Room for a good story", "Introduce your work with context and care.", a.oceanRoom, "A light-filled room overlooking the sea"],
  ["A clear collaboration", "Work with our editorial team on the right format.", f.coffee, "A magazine and coffee"],
  ["Space to be seen", "Choose where your message appears.", l.readerWithPhone, "A reader looking at a phone"],
] as const;
const steps: ProcessStep[] = [
  { title: "Share your goals", description: "Tell us what you would like readers to know.", icon: "number" },
  { title: "Plan the placement", description: "Agree on a format, schedule, and material.", icon: "number" },
  { title: "Review and launch", description: "Review the placement together before it runs.", icon: "number" },
];
const messageFields = [
  field("name", "Full name", "text", "half"), field("email", "Work email", "email", "half"),
  field("company", "Company name", "text", "half", false), field("website", "Company website", "url", "half", false),
  { ...field("interest", "Advertising interest", "select", "half", false), options: ["Newsletter sponsorship", "Website placement", "Other"] },
  { ...field("budget", "Estimated budget", "select", "half", false), options: ["Under $1,000", "$1,000–$5,000", "Over $5,000", "Still deciding"] },
  field("message", "Your message", "textarea", "full"),
];

export const advertise = page("advertise", "Advertise", "/advertise", [
  titleBand("advertise", "Advertise", "Share your work with curious readers.",
    link("advertise-inquire", "Get in touch", "#partner", undefined, { background: brown, color: "#FFFFFF", radius: 3 })),
  section("audience", "Audience and reach", [group("audience-columns", "Audience introduction", [
    group("audience-copy", "Audience and reach", [
      heading("audience-title", "Audience & Reach"),
      copy("audience-description", "Introduce the people who read your publication and what brings them back."),
      photo("audience-magazine", a.magazine, "An open editorial magazine", "avenue-wide"),
    ]),
    photo("audience-main", a.gallery, "A visitor in a contemporary gallery", "avenue-portrait", "eager"),
    group("audience-aside", "Where readers find Avenue", [
      photo("audience-reading", f.aboutStory, "A person in a light-filled interior", "avenue-image"),
      photo("audience-coffee", f.coffee, "Coffee and an open magazine", "avenue-image"),
    ]),
  ], { ...grid(3), alignItems: "center", gap: 24 })]),
  section("advertising-benefits", "Why advertise with us", [
    heading("advertising-benefits-title", "Why Advertise With Us", { align: "center" }),
    group("advertising-benefits-grid", "Advertising benefits", benefits.map(([title, text, src, alt], index) =>
      group(`advertising-benefit-${index}`, title, [
        photo(`advertising-photo-${index}`, src, alt, "avenue-wide"),
        note(`advertising-note-${index}`, title, text),
      ])), { ...grid(), gap: 32 }),
  ]),
  section("placements", "Where your message appears", [group("placements-grid", "Advertising placements", [
    group("placement-copy", "Newsletter sponsorship", [
      heading("placement-title", "Newsletter Sponsorship"),
      copy("placement-description", "Place your message alongside stories readers have chosen to receive."),
    ]),
    photo("placement-phone", l.readerWithPhone, "A reader viewing a publication on a phone", "avenue-image"),
    photo("placement-print", f.magazine, "A printed magazine", "avenue-image"),
  ], { ...grid(3), alignItems: "center" })], { background: cream }),
  section("process", "Our partnership process", [group("process-columns", "Partnership steps", [
    heading("process-title", "Our Partnership Process"),
    block("ProcessSteps", "partner-steps", "Partnership steps", {}, {
      steps, options: { ...defaultProcess, variant: "vertical", markerColor: brown, lineColor: "#DECDC1" },
    }),
  ], grid())]),
  section("partner", "Let’s collaborate", [
    heading("partner-title", "Let’s Collaborate", { align: "center" }),
    form("partner-form", "Submit inquiry", messageFields),
  ]),
]);

export const contact = page("contact", "Contact", "/contact", [
  titleBand("contact", "Contact", "Have a question or a story to share? Get in touch."),
  section("contact-message", "Send a message", [
    heading("contact-form-title", "Let’s hear from you", { align: "center" }),
    copy("contact-form-intro", "Share your thoughts, questions, or ideas with us.", { align: "center" }),
    form("contact-form", "Submit inquiry", messageFields),
  ]),
  section("contact-topics-section", "Contact details", [
    heading("contact-topics-title", "Contact details", { fontSize: 40 }),
    group("contact-topics", "Contact topics", [
      note("contact-editorial", "Editorial", "Share a story idea, question, or correction."),
      note("contact-partnerships", "Partnerships", "Tell us how you would like to work together."),
      note("contact-readers", "Reader support", "Ask us about your subscription."),
    ], grid(3)),
  ], { paddingTop: 12 }),
]);

const policy = [
  ["Information you share", "Describe the details readers provide when they sign up, contact you, or manage their account."],
  ["How information is used", "Explain how reader information supports your publication and how you respond to requests."],
  ["Cookies and analytics", "List the cookies and measurement tools your site uses, and explain the choices readers have."],
  ["Third-party services", "Name the services that help you deliver newsletters, host the site, or process payments."],
  ["Data retention and security", "Explain how long your publication keeps reader information and how it protects it."],
  ["Your choices", "Explain how readers can update their details, unsubscribe, or request changes."],
  ["Contact us", "Add the contact details readers should use for privacy questions."],
] as const;
export const privacy = page("privacy", "Privacy Policy", "/privacy", [
  titleBand("privacy", "Privacy Policy", "How this sample page is organized."),
  section("privacy-policy", "Sample privacy policy", [
    copy("privacy-example", "Sample privacy policy. Replace this text with your publication’s own policy before publishing."),
    ...policy.map(([title, text], index) => note(`policy-${index}`, title, text)),
  ], { maxWidth: 810, gap: 28 }),
]);

export const article = page("article", "Article", "/articles", [
  section("article-banner", "Article introduction", [group("article-intro", "Title and summary", [
    block("ArticleTitle", "article-title", "Article title", { font: "Georgia", fontSize: 64, minFontSize: 36, fluidText: true, lineHeight: 1.05 }),
    group("article-details", "Article summary and metadata", [
      block("ArticleExcerpt", "article-excerpt", "Article introduction", { fontSize: 17, lineHeight: 1.5 }),
      block("ArticleMeta", "article-meta", "Article metadata", { fontSize: 13 }, { showCategory: true, showDate: true }),
    ], { gap: 14 }),
  ], { ...grid(), cssClass: "avenue-split", gap: 30 })], { background: cream, paddingTop: 60, paddingBottom: 60 }),
  section("article-story", "Article story", [
    block("ArticleBreadcrumbs", "article-breadcrumbs", "Article breadcrumbs", { fontSize: 13 },
      { archivePage: "newsletter", showCategory: true, showTitle: false }),
    block("ArticleCover", "article-cover", "Article cover", { cssClass: "avenue-article-cover", radius: 0 }),
    block("ArticleBody", "article-body", "Article content"),
  ], { maxWidth: 820, gap: 30 }),
  section("related", "Related stories", [
    heading("related-title", "Related stories"),
    posts("related-posts", 3, { source: "related" }),
  ]),
]);
