import { banner, emailSection, footerSection } from "../puck/newsletter/post-sections.ts";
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
      style: { ...plain, fontSize: 28, fontWeight: 700, lineHeight: 1.18, paddingBottom: 12, ...style },
    },
  };
}

/** The gap between a photo and the words under it. */
const underPhoto = { paddingTop: 14 };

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
      style: { ...plain, gap: 10, paddingTop: 6, paddingBottom: 6 },
      columnLayout: { desktop: widths, tablet: widths, mobile: widths }, stackOnMobile: false,
    },
  };
}

// The space between the boxes sits inside them: an email's column gap would make the middle one narrower.
function feedbackChoice(id: string, label: string, sides: Partial<BodyStyle>): Block {
  return {
    type: "BodyButton",
    props: {
      id: "forma-choice-" + id, name: label, label, href: "",
      style: {
        ...plain, ...sides, align: "center",
        button: {
          widthMode: "Fill", background: paper, color: green, borderWidth: 1, borderColor: green,
          fontSize: 12, lineHeight: 1.55, weight: "Bold", radius: 2, padding: 8,
        },
      },
    },
  };
}

const thirds = [33.34, 33.33, 33.33];
const contents = [
  "The big story: your main headline",
  "In brief: a line about your short updates",
  "In pictures",
  "Read, watch, listen",
  "Overheard",
];
const briefs = [
  ["Your first short headline goes here.", "Sum up this story in one sentence, with one fact you have checked."],
  ["Your second short headline goes here.", "Tell readers what happened and why you noticed it."],
  ["Your third short headline goes here.", "Add one useful detail, and a link if there is more to read."],
  ["Your fourth short headline goes here.", "Finish with something lighter, or delete this story."],
];
const recommendations = [
  ["READ", "The title of something worth reading", "Where to find it · how long it takes to read"],
  ["WATCH", "The title of something worth watching", "Where to find it · how long it takes to watch"],
  ["LISTEN", "The title of something worth hearing", "Where to find it · how long it takes to hear"],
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
          "<p><strong>Morning.</strong> Introduce this issue in two or three sentences. Name your main story, mention one or two others, and give readers a reason to keep reading.</p>"),
        ...contents.flatMap((label, index) => [
          rails("contents-" + index, "0" + (index + 1), [text("contents-copy-" + index, label, "<strong>" + label + "</strong>")], 12),
          ...(index < contents.length - 1 ? [divider("contents-rule-" + index)] : []),
        ]),
      ]),
      section("public-space", "The big story", [
        photo("public-space-photo", formaAssets.culture, "Two people talk by a window overlooking a city"),
        heading("public-space-heading", "YOUR MAIN STORY HEADLINE", underPhoto),
        text("public-space-intro", "Introduction", "<p>Write two or three sentences about your main story. Say what happened, who it affects, and what readers will learn from it.</p><p><strong>What we saw:</strong></p>"),
        list("public-space-list", [
          "Add the first thing readers should remember.",
          "Add a second point that supports your story.",
          "Add a third point, or delete this line.",
        ]),
        text("public-space-close", "Why it matters", "<p><strong>Why it matters:</strong> Explain in one or two sentences why this story matters to your readers.</p>"),
        storyButton("public-space"),
      ]),
      section("briefs", "In brief", [
        heading("briefs-heading", "IN BRIEF", { color: paper }),
        ...briefs.flatMap(([title, copy], index) => [
          text("brief-" + index, title, "<p><strong>" + title + "</strong><br>" + copy + "</p>", { color: "#EDF4F0" }),
          ...(index < briefs.length - 1 ? [divider("brief-rule-" + index, "#7E9E8E")] : []),
        ]),
      ], green),
      section("print", "Second story", [
        photo("print-photo", formaAssets.magazine, "Printed pages with a sprig of yellow flowers"),
        heading("print-heading", "YOUR SECOND HEADLINE", underPhoto),
        text("print-intro", "Introduction", "<p>Write two or three sentences about your second story. Give readers enough to understand it before they click through.</p><p><strong>What caught our eye:</strong></p>"),
        list("print-list", ["Add one detail that caught your eye.", "Add a second detail you have checked.", "Add a third detail, or delete this line."]),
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
              text("gallery-art-caption", "Caption", "<p>Write a caption for your first photo.</p>", { fontSize: 12, color: muted, paddingTop: 8 }),
            ],
            right: [
              photo("gallery-reading", logoipsumAssets.reader, "A reader by a sunlit window"),
              text("gallery-reading-caption", "Caption", "<p>Write a caption for your second photo.</p>", { fontSize: 12, color: muted, paddingTop: 8 }),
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
        heading("quote", "“ADD A SHORT QUOTE YOUR READERS WILL REMEMBER.”", { align: "center", color: paper, paddingBottom: 0 }),
      ], green, 34),
      section("feedback", "Reader feedback", [
        heading("feedback-heading", "ASK YOUR READERS A QUESTION"),
        {
          type: "BodyColumns",
          props: {
            id: "forma-feedback-choices", name: "Reply choices",
            left: [feedbackChoice("great", "REPLY 1", { paddingRight: 8 })],
            right: [feedbackChoice("fine", "REPLY 2", { paddingLeft: 4, paddingRight: 4 })],
            third: [feedbackChoice("not-for-me", "REPLY 3", { paddingLeft: 8 })],
            columnLayout: { desktop: thirds, tablet: thirds, mobile: thirds },
            stackOnMobile: false, style: { ...plain, gap: 0, paddingTop: 4, paddingBottom: 16 },
          },
        },
        text("reply", "Reply prompt", "<p>Ask readers to choose an answer above, and say how it helps you. Link each button to a form or an email address.</p>"),
        text("signoff", "Sign-off", "<p>Write your sign-off here,<br><strong>Your name</strong></p>"),
      ]),
    ],
  },
  email: {
    root: {
      props: {
        subject: "Your email subject goes here",
        preheader: "Write one short line that tells readers what is inside.",
        layoutVersion: 2,
      },
    },
    content: [
      emailSection("forma-email-header", "Masthead", [
        banner("forma-banner", masthead, "FORMA. Powered by Publinn."),
      ]),
      {
        type: "EmailArticleBody",
        props: {
          id: "forma-email-body", name: "Article Content", showTitle: false, showMeta: false,
          style: emailStyle({ padding: 0 }),
        },
      },
      footerSection({
          id: "forma-email-footer",
          text: "You are receiving this email because you subscribed.",
          style: emailStyle({ background: "#F0F0F0", color: green, fontSize: 12, padding: 30 }),
          social: [{
            type: "EmailSocialLinks",
            props: {
              id: "forma-email-social", name: "Social Links", display: "Icons only", iconTone: "Dark", iconSize: 14,
              profiles: { instagram: "https://www.instagram.com/", linkedin: "https://www.linkedin.com/", facebook: "https://www.facebook.com/" },
              style: emailStyle({ align: "right", padding: 0, gap: 6, borderWidth: 1, borderColor: "#A6AEAA", radius: 24 }),
            },
          }],
      }),
    ],
  },
};
