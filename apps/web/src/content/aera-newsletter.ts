import { emailSection, footerSection } from "../puck/newsletter/post-sections.ts";
import { defaultBodyStyle, type BodyStyle, type NewsletterDesign } from "./model.ts";
import { emailStyle } from "../puck/newsletter/render.ts";
import { aeraAssets } from "../puck/website/templates/aera/assets.ts";

const black = "#101010";
const neutral = "#414141";
const muted = "#777777";
const light = "#F5F5F4";
const white = "#FFFFFF";
const inset = 34;

type Block = NewsletterDesign["body"]["content"][number];
const plain = {
  ...defaultBodyStyle, padding: 0, background: "transparent", radius: 0,
  lineHeight: 1.55, fontSize: 14, color: neutral,
};

function text(id: string, name: string, html: string, style: Partial<BodyStyle> = {}): Block {
  return { type: "BodyText", props: { id: "aera-email-" + id, name, html, style: { ...plain, ...style } } };
}

function heading(id: string, label: string, level: "h1" | "h2" = "h2"): Block {
  return {
    type: "BodyHeading",
    props: {
      id: "aera-email-" + id, name: label, html: label, level,
      style: { ...plain, color: black, lineHeight: 1.2, fontSize: level === "h1" ? 34 : 24, padding: 2 },
    },
  };
}

function photo(id: string, src: string, alt: string, padding = 0): Block {
  return {
    type: "BodyImage",
    props: { id: "aera-email-" + id, name: alt, src, alt, style: { ...plain, padding, radius: 6 } },
  };
}

function list(id: string, items: string[]): Block {
  return {
    type: "BodyList",
    props: {
      id: "aera-email-" + id, name: "Bullet points",
      html: "<ul>" + items.map((item) => "<li>" + item + "</li>").join("") + "</ul>",
      style: { ...plain },
    },
  };
}

function line(id: string): Block {
  return {
    type: "BodyDivider",
    props: { id: "aera-email-" + id, name: "Divider", style: { ...plain, padding: 8, borderColor: "#DDDDDD", borderWidth: 1 } },
  };
}

function section(id: string, number: string, title: string, right: Block[], background = white): Block {
  return {
    type: "BodyColumns",
    props: {
      id: "aera-email-" + id, name: number + " " + title,
      columnLayout: { desktop: [20, 80], tablet: [20, 80], mobile: [100] },
      stackOnMobile: true,
      style: { ...plain, background, padding: inset, gap: 18 },
      left: [
        text(id + "-rail", title + " label", `<p>(${number})<br><strong>${title}</strong></p>`, { color: muted, fontSize: 12 }),
      ],
      right,
    },
  };
}

function feedbackChoice(index: number, choice: string): Block {
  return {
    type: "BodyContainer",
    props: {
      id: "aera-email-feedback-pill-" + index, name: choice,
      style: { ...plain, padding: 8, radius: 24, background: white, borderWidth: 1, borderColor: "#D8D8D8" },
      content: [text("feedback-choice-" + index, choice, choice, { align: "center", fontSize: 12, color: black })],
    },
  };
}

const contents = [
  "Why empty rooms make us feel calm",
  "Briefly: four things worth knowing",
  "Partner: Northline Studio",
  "Seen this month",
  "Four things we are using",
  "Before you go",
];
const briefs = [
  ["A museum with no walls opens in Lisbon.", "The collection sits in a public park and is free to visit."],
  ["The colour of the year is a quiet grey.", "Calm tones are showing up in interiors again this year."],
  ["Libraries are lending tools, not just books.", "Drills, sewing machines, and cameras sit alongside the usual loans."],
  ["Offices are getting smaller and greener.", "More room for plants and collaboration, with fewer desks."],
];
const gallery = [
  [aeraAssets.sculpture, "A new steel sculpture in Oslo."],
  [aeraAssets.portrait, "Colour returns to fashion week."],
  [aeraAssets.glassTower, "Glass towers, softer edges."],
];
const galleryCards = gallery.map(([src, caption], index) => [
  photo("gallery-" + index, src, caption),
  text("caption-" + index, "Caption", "<p>" + caption + "</p>", { fontSize: 11 }),
]);

