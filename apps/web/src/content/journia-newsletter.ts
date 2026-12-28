import { defaultBodyStyle, type BodyData, type BodyStyle, type NewsletterDesign } from "./model.ts";
import { emailSection, emailWidget, footerSection } from "../puck/newsletter/post-sections.ts";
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
      style: { ...plain, fontSize: 25, fontWeight: 700, lineHeight: 1.2 },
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
      style: { ...plain, radius: 6 },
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
              style: { ...plain, color: "#FFFFFF", fontSize: 27, align: "center" },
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
    "Template 8. A quiet navy-and-paper newsletter with three illustrated stories and a note to keep.",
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
      emailSection("journia-email-header", "Journia masthead", [
        emailWidget(
          "EmailPublicationName",
          "journia-email-wordmark",
          { background: ink, color: "#FFFFFF", fontSize: 34, align: "center", padding: 30 },
          "Journia",
        ),
      ]),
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
        social: [],
      }),
    ],
  },
};
