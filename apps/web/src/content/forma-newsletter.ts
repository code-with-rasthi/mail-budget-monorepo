import { defaultBodyStyle, type BodyStyle, type NewsletterDesign } from "./model.ts";
import { emailStyle } from "../puck/newsletter/render.ts";
import { aeraAssets } from "../puck/website/templates/aera/assets.ts";
import { formaAssets } from "../puck/website/templates/forma/assets.ts";
import { logoipsumAssets } from "../puck/website/templates/logoipsum/assets.ts";

const green = "#214C39";
const black = "#141816";
const muted = "#56605B";
const paper = "#FFFFFF";
const masthead = "/templates/email/forma/masthead.png";

type Block = NewsletterDesign["body"]["content"][number];
const plain = {
  ...defaultBodyStyle, background: "transparent", color: black,
  fontSize: 14, lineHeight: 1.55, padding: 0, radius: 0,
};

function text(id: string, name: string, html: string, style: Partial<BodyStyle> = {}): Block {
  return { type: "BodyText", props: { id: "forma-" + id, name, html, style: { ...plain, ...style } } };
}

function heading(id: string, label: string, style: Partial<BodyStyle> = {}): Block {
  return {
    type: "BodyHeading",
    props: {
      id: "forma-" + id, name: label, html: label, level: "h2",
      style: { ...plain, fontSize: 28, fontWeight: 700, lineHeight: 1.18, ...style },
    },
  };
}

function photo(id: string, src: string, alt: string): Block {
  return { type: "BodyImage", props: { id: "forma-" + id, name: alt, src, alt, style: { ...plain, radius: 2 } } };
}

function list(id: string, items: string[]): Block {
  return {
    type: "BodyList",
    props: {
      id: "forma-" + id, name: "Story highlights",
      html: "<ul>" + items.map((item) => "<li>" + item + "</li>").join("") + "</ul>",
      style: { ...plain, color: muted },
    },
  };
}

function divider(id: string, borderColor = "#DDE4DF"): Block {
  return {
    type: "BodyDivider",
    props: { id: "forma-" + id, name: "Divider", style: { ...plain, borderColor, borderWidth: 1 } },
  };
}

function section(id: string, name: string, content: Block[], background = paper, padding = 30): Block {
  return {
    type: "BodyContainer",
    props: { id: "forma-" + id, name, content, style: { ...plain, padding, background } },
  };
}

function storyButton(id: string): Block {
  return {
    type: "BodyButton",
    props: {
      id: "forma-" + id + "-button", name: "Read the full story",
      label: "Read the full story", href: "",
      style: { ...plain, fontSize: 13, radius: 2, buttonFill: green, buttonTextColor: paper },
    },
  };
}

function rails(id: string, label: string, right: Block[], labelWidth: number): Block {
  const widths = [labelWidth, 100 - labelWidth];
  return {
    type: "BodyColumns",
    props: {
      id: "forma-" + id, name: label,
      left: [text(id + "-label", label, "<strong>" + label + "</strong>", { color: green, fontSize: 13 })],
      right,
      style: { ...plain, gap: 10, padding: 6 },
      columnLayout: { desktop: widths, tablet: widths, mobile: widths }, stackOnMobile: false,
    },
  };
}

function feedbackChoice(id: string, label: string): Block {
  return {
    type: "BodyContainer",
    props: {
      id: "forma-choice-" + id, name: label,
      style: { ...plain, padding: 8, background: paper, borderWidth: 1, borderColor: green },
      content: [text("choice-" + id + "-label", label, label, { align: "center", color: green, fontSize: 11 })],
    },
  };
}

