import { defaultBodyStyle, type BodyStyle, type NewsletterDesign } from "./model.ts";
import { emailStyle } from "../puck/newsletter/render.ts";

const ink = "#3D2A20";
const muted = "#625249";
const dividerColor = "#D7C7BC";
const cream = "#F6F1EB";
const paper = "#FFFFFF";
const inset = 20;

const textStyle = {
  ...defaultBodyStyle, color: muted, background: "transparent", fontSize: 14, lineHeight: 1.55,
  padding: 0, radius: 0,
};
const serif = { font: "Georgia", fontStyle: "italic", color: ink } as const;
type Block = NewsletterDesign["body"]["content"][number];

function text(id: string, name: string, html: string, style: Partial<BodyStyle> = {}): Block {
  return { type: "BodyText", props: { id: "avenue-" + id, name, html, style: { ...textStyle, ...style } } };
}

function heading(id: string, title: string): Block {
  return {
    type: "BodyHeading",
    props: {
      id: "avenue-" + id, name: title, html: title, level: "h2",
      style: { ...textStyle, ...serif, fontWeight: 400, fontSize: 27, lineHeight: 1.2, padding: 2 },
    },
  };
}

function divider(id: string): Block {
  return {
    type: "BodyDivider",
    props: {
      id: "avenue-" + id, name: "Avenue divider", label: "Avenue",
      style: { ...textStyle, ...serif, fontSize: 12, color: "#826858", borderColor: dividerColor, borderWidth: 1, padding: 9 },
    },
  };
}

function photo(id: string, src: string, alt: string): Block {
  return { type: "BodyImage", props: { id: "avenue-" + id, name: alt, src, alt, style: { ...textStyle, padding: 4 } } };
}

function list(id: string, items: string[], numbered = false): Block {
  const tag = numbered ? "ol" : "ul";
  return {
    type: "BodyList",
    props: {
      id: "avenue-" + id, name: numbered ? "Numbered steps" : "Bulleted list", style: { ...textStyle },
      html: `<${tag}>${items.map((item) => "<li>" + item + "</li>").join("")}</${tag}>`,
    },
  };
}

