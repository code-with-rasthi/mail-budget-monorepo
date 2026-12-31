import { emailSection, footerSection } from "../puck/newsletter/post-sections.ts";
import { defaultBodyStyle, type BodyStyle, type NewsletterDesign } from "./model.ts";
import { emailStyle } from "../puck/newsletter/render.ts";
import { aeraAssets } from "../puck/website/templates/aera/assets.ts";

const black = "#101010";
const neutral = "#414141";
const muted = "#666666";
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

function heading(id: string, label: string, level: "h1" | "h2" = "h2", style: Partial<BodyStyle> = {}): Block {
  return {
    type: "BodyHeading",
    props: {
      id: "aera-email-" + id, name: label, html: label, level,
      style: { ...plain, color: black, lineHeight: 1.2, fontSize: level === "h1" ? 34 : 24, paddingBottom: 12, ...style },
    },
  };
}

/** The gap between a photo and the words under it. */
const underPhoto = { paddingTop: 14 };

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

// The space between the pills sits around them: an email's column gap would make the middle one narrower.
function feedbackChoice(index: number, choice: string): Block {
  return {
    type: "BodyButton",
    props: {
      id: "aera-email-feedback-pill-" + index, name: choice, label: choice, href: "",
      style: {
        ...plain, align: "center", paddingLeft: 4, paddingRight: 4,
        button: {
          widthMode: "Fill", background: white, color: black, borderWidth: 1, borderColor: "#D8D8D8",
          fontSize: 12, lineHeight: 1.55, weight: "Regular", radius: 24, padding: 8,
        },
      },
    },
  };
}

const contents = [
  "Your main story headline",
  "Briefly: a line about your short updates",
  "Partner: your partner’s name",
  "Seen: a line about your photos",
  "Using: a line about your recommendations",
  "Before you go: a line about your closing question",
];
const briefs = [
  ["Your first short headline goes here.", "Sum up this story in one sentence, with one fact you have checked."],
  ["Your second short headline goes here.", "Tell readers what happened and why you noticed it."],
  ["Your third short headline goes here.", "Add one useful detail, and a link if there is more to read."],
  ["Your fourth short headline goes here.", "Finish with something lighter, or delete this story."],
];
const gallery = [
  [aeraAssets.sculpture, "A polished steel sculpture", "Write a caption for your first photo."],
  [aeraAssets.portrait, "A person in woven clothes holding a painted bowl", "Write a caption for your second photo."],
  [aeraAssets.glassTower, "Glass towers seen from below", "Write a caption for your third photo."],
];
const galleryCards = gallery.map(([src, alt, caption], index) => [
  photo("gallery-" + index, src, alt),
  text("caption-" + index, "Caption", "<p>" + caption + "</p>", { fontSize: 12, paddingTop: 8 }),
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
            text("opening", "Introduction", "<p>Introduce this edition in two or three sentences. Say what it is about and roughly how long it takes to read.</p>"),
            line("contents-line"),
            ...contents.map((label, index) => text("contents-" + index, label,
              `<p>(0${index + 1}) &nbsp; <strong>${label}</strong></p>`, { color: black })),
          ],
        },
      },
      section("lead", "01", "Lead", [
        photo("lead-photo", aeraAssets.oceanRoom, "An empty room with a wide window overlooking the ocean"),
        heading("lead-title", "Your main story headline goes here", "h2", underPhoto),
        text("lead-intro", "Lead story", "<p>Write two or three sentences about your main story. Say what happened, who it affects, and what readers will learn.</p><p><strong>Key points</strong></p>"),
        list("lead-points", ["Add the first thing readers should remember.", "Add a second point that supports your story.", "Add a third point, or delete this line."]),
        text("lead-close", "Why it matters", "<p><strong>Why it matters:</strong> Explain in one or two sentences why this story matters to your readers.</p>"),
      ], light),
      section("briefly", "02", "Briefly", briefs.flatMap(([title, copy], index) => [
        text("brief-" + index, title, `<p><strong>${title}</strong><br>${copy}</p>`),
        ...(index === briefs.length - 1 ? [] : [line("brief-line-" + index)]),
      ])),
      section("partner", "03", "Partner", [
        photo("partner-photo", aeraAssets.aboutCity, "Modern glass buildings seen across a city park"),
        heading("partner-title", "Your partner’s headline goes here", "h2", underPhoto),
        text("partner-intro", "Partner story", "<p>Describe your partner in one or two sentences. Say what they offer and why your readers might like it.</p>"),
        list("partner-points", ["Add one thing your partner offers", "Add a second detail that helps readers decide", "Add a third detail, or delete this line"]),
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
        heading("using-title", "A headline for this list"),
        list("using-list", [
          "<strong>First item</strong> – say what it is and why you like it",
          "<strong>Second item</strong> – say how you use it",
          "<strong>Third item</strong> – say who it is good for",
          "<strong>Fourth item</strong> – add one short tip",
        ]),
      ], light),
      section("before-you-go", "06", "Before you go", [
        heading("feedback-title", "Ask your readers a short question"),
        {
          type: "BodyColumns",
          props: {
            id: "aera-email-feedback-choices", name: "Feedback choices",
            columnLayout: { desktop: [33.34, 33.33, 33.33], tablet: [33.34, 33.33, 33.33], mobile: [100] },
            stackOnMobile: true,
            style: { ...plain, gap: 0, paddingBottom: 16 },
            left: [feedbackChoice(1, "First answer")],
            right: [feedbackChoice(2, "Second answer")],
            third: [feedbackChoice(3, "Third answer")],
          },
        },
        text("sign-off", "Sign-off", "<p>Ask readers to choose an answer above, and link each button to a form or an email address. Then add a line about your next edition.</p><p>Write your sign-off here,<br><strong>Your name</strong></p>"),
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
      emailSection("aera-email-header", "Masthead", [
        {
          type: "EmailColumns",
          props: {
            id: "aera-email-masthead", name: "Masthead",
            columnLayout: { desktop: [65, 35] }, stackOnMobile: false,
            style: emailStyle({ background: black, verticalAlign: "middle", padding: 20, paddingLeft: inset, paddingRight: inset, gap: 12 }),
            left: [{
              type: "EmailText",
              props: {
                id: "aera-email-wordmark", name: "Publication name", text: "YOUR BRAND",
                style: emailStyle({ padding: 0, background: black, color: white, fontSize: 25, weight: "Bold", letterSpacing: 2 }),
              },
            }],
            right: [{
              type: "EmailText",
              props: {
                id: "aera-email-credit", name: "Publinn credit", text: "Powered by\nPublinn",
                style: emailStyle({ padding: 0, background: black, color: white, fontSize: 12, align: "right" }),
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