const contents = [
  "The big story: the new rules of public space",
  "In brief: four things you missed",
  "In pictures",
  "Read, watch, listen",
  "Overheard",
];
const briefs = [
  ["A city that banned billboards, ten years on.", "What residents see when ads give way to windows, signs, and skylines."],
  ["The studio that only uses recycled paper.", "A small printing studio looks at what it can make with the paper it already has."],
  ["Finding room in the library.", "Quiet rooms, evening events, and long tables are giving readers reasons to stay."],
  ["What your favourite font says about you.", "A light-hearted look at the type we reach for and the impressions it leaves."],
];
const recommendations = [
  ["READ", "Why everyone is talking about slow design", "Forma Journal · 6 min read"],
  ["WATCH", "Inside the city that turned car parks into parks", "Forma Films · 12 min"],
  ["LISTEN", "Designers on the one object they would save", "Forma Radio · 28 min"],
];

export const formaNewsletterTemplate: NewsletterDesign & { id: string; description: string } = {
  id: "forma-newsletter",
  name: "Forma Newsletter",
  description: "A design digest with bold headlines, forest-green sections, and a two-photo gallery.",
  body: {
    root: { props: {} },
    content: [
      section("opening", "In this issue", [
        text("intro", "Introduction",
          "<p><strong>Morning.</strong> This week, streets are making more room for people, a city looks back on a billboard ban, and a small studio makes a case for recycled paper. Here is what’s inside.</p>"),
        ...contents.flatMap((label, index) => [
          rails("contents-" + index, "0" + (index + 1), [text("contents-copy-" + index, label, "<strong>" + label + "</strong>")], 12),
          ...(index < contents.length - 1 ? [divider("contents-rule-" + index)] : []),
        ]),
      ]),
      section("public-space", "The big story", [
        photo("public-space-photo", formaAssets.culture, "Two people talk by a window overlooking a city"),
        heading("public-space-heading", "THE NEW RULES OF PUBLIC SPACE", { padding: 8 }),
        text("public-space-intro", "Introduction", "<p>Across Europe, cities are rethinking who streets are for. We look at what changes when there is more room to walk, meet, and spend time outside.</p><p><strong>What we saw:</strong></p>"),
        list("public-space-list", [
          "Shopfronts open onto places to stop and talk.",
          "Trees and benches turn a route into a place to spend time.",
          "Accessibility and deliveries still shape how a street works.",
        ]),
        text("public-space-close", "Why it matters", "<p><strong>Why it matters:</strong> The way we share a street shapes how we live, shop, and meet each other.</p>"),
        storyButton("public-space"),
      ]),
      section("briefs", "In brief", [
        heading("briefs-heading", "IN BRIEF", { color: paper }),
        ...briefs.flatMap(([title, copy], index) => [
          text("brief-" + index, title, "<p><strong>" + title + "</strong><br>" + copy + "</p>", { color: "#EDF4F0" }),
          ...(index < briefs.length - 1 ? [divider("brief-rule-" + index, "#7E9E8E")] : []),
        ]),
      ], green),
      section("print", "Print is not dead", [
        photo("print-photo", formaAssets.magazine, "Printed pages with a sprig of yellow flowers"),
        heading("print-heading", "PRINT IS NOT DEAD", { padding: 8 }),
        text("print-intro", "Introduction", "<p>Small presses are finding new reasons to print. Paper, binding, and the way an issue feels in your hands can be part of the story.</p><p><strong>What caught our eye:</strong></p>"),
        list("print-list", ["Recycled stocks with texture.", "Small runs made to keep.", "Layouts designed for slower reading."]),
        storyButton("print"),
      ]),
      section("pictures", "In pictures", [
        heading("pictures-heading", "IN PICTURES"),
        {
          type: "BodyColumns",
          props: {
            id: "forma-gallery", name: "Two-photo gallery",
            left: [
              photo("gallery-art", aeraAssets.sculpture, "Polished steel sculpture in a gallery"),
              text("gallery-art-caption", "Caption", "<p>A sculpture that changes as you walk around it.</p>", { fontSize: 12, color: muted }),
            ],
            right: [
              photo("gallery-reading", logoipsumAssets.reader, "A reader by a sunlit window"),
              text("gallery-reading-caption", "Caption", "<p>A quiet corner made for reading.</p>", { fontSize: 12, color: muted }),
            ],
            columnLayout: { desktop: [50, 50], tablet: [50, 50], mobile: [100] }, stackOnMobile: true,
            style: { ...plain, gap: 14 },
          },
        },
        storyButton("pictures"),
      ]),
      section("recommendations", "Read, watch, listen", [
        heading("recommendations-heading", "READ, WATCH, LISTEN"),
        ...recommendations.flatMap(([format, title, detail], index) => [
          rails("recommendation-" + index, format, [
            text("recommendation-title-" + index, title, "<strong>" + title + "</strong>"),
            text("recommendation-detail-" + index, "Source and length", detail, { fontSize: 12, color: muted }),
          ], 23),
          ...(index < recommendations.length - 1 ? [divider("recommendation-rule-" + index)] : []),
        ]),
      ]),
      section("overheard", "Overheard", [
        heading("quote", "“GOOD DESIGN IS AS LITTLE DESIGN AS POSSIBLE.”", { align: "center", color: paper }),
      ], green, 34),
      section("feedback", "Reader feedback", [
        heading("feedback-heading", "HOW WAS THIS ISSUE?"),
        {
          type: "BodyColumns",
          props: {
            id: "forma-feedback-choices", name: "Reply choices",
            left: [feedbackChoice("great", "GREAT")],
            right: [feedbackChoice("fine", "FINE")],
            third: [feedbackChoice("not-for-me", "NOT FOR ME")],
            columnLayout: { desktop: [29, 27, 44], tablet: [29, 27, 44], mobile: [29, 27, 44] },
            stackOnMobile: false, style: { ...plain, gap: 8, padding: 4 },
          },
        },
        text("reply", "Reply prompt", "<p>Reply with your choice and tell us what you’d like to see next.</p>"),
        text("signoff", "The Forma desk", "<p>See you next Friday,<br><strong>The Forma desk</strong></p>"),
      ]),
    ],
  },
  email: {
    root: {
      props: {
        subject: "Forma — The new rules of public space",
        preheader: "Shared streets, the case for print, and design worth making time for.",
        articleHeader: {
          headerText: false, title: false, subtitle: false, date: false, authors: false,
          readingTime: false, cover: true, readOnline: false,
        },
        articleHeaderImage: { src: masthead, alt: "FORMA. Powered by Mailbudget." },
        articleHeaderStyles: { cover: { width: 600, radius: 0, align: "center" } },
      },
    },
    content: [
      {
        type: "EmailHeader",
        props: { id: "forma-email-header", name: "Email header", text: "", style: emailStyle({ padding: 0 }) },
      },
      {
        type: "EmailArticleBody",
        props: {
          id: "forma-email-body", name: "Email body", showTitle: false, showMeta: false,
          style: emailStyle({ padding: 0 }),
        },
      },
      {
        type: "EmailFooter",
        props: {
          id: "forma-email-footer", name: "Email footer",
          text: "You are receiving this email because you subscribed.",
          unsubscribeLabel: "Unsubscribe", unsubscribeUrl: "{{unsubscribe_url}}",
          style: emailStyle({ background: "#F0F0F0", color: green, fontSize: 12, padding: 30 }),
          social: [{
            type: "EmailSocialLinks",
            props: {
              id: "forma-email-social", name: "Social Links", display: "Icons only", iconTone: "Dark", iconSize: 14,
              profiles: { instagram: "https://www.instagram.com/", linkedin: "https://www.linkedin.com/", facebook: "https://www.facebook.com/" },
              style: emailStyle({ align: "right", padding: 0, gap: 6, borderWidth: 1, borderColor: "#A6AEAA", radius: 24 }),
            },
          }],
        },
      },
    ],
  },
};