export const avenueNewsletterTemplate: NewsletterDesign & { id: string; description: string } = {
  id: "avenue-newsletter",
  name: "Avenue Newsletter",
  description: "A quiet editorial letter with serif headlines, illustrated stories, and a cream footer.",
  body: {
    root: { props: {} },
    content: [
      text("opening", "Letter from the editor",
        "<p><strong>Welcome back.</strong> This week, we’re making room for the things that help us slow down. A calmer corner, a notebook worth keeping, and a little time away from a screen.</p><p>Make yourself a coffee and settle in. Here’s what we’ve been reading and trying this week.</p>"),
      divider("opening-divider"),
      heading("calmer-home", "Five small changes for a calmer home"),
      photo("calmer-home-photo", "/templates/aera/ocean-view-room.png", "A chair in a quiet, light-filled room overlooking the ocean"),
      text("calmer-home-intro", "Calmer home introduction",
        "<p>A calmer space usually starts with what you already have. Try one of these this week and see how it changes the way the room feels.</p>"),
      list("calmer-home-steps", [
        "<strong>Clear one surface.</strong> A small empty space can change the feel of a room.",
        "<strong>Let the light in.</strong> Open the curtains before you reach for your phone.",
        "<strong>Keep a basket nearby.</strong> Give the things you pick up every day a home.",
        "<strong>Turn on a lamp.</strong> Soft light makes a room feel more restful at night.",
        "<strong>Bring one thing in from outside.</strong> A branch, leaf, or stone can be enough.",
      ], true),
      divider("notebook-divider"),
      heading("notebooks", "Notebooks made for slow mornings"),
      photo("notebook-photo", "/templates/forma/publication-coffee.png", "A spread of reading material and a cup of coffee"),
      text("notebook-intro", "Notebook introduction",
        "<p>Paper &amp; Pine makes notebooks from recycled paper, bound by hand in small batches. They sit flat on the table while you write.</p>"),
      list("notebook-details", [
        "Thick paper that takes ink without bleeding through",
        "Pages that lie flat at the spine",
        "A compact size for a bag or bedside table",
      ]),
      divider("reading-corner-divider"),
      heading("reading-corner", "Set up a reading corner in an afternoon"),
      list("reading-corner-steps", [
        "<strong>Find the light.</strong> Choose a spot near a window for afternoon reading.",
        "<strong>Pick one good chair.</strong> Add a footrest or a cushion if it helps you settle in.",
        "<strong>Add a small table.</strong> Leave room for a cup and the book you’re reading.",
        "<strong>Use a warm lamp.</strong> Put the light at shoulder height for evenings.",
      ], true),
      {
        type: "BodyContainer",
        props: {
          id: "avenue-thought", name: "A thought to keep",
          style: { ...textStyle, background: cream, padding: 20 },
          content: [
            text("quote-label", "Quote label", "A THOUGHT TO KEEP", { align: "center", fontSize: 10 }),
            text("quote", "Quote", "“Nature does not hurry, yet everything is accomplished.”",
              { ...serif, align: "center", fontSize: 24, lineHeight: 1.3, padding: 10 }),
            text("quote-credit", "Quote attribution", "LAO TZU", { align: "center", fontSize: 10 }),
          ],
        },
      },
      heading("feedback", "What did you think of today’s letter?"),
      text("feedback-prompt", "Reader feedback", "<p>Your answer helps us write better letters. Reply and tell us what worked for you.</p>"),
      list("feedback-choices", ["Loved it", "It was OK", "Not for me"]),
      text("signoff", "Sign-off", "<p>Until next Sunday,</p>"),
      text("signature", "Signature", "Daniel and the Avenue team", { ...serif, fontSize: 20, padding: 6 }),
    ],
  },
  email: {
    root: {
      props: {
        subject: "A quieter kind of Sunday",
        preheader: "A calmer home, handmade notebooks, and a reading corner of your own.",
        readOnlinePosition: "top",
        articleHeader: {
          headerText: false, title: false, subtitle: false, date: false, authors: false,
          readingTime: false, cover: true, readOnline: true,
        },
        articleHeaderImage: { src: "/templates/email/avenue/masthead.png", alt: "Avenue. Powered by Mailbudget." },
        articleHeaderStyles: {
          cover: { width: 560, radius: 0, align: "center" },
          readOnline: { align: "right", fontSize: 11, color: ink },
        },
      },
    },
    content: [
      {
        type: "EmailHeader",
        props: {
          id: "avenue-email-header", name: "Email header", text: "",
          style: emailStyle({ background: paper, padding: 0, paddingTop: 12, paddingBottom: 14, paddingLeft: inset, paddingRight: inset }),
        },
      },
      {
        type: "EmailArticleBody",
        props: {
          id: "avenue-email-body", name: "Email body", showTitle: false, showMeta: false,
          style: emailStyle({ padding: 0, paddingLeft: inset + 8, paddingRight: inset + 8, paddingBottom: 22 }),
        },
      },
      {
        type: "EmailFooter",
        props: {
          id: "avenue-email-footer", name: "Email footer",
          text: "You’re receiving this letter because you subscribed.",
          unsubscribeLabel: "Unsubscribe", unsubscribeUrl: "{{unsubscribe_url}}",
          style: emailStyle({ background: cream, color: ink, font: "Georgia", fontSize: 12, align: "center", padding: 25 }),
          social: [{
            type: "EmailSocialLinks",
            props: {
              id: "avenue-social", name: "Social Links", display: "Text only", iconTone: "Dark", iconSize: 16,
              profiles: { instagram: "https://www.instagram.com/", linkedin: "https://www.linkedin.com/", facebook: "https://www.facebook.com/" },
              style: emailStyle({ align: "center", padding: 0, gap: 12, fontSize: 10, color: muted }),
            },
          }],
        },
      },
    ],
  },
};