export const aeraNewsletterTemplate: NewsletterDesign & { id: string; description: string } = {
  id: "aera-newsletter",
  name: "Aera Newsletter",
  description: "A monochrome editorial digest with numbered stories, a three-image gallery, and a black masthead.",
  body: {
    root: { props: {} },
    content: [
      {
        type: "BodyContainer",
        props: {
          id: "aera-email-intro", name: "Good morning", style: { ...plain, background: white, padding: inset },
          content: [
            heading("greeting", "Good morning.", "h1"),
            text("opening", "Introduction", "<p>This month is about making room in our homes, our cities, and our days. Six short sections, about eight minutes to read.</p>"),
            line("contents-line"),
            ...contents.map((label, index) => text("contents-" + index, label,
              `<p>(0${index + 1}) &nbsp; <strong>${label}</strong></p>`, { color: black })),
          ],
        },
      },
      section("lead", "01", "Lead", [
        photo("lead-photo", aeraAssets.oceanRoom, "An empty room with a wide window overlooking the ocean"),
        heading("lead-title", "Why empty rooms make us feel calm"),
        text("lead-intro", "Lead story", "<p>Designers call it negative space. It gives the eye a place to rest. The same idea works on screens, pages, and calendars.</p><p><strong>Key points</strong></p>"),
        list("lead-points", ["Clear one surface before you buy anything new.", "Give the room one view to look toward.", "Leave a little space between the things you keep."]),
        text("lead-close", "Why it matters", "<p><strong>Why it matters:</strong> Most of us add things to feel better. Making more room might work better.</p>"),
      ], light),
      section("briefly", "02", "Briefly", briefs.flatMap(([title, copy], index) => [
        text("brief-" + index, title, `<p><strong>${title}</strong><br>${copy}</p>`),
        ...(index === briefs.length - 1 ? [] : [line("brief-line-" + index)]),
      ])),
      section("partner", "03", "Partner", [
        photo("partner-photo", aeraAssets.aboutCity, "Modern glass buildings seen across a city park"),
        heading("partner-title", "Architecture tours for curious minds"),
        text("partner-intro", "Partner story", "<p>Northline Studio runs small walking tours of the buildings that shaped modern cities, led by working architects.</p>"),
        list("partner-points", ["Small walking groups", "Routes through modern streets and public spaces", "Time for questions at every stop"]),
      ], light),
      section("seen", "04", "Seen", [
        {
          type: "BodyColumns",
          props: {
            id: "aera-email-gallery", name: "Three-image gallery",
            columnLayout: { desktop: [33.34, 33.33, 33.33], tablet: [33.34, 33.33, 33.33], mobile: [100] },
            stackOnMobile: true,
            style: { ...plain, gap: 10 },
            left: galleryCards[0], right: galleryCards[1], third: galleryCards[2],
          },
        },
      ]),
      section("using", "05", "Using", [
        heading("using-title", "Four things we are using this month"),
        list("using-list", [
          "<strong>Linen notebook</strong> – plain pages, no dates",
          "<strong>Sunrise lamp</strong> – wake with light instead of noise",
          "<strong>Quiet mode</strong> – one setting that hides every badge",
          "<strong>Ten-minute timer</strong> – tidy one surface a day",
        ]),
      ], light),
      section("before-you-go", "06", "Before you go", [
        heading("feedback-title", "Was this edition useful?"),
        {
          type: "BodyColumns",
          props: {
            id: "aera-email-feedback-choices", name: "Feedback choices",
            columnLayout: { desktop: [33.34, 33.33, 33.33], tablet: [33.34, 33.33, 33.33], mobile: [100] },
            stackOnMobile: true,
            style: { ...plain, gap: 8 },
            left: [feedbackChoice(1, "Yes, very")],
            right: [feedbackChoice(2, "It was OK")],
            third: [feedbackChoice(3, "Not really")],
          },
        },
        text("sign-off", "Sign-off", "<p>Reply with your choice and tell us what you’d like to see next.</p><p>Until next month,<br><strong>The Aera team</strong></p>"),
      ]),
    ],
  },
  email: {
    root: {
      props: {
        subject: "Aera — Making room",
        preheader: "Six short sections about space, design, and slowing down.",
        layoutVersion: 2,
      },
    },
    content: [
      emailSection("aera-email-header", "Masthead", [
        {
          type: "EmailColumns",
          props: {
            id: "aera-email-masthead", name: "AERA masthead",
            columnLayout: { desktop: [65, 35] }, stackOnMobile: false,
            style: emailStyle({ background: black, verticalAlign: "middle", padding: 20, paddingLeft: inset, paddingRight: inset, gap: 12 }),
            left: [{
              type: "EmailText",
              props: {
                id: "aera-email-wordmark", name: "AERA", text: "AERA",
                style: emailStyle({ padding: 0, background: black, color: white, fontSize: 25, weight: "Bold", letterSpacing: 2 }),
              },
            }],
            right: [{
              type: "EmailText",
              props: {
                id: "aera-email-credit", name: "Mailbudget credit", text: "Powered by\nMailbudget",
                style: emailStyle({ padding: 0, background: black, color: white, fontSize: 11, align: "right" }),
              },
            }],
          },
        },
      ]),
      {
        type: "EmailArticleBody",
        props: { id: "aera-email-body", name: "Article Content", showTitle: false, showMeta: false, style: emailStyle({ padding: 0 }) },
      },
      footerSection({
          id: "aera-email-footer",
          text: "You get this email because you subscribed.",
          style: emailStyle({ background: black, color: "#E5E5E5", fontSize: 12, align: "left", padding: inset }),
          social: [{
            type: "EmailSocialLinks",
            props: {
              id: "aera-email-socials", name: "Social Links", display: "Icons only", iconTone: "Light", iconSize: 15,
              profiles: { instagram: "https://www.instagram.com/", linkedin: "https://www.linkedin.com/", facebook: "https://www.facebook.com/" },
              style: emailStyle({ background: black, align: "right", padding: 0, gap: 7, color: white, borderWidth: 1, borderColor: "#D0D0D0", radius: 30 }),
            },
          }],
      }),
    ],
  },
};
