import { banner, emailSection, emailWidget, footerSection } from "../puck/newsletter/post-sections.ts";
import { emailStyle } from "../puck/newsletter/render.ts";
import { defaultBodyStyle, type BodyStyle, type NewsletterDesign } from "./model.ts";

const teal = "#577274";
const ink = "#1C2425";
const base = "/templates/daily-edit/";
const bodyStyle: BodyStyle = { ...defaultBodyStyle, color: ink, background: "transparent", fontSize: 15, padding: 0, radius: 0 };
type Block = NewsletterDesign["body"]["content"][number];

const text = (id: string, name: string, html: string): Block => ({
  type: "BodyText", props: { id: `daily-email-${id}`, name, html, style: bodyStyle },
});
const title = (id: string, label: string): Block => ({
  type: "BodyHeading", props: { id: `daily-email-${id}`, name: label, html: label, level: "h2",
    style: { ...bodyStyle, fontSize: 22, fontWeight: 700, paddingBottom: 12 } },
});
const image = (id: string, src: string, alt: string): Block => ({
  type: "BodyImage", props: { id: `daily-email-${id}`, name: alt, src, alt, style: { ...bodyStyle, radius: 10, paddingBottom: 14 } },
});
const stories = [
  ["Work", "Your first story headline", "Introduce the first story with one short paragraph. Say what changed and why it matters.", "email-work.jpg", "A person reading on a phone"],
  ["Technology", "Your second story headline", "Add one useful detail your readers can take into their day.", "email-technology.jpg", "A laptop and notebook on a desk"],
  ["By the numbers", "Your example chart headline", "Replace this example with your own data and explain the takeaway in plain English.", "chart.png", "Sample chart showing values rising and then leveling off"],
  ["Transport", "Your next story headline", "Tell readers what you learned and point them to a source for more detail.", "email-transport.jpg", "A train and rail lines viewed from above"],
  ["Design", "Your final story headline", "Finish the issue with one idea worth taking into the day.", "email-design.jpg", "An airy interior with tall windows"],
] as const;

const panel = (id: string, name: string, content: Block[]): Block => ({
  type: "BodyContainer", props: { id: `daily-email-${id}`, name, content,
    style: { ...bodyStyle, background: "#FFFFFF", borderColor: "#D5DCDD", borderWidth: 1, radius: 12, padding: 22 } },
});

export const dailyEditNewsletterTemplate: NewsletterDesign & { id: string; description: string } = {
  id: "daily-edit-newsletter", name: "The Daily Edit Newsletter",
  description: "A short daily briefing with a teal masthead and editable story cards.",
  body: { root: { props: {} }, content: [
    panel("intro", "In this issue", [
      text("intro-copy", "Opening note", "<p><strong>Good morning!</strong> Start with one useful thing readers will learn from this issue.</p>"),
      { type: "BodyList", props: { id: "daily-email-contents", name: "In this issue", style: bodyStyle,
        html: "<ul><li>Summarize your lead story.</li><li>Give readers a reason to keep reading.</li><li>Point to one quick read.</li></ul>" } },
    ]),
    ...stories.map(([topic, headline, description, src, alt], index) => panel(`story-${index}`, topic, [
      text(`topic-${index}`, "Story category", `<p><strong>${topic}</strong></p>`),
      title(`story-title-${index}`, headline), image(`story-image-${index}`, base + src, alt),
      text(`story-copy-${index}`, "Story copy", `<p>${description}</p>`),
    ])),
    panel("quick-reads", "Quick Reads", [
      title("quick-reads-title", "Quick Reads"),
      text("quick-reads-copy", "Quick reads copy", "<p>Add a few short links readers can explore later.</p>"),
    ]),
  ] },
  email: {
    root: { props: { subject: "Your Daily Edit subject", preheader: "One short line about today’s issue.", layoutVersion: 2 } },
    content: [
      emailSection("daily-email-read-online", "Open in browser", [
        emailWidget("EmailReadOnline", "daily-email-read-online-link", { align: "right", color: ink }, "Open in browser"),
      ], { paddingBottom: 14 }),
      emailSection("daily-email-header", "Masthead", [
        banner("daily-email-banner", base + "masthead.png", "The Daily Edit", { radius: 12 }),
      ], { paddingBottom: 16 }),
      emailSection("daily-email-opening", "Issue title", [
        emailWidget("EmailPostTitle", "daily-email-title", { color: ink, fontSize: 30 }),
      ], { paddingTop: 8, paddingBottom: 20, paddingLeft: 22, paddingRight: 22 }),
      { type: "EmailArticleBody", props: { id: "daily-email-body", name: "Article Content", showTitle: false,
        showMeta: false, style: emailStyle({ padding: 0, background: "#FFFFFF", color: ink }) } },
      footerSection({ id: "daily-email-footer", text: "You are receiving this email because you subscribed.",
        style: emailStyle({ align: "center", color: ink, background: "#F5F7F7", padding: 26, radius: 12, fontSize: 12 }),
        social: [{ type: "EmailSocialLinks", props: {
          id: "daily-email-social", name: "Social Links", display: "Icons only", iconTone: "Dark", iconSize: 15,
          profiles: { instagram: "https://www.instagram.com/", linkedin: "https://www.linkedin.com/", facebook: "https://www.facebook.com/" },
          style: emailStyle({ align: "center", padding: 0, gap: 7, color: teal }),
        } }],
      }),
    ],
  },
};
