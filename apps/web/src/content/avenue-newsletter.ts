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
      id: "avenue-" + id, name: "Divider", label: "•\u00a0•\u00a0•",
      style: { ...textStyle, ...serif, fontSize: 12, color: "#826858", borderColor: dividerColor, borderWidth: 1, padding: 9 },
    },
  };
}

function photo(id: string, src: string, alt: string): Block {
  return { type: "BodyImage", props: { id: "avenue-" + id, name: alt, src, alt, style: { ...textStyle, padding: 4 } } };
}

function list(id: string, items: string[], numbered = false, name = numbered ? "Numbered steps" : "Bulleted list"): Block {
  const tag = numbered ? "ol" : "ul";
  return {
    type: "BodyList",
    props: {
      id: "avenue-" + id, name, style: { ...textStyle },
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
        "<p><strong>Welcome back.</strong> Open your letter with two or three sentences. Say what this issue is about, what caught your eye, and why you wanted to share it.</p><p>Add one more line to invite readers in, as if you were writing to a friend.</p>"),
      divider("opening-divider"),
      heading("calmer-home", "Your first story headline goes here"),
      photo("calmer-home-photo", "/templates/aera/ocean-view-room.png", "A chair in a quiet, light-filled room overlooking the ocean"),
      text("calmer-home-intro", "First story introduction",
        "<p>Introduce your first story in one or two sentences. Tell readers what they can try and how it might help them.</p>"),
      list("calmer-home-steps", [
        "<strong>Name the first step.</strong> Explain it in one short sentence.",
        "<strong>Name the second step.</strong> Say what readers need to do.",
        "<strong>Name the third step.</strong> Add a small tip that makes it easier.",
        "<strong>Name the fourth step.</strong> Say what changes once it is done.",
        "<strong>Name the last step.</strong> Keep it short, or delete this line.",
      ], true),
      divider("notebook-divider"),
      heading("notebooks", "Your second story headline goes here"),
      photo("notebook-photo", "/templates/forma/publication-coffee.png", "A spread of reading material and a cup of coffee"),
      text("notebook-intro", "Second story introduction",
        "<p>Write one or two sentences about something you like. Say what it is, who makes it, and why it is worth a look.</p>"),
      list("notebook-details", [
        "Add the first detail readers should know",
        "Add a second detail you have checked",
        "Add a third detail, or delete this line",
      ]),
      divider("reading-corner-divider"),
      heading("reading-corner", "Your how-to headline goes here"),
      list("reading-corner-steps", [
        "<strong>Start with this.</strong> Explain the first thing to do in one sentence.",
        "<strong>Then do this.</strong> Explain the second thing, with a helpful detail.",
        "<strong>Next, do this.</strong> Explain the third thing in one sentence.",
        "<strong>Finish with this.</strong> Say how readers know they are done.",
      ], true),
      {
        type: "BodyContainer",
        props: {
          id: "avenue-thought", name: "A thought to keep",
          style: { ...textStyle, background: cream, padding: 20 },
          content: [
            text("quote-label", "Quote label", "A THOUGHT TO KEEP", { align: "center", fontSize: 10 }),
            text("quote", "Quote", "“Add a short quote your readers will want to keep.”",
              { ...serif, align: "center", fontSize: 24, lineHeight: 1.3, padding: 10 }),
            text("quote-credit", "Quote attribution", "WHO SAID IT", { align: "center", fontSize: 10 }),
          ],
        },
      },
      heading("feedback", "Ask your readers a question here"),
      text("feedback-prompt", "Reader feedback", "<p>Say how their answer helps you, and ask them to reply with one of these answers.</p>"),
      list("feedback-choices", ["First answer", "Second answer", "Third answer"], false, "Answer choices"),
      text("signoff", "Sign-off", "<p>Write your sign-off here,</p>"),
      text("signature", "Signature", "Your name", { ...serif, fontSize: 20, padding: 6 }),
    ],
  },
  email: {
    root: {
      props: {
        subject: "Your email subject goes here",
        preheader: "Write one short line that tells readers what is inside.",
        readOnlinePosition: "top",
        articleHeader: {
          headerText: false, title: false, subtitle: false, date: false, authors: false,
          readingTime: false, cover: true, readOnline: true,
        },
        articleHeaderImage: { src: "/templates/email/avenue/masthead.png", alt: "Avenue. Powered by Publinn." },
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
