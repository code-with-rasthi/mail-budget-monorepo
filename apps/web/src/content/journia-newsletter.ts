import { defaultBodyStyle, type BodyData, type BodyStyle, type NewsletterDesign } from "./model.ts";
import { banner, emailSection, emailWidget, footerSection } from "../puck/newsletter/post-sections.ts";
import { emailStyle } from "../puck/newsletter/render.ts";

const ink = "#243644",
  paper = "#FFFDF8";
const plain: BodyStyle = {
  ...defaultBodyStyle,
  color: ink,
  background: "transparent",
  padding: 0,
  radius: 0,
  fontSize: 15,
  lineHeight: 1.65,
};
type BodyBlock = BodyData["content"][number];
function copy(id: string, html: string): BodyBlock {
  return {
    type: "BodyText",
    props: { id: "journia-" + id, name: id.replaceAll("-", " "), html, style: plain },
  };
}
function title(id: string, html: string): BodyBlock {
  return {
    type: "BodyHeading",
    props: {
      id: "journia-" + id,
      name: html,
      html,
      level: "h2",
      style: { ...plain, fontSize: 25, fontWeight: 700, lineHeight: 1.2, paddingBottom: 12 },
    },
  };
}
function photo(id: string, src: string, alt: string): BodyBlock {
  return {
    type: "BodyImage",
    props: {
      id: "journia-" + id,
      name: alt,
      src,
      alt,
      webFrame: { height: 320, fit: "Cover" },
      style: { ...plain, radius: 6, paddingBottom: 14 },
    },
  };
}
function story(
  id: string,
  name: string,
  opening: string,
  image: string,
  alt: string,
  detail: string,
): BodyBlock {
  return {
    type: "BodyContainer",
    props: {
      id: "journia-story-" + id,
      name,
      style: { ...plain, padding: 28 },
      content: [
        title(id + "-heading", name),
        copy(id + "-intro", opening),
        photo(id + "-photo", image, alt),
        copy(id + "-detail", detail),
      ],
    },
  };
}
export const journiaSampleBody: BodyData = {
  root: { props: {} },
  content: [
    copy(
      "welcome",
      "<p><strong>Sample issue.</strong> Hello and welcome. This fictional edition explores small habits, familiar places, and the things we notice when we slow down.</p>",
    ),
    story(
      "small",
      "Start smaller than feels useful",
      "<p>A small daily action can be easier to keep than a plan that asks you to change everything at once. Begin with something that fits into your day.</p>",
      "/templates/journia/tea-on-table.jpg",
      "Tea and a plant on a small table",
      "<p>Try tying the new habit to something you already do. Make a note of what helps, and give yourself room to begin again.</p>",
    ),
    story(
      "heart",
      "Learn one meal by heart",
      "<p>There is comfort in a recipe you can make without checking a screen. Choose a simple meal, make it a few times, and change one thing as you go.</p>",
      "/templates/journia/cooking-at-home.jpg",
      "Cooking in a bright kitchen",
      "<p>It can become a useful little ritual. Share it with someone, or enjoy the quiet of making something for yourself.</p>",
    ),
    story(
      "road",
      "Take the longer road home",
      "<p>A familiar route can still have something to show you. Turn down a different street or stop somewhere you usually pass.</p>",
      "/templates/journia/coastal-road.jpg",
      "A quiet road beside the coast",
      "<p>Leave time to notice what is around you. A useful discovery does not always need a destination.</p>",
    ),
    {
      type: "BodyContainer",
      props: {
        id: "journia-note",
        name: "A note to keep",
        style: { ...plain, background: ink, color: "#FFFFFF", padding: 32, radius: 8 },
        content: [
          {
            ...title("note-title", "A note to keep"),
            props: {
              ...title("note-title", "A note to keep").props,
              style: { ...plain, color: "#FFFFFF", fontSize: 27, align: "center", paddingBottom: 12 },
            },
          } as BodyBlock,
          {
            ...copy(
              "note-text",
              "<p>You do not have to change your life.<br>You only have to change tomorrow morning.</p>",
            ),
            props: {
              ...copy("note-text", "<p>You do not have to change your life.<br>You only have to change tomorrow morning.</p>").props,
              style: { ...plain, color: "#FFFFFF", align: "center" },
            },
          } as BodyBlock,
        ],
      },
    },
    title("revisit-title", "A little more to explore"),
    ...[
      ["meal-again", "/templates/journia/cooking-at-home.jpg", "Cooking in a bright kitchen", "A meal worth making again", "Try one change to a recipe you already know."],
      ["road-again", "/templates/journia/coastal-road.jpg", "A quiet road beside the coast", "A route worth walking again", "Notice something new on a familiar walk."],
    ].map(([id, src, alt, name, detail]): BodyBlock => ({
      type: "BodyColumns",
      props: {
        id: "journia-" + id, name, columnLayout: { desktop: [35, 65], tablet: [35, 65], mobile: [100] },
        stackOnMobile: true, style: { ...plain, gap: 18 },
        left: [photo(id + "-photo", src, alt)],
        right: [title(id + "-title", name), copy(id + "-text", "<p>" + detail + "</p>")],
      },
    })),
    {
      type: "BodyContainer",
      props: {
        id: "journia-try",
        name: "Try one of these",
        style: { ...plain, background: "#E8EFF2", padding: 24 },
        content: [
          title("try-heading", "Try one of these"),
          {
            type: "BodyList",
            props: {
              id: "journia-try-list",
              name: "Small things to try",
              html: "<ul><li>Make one meal you know by heart.</li><li>Put your phone away for a short walk.</li><li>Call someone you have been thinking about.</li></ul>",
              style: plain,
            },
          },
        ],
      },
    },
    copy("reply", "<p>How was this issue? Reply with one thing you would like to read next.</p>"),
  ],
};
export const journiaNewsletterTemplate: NewsletterDesign & { id: string; description: string } = {
  id: "journia-newsletter",
  name: "Journia Newsletter",
  description:
    "Three illustrated stories and a note to keep.",
  body: journiaSampleBody,
  email: {
    root: {
      props: {
        subject: "Sample issue — The quiet power of everyday habits",
        preheader: "Three small ideas for a more thoughtful morning.",
        layoutVersion: 2,
      },
    },
    content: [
      emailWidget("EmailReadOnline", "journia-email-online", { color: ink, align: "center", fontSize: 12, paddingBottom: 10 }, "Open in browser"),
      emailSection("journia-email-header", "Journia masthead", [
        {
          type: "EmailColumns",
          props: {
            id: "journia-email-brand", name: "Journia logo and publication name",
            left: [banner("journia-email-wordmark", "/templates/journia/email-mark.png", "Journia symbol", { widthMode: "Fixed", width: 36, align: "right" })],
            right: [emailWidget("EmailPublicationName", "journia-email-name", { align: "left", color: "#FFFFFF", fontSize: 30 }, "Journia")],
            columnLayout: { desktop: [39, 61] }, stackOnMobile: false,
            style: emailStyle({ background: "transparent", padding: 0, gap: 12, verticalAlign: "middle" }),
          },
        },
      ], { background: ink, padding: 32, radius: 10 }),
      emailSection("journia-email-opening", "Issue title and description", [
        emailWidget("EmailPostTitle", "journia-email-title", { color: ink, fontSize: 30, paddingBottom: 8 }),
        emailWidget("EmailExcerpt", "journia-email-excerpt", { color: ink, fontSize: 15 }),
      ], { background: paper, paddingTop: 26, paddingLeft: 25, paddingRight: 25 }),
      {
        type: "EmailArticleBody",
        props: {
          id: "journia-email-body",
          name: "Article body",
          showTitle: false,
          showMeta: false,
          style: emailStyle({ background: paper, padding: 25 }),
        },
      },
      footerSection({
        id: "journia-email-footer",
        text: "You are receiving this email because you subscribed.",
        style: emailStyle({ background: ink, color: "#FFFFFF", padding: 30, align: "center" }),
        social: [{
          type: "EmailSocialLinks",
          props: {
            id: "journia-email-social", name: "Social links", display: "Icons only", iconTone: "Light", iconSize: 14,
            profiles: { instagram: "https://www.instagram.com/", linkedin: "https://www.linkedin.com/", facebook: "https://www.facebook.com/" },
            style: emailStyle({ align: "center", padding: 0, gap: 8 }),
          },
        }],
      }),
    ],
  },
};
