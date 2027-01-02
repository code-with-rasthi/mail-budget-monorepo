import type { BodyStyle, NewsletterDesign } from "./model.ts";
import { defaultBodyStyle } from "./model.ts";
import { banner, emailSection, emailWidget, footerSection } from "../puck/newsletter/post-sections.ts";
import { emailStyle } from "../puck/newsletter/render.ts";

type Block = NewsletterDesign["body"]["content"][number];
const navy = "#030E20";
const ink = "#071824";
const blue = "#0643A6";
const muted = "#536076";
const white = "#FFFFFF";
const folder = "/templates/veeera/";
const plain: BodyStyle = { ...defaultBodyStyle, background: "transparent", padding: 0, fontSize: 16, color: muted, lineHeight: 1.55 };
const text = (id: string, html: string, style: Partial<BodyStyle> = {}): Block => ({
  type: "BodyText", props: { id: "veeera-" + id, name: "Issue text", html, style: { ...plain, ...style } },
});
const title = (id: string, html: string, style: Partial<BodyStyle> = {}): Block => ({
  type: "BodyHeading", props: { id: "veeera-" + id, name: html, html, level: "h2",
    style: { ...plain, color: ink, fontSize: 24, fontWeight: 700, paddingBottom: 12, ...style } },
});
const photo = (id: string, file: string, alt: string): Block => ({
  type: "BodyImage", props: { id: "veeera-" + id, name: alt, src: folder + file + ".jpg", alt,
    style: { ...plain, radius: 9, paddingBottom: 14 } },
});
const panel = (id: string, name: string, content: Block[], style: Partial<BodyStyle> = {}): Block => ({
  type: "BodyContainer", props: { id: "veeera-" + id, name, content, style: { ...plain, ...style } },
});
const button = (id: string, label: string): Block => ({
  type: "BodyButton", props: { id: "veeera-" + id, name: label, label, href: "",
    style: { ...plain, fontSize: 14, align: id === "reply" ? "center" : "left", padding: 12,
      radius: 100, buttonFill: blue, buttonTextColor: white } },
});

const stories = [
  ["library", "A sunlit library with warm pendant lamps", "Perspectives", "Stay curious, even when you think you know",
    "Most of us stop asking questions once we feel sure. The people who keep learning do one small thing differently: they treat a surprise as good news.",
    "Try it with something ordinary. Take a new route home, or ask a friend why they do their job the way they do."],
  ["ocean", "Blue ocean waves beneath a pale sky", "Culture", "What the ocean sounds like when ships slow down",
    "Engines hum below the surface all day, and whales have to call over the noise. So a few shipping routes tried something simple: go a little slower. The water became quieter almost at once."],
  ["notebook", "Hands writing in a notebook beside coffee and a croissant", "Lifestyle", "The two-page morning",
    "Before you open your phone, open a notebook. Fill one page with whatever is on your mind, and one with the three things that would make today a good one."],
] as const;
const notes = [
  "Repair shops are busy. More people are fixing lamps, chairs and coats before buying new ones.",
  "Libraries are staying open late. Friday evenings are now the busiest time in some towns.",
  "Small gardens count. Even one flower box can help bees cross a busy street.",
];

export const veeeraNewsletterTemplate: NewsletterDesign & { id: string; description: string } = {
  id: "veeera-newsletter", name: "Veeera Newsletter",
  description: "A navy masthead, three photo-led stories, quick notes, and a reader question.",
  body: {
    root: { props: {} },
    content: [
      photo("lead", "issue-globe", "A steel globe above a fountain under a cloudy sky"),
      text("opening", "<p><strong>Good morning.</strong> This week is about looking twice: at the news, at the sea, and at the first ten minutes of your day.</p>"),
      panel("contents", "In this issue", [
        text("contents-label", "<strong>In this issue</strong>", { color: ink, paddingBottom: 8 }),
        text("contents-list", "<ul>" + stories.map(([, , , name]) => "<li>" + name + "</li>").join("") + "</ul>"),
      ], { background: "#EBF1FA", padding: 24, radius: 9 }),
      ...stories.map(([id, alt, category, name, ...copy]) => panel(id, name, [
        photo(id + "-photo", id, alt), text(id + "-category", category, { color: blue, fontSize: 14, paddingBottom: 4 }),
        title(id + "-heading", name),
        ...copy.map((p, i) => text(id + "-copy-" + i, "<p>" + p + "</p>")),
        button(id + "-link", "Read the full story"),
      ], { paddingTop: 24 })),
      panel("quick-notes", "Quick notes", [
        text("notes-category", "In short", { color: blue, fontSize: 14, paddingBottom: 4 }),
        title("notes-heading", "Quick notes"),
        text("notes-list", "<ul>" + notes.map((note) => "<li>" + note + "</li>").join("") + "</ul>"),
      ], { paddingTop: 24 }),
      panel("question", "One good question", [
        text("question-label", "One good question", { color: "#C0CBDA", align: "center", paddingBottom: 8 }),
        title("question-heading", "What did you believe a year ago that you no longer believe today?", { align: "center", color: white, paddingBottom: 18 }),
        button("reply", "Reply with your answer"),
      ], { background: navy, padding: 30, radius: 14 }),
    ],
  },
  email: {
    root: { props: {
      subject: "Your email subject goes here",
      preheader: "A second look at the news, the sea and your morning. About six minutes.",
      layoutVersion: 2,
    } },
    content: [
      emailWidget("EmailReadOnline", "veeera-email-online", { align: "center", color: muted, fontSize: 12, paddingBottom: 16 }, "Open in browser"),
      emailSection("veeera-email-masthead", "Veeera masthead", [
        banner("veeera-banner", folder + "email-masthead.png", "Veeera newsletter masthead", { radius: 14 }),
      ]),
      emailSection("veeera-email-opening", "Issue title and description", [
        emailWidget("EmailPostTitle", "veeera-email-title", { paddingBottom: 8, color: ink }),
        emailWidget("EmailExcerpt", "veeera-email-excerpt", { color: muted, fontSize: 16 }),
      ], { paddingTop: 36, paddingLeft: 36, paddingRight: 36, background: white }),
      { type: "EmailArticleBody", props: { id: "veeera-email-body", name: "Article Content",
        showTitle: false, showMeta: false, style: emailStyle({ padding: 36, background: white }) } },
      footerSection({
        id: "veeera-email-footer",
        text: "Enjoyed this issue? Send it to a friend who asks good questions.",
        style: emailStyle({ background: "#F5F7F9", color: muted, fontSize: 12, align: "center", padding: 30 }),
        social: [{ type: "EmailSocialLinks", props: { id: "veeera-email-social", name: "Social Links", display: "Icons only", iconTone: "Dark", iconSize: 14,
          profiles: { instagram: "https://www.instagram.com/", linkedin: "https://www.linkedin.com/", facebook: "https://www.facebook.com/" },
          style: emailStyle({ align: "center", padding: 0, gap: 8, borderWidth: 1, borderColor: "#BBC8D6", radius: 24 }) } }],
      }),
    ],
  },
};
