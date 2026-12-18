import { logoipsumAssets } from "../puck/website/templates/logoipsum/assets.ts";
import { SAMPLE_EMAIL_HEADER_IMAGE } from "../puck/newsletter/article-header.ts";
import { emailStyle } from "../puck/newsletter/render.ts";
import { defaultBodyStyle, type BodyData, type NewsletterDesign } from "./model.ts";

const burgundy = "#612624";
const ivory = "#F8F0ED";
const sampleStyle = { ...defaultBodyStyle, color: "#263542", fontSize: 16, padding: 8 };

const sections = [
  {
    id: "architecture",
    title: "Looking beyond the familiar",
    src: logoipsumAssets.sampleArchitecture,
    alt: "A blue tower at dusk beside a street-level view of glass buildings",
    copy: "The same building can feel completely different from the pavement and from across the city. Try looking at a familiar place from a different distance before deciding what makes it memorable.",
  },
  {
    id: "workplace",
    title: "The power of a different perspective",
    src: logoipsumAssets.sampleWorkplace,
    alt: "Colleagues at work, hands on a laptop, and silhouettes behind office windows",
    copy: "At work, a question from someone outside the room can uncover an assumption the rest of us share. Ask how they would describe the problem in their own words.",
  },
  {
    id: "sunset",
    title: "Finding room for the ordinary",
    src: logoipsumAssets.sampleSunset,
    alt: "Two people celebrating together at sunset",
    copy: "A moment with a friend can tell us more about a day than anything we crossed off a list. Give yourself time to notice the moments you would like to remember.",
  },
  {
    id: "outdoors",
    title: "Staying curious and looking closer",
    src: logoipsumAssets.sampleOutdoors,
    alt: "A person examining a flower and a group pausing on a mountain trail",
    copy: "On a walk, spend five minutes looking for details you would usually pass. Pay attention to the small things at your feet as well as the view ahead.",
  },
  {
    id: "railway",
    title: "A new way forward",
    src: logoipsumAssets.sampleRailway,
    alt: "Railway tracks leading into sunlit mist",
    copy: "This week, choose one familiar route, task, or conversation. Change one detail and see what you learn about the things you thought you knew.",
  },
];

const body: BodyData = {
  root: { props: {} },
  content: [
    {
      type: "BodyText",
      props: {
        id: "logoipsum-issue-intro",
        name: "Issue introduction",
        style: { ...sampleStyle, fontSize: 18 },
        html: "<p>Some discoveries start with looking again. In this issue we revisit familiar places, routines, and conversations to see what a different point of view can reveal.</p>",
      },
    },
    ...sections.flatMap(({ id, title, src, alt, copy }): BodyData["content"] => [
      {
        type: "BodyHeading",
        props: {
          id: `logoipsum-issue-${id}-title`,
          name: `${title} heading`,
          level: "h2",
          html: title,
          style: { ...sampleStyle, fontSize: 24, color: burgundy },
        },
      },
      {
        type: "BodyImage",
        props: {
          id: `logoipsum-issue-${id}-image`,
          name: `${title} image`,
          src,
          alt,
          style: { ...sampleStyle, padding: 0, radius: 5 },
        },
      },
      {
        type: "BodyText",
        props: {
          id: `logoipsum-issue-${id}-text`,
          name: `${title} copy`,
          html: `<p>${copy}</p>`,
          style: { ...sampleStyle },
        },
      },
    ]),
  ],
};

export const logoipsumNewsletterTemplate: NewsletterDesign & { id: string; description: string } = {
  id: "logoipsum-newsletter",
  name: "Logoipsum Newsletter",
  description: "An editorial newsletter with a Logoipsum masthead and burgundy accents.",
  body,
  email: {
    root: {
      props: {
        subject: "The art of seeing things differently",
        preheader: "Five familiar scenes and what we notice when we look again.",
        articleHeader: { subtitle: true, authors: true, date: true, readingTime: false, cover: true },
        articleHeaderImage: SAMPLE_EMAIL_HEADER_IMAGE,
        articleHeaderStyles: { cover: { radius: 6 } },
      },
    },
    content: [
      {
        type: "EmailImage",
        props: {
          id: "logoipsum-email-masthead",
          name: "Logoipsum masthead",
          src: logoipsumAssets.emailLogo,
          style: emailStyle({
            alt: "Logoipsum", widthMode: "Fixed", width: 142, background: ivory,
            align: "center", paddingTop: 31, paddingBottom: 28,
          }),
        },
      },
      {
        type: "EmailDivider",
        props: {
          id: "logoipsum-email-divider",
          name: "Burgundy rule",
          style: emailStyle({ background: ivory, borderColor: burgundy, borderWidth: 2, padding: 0 }),
        },
      },
      {
        type: "EmailArticleBody",
        props: {
          id: "logoipsum-email-body",
          name: "Newsletter body",
          showTitle: true,
          showMeta: true,
          style: emailStyle({
            font: "Georgia", color: burgundy, paddingTop: 38, paddingBottom: 34,
            paddingLeft: 28, paddingRight: 28,
          }),
        },
      },
      {
        type: "EmailFooter",
        props: {
          id: "logoipsum-email-footer",
          name: "Logoipsum footer",
          text: "Logoipsum · Fresh ideas. Thoughtful stories.\nThanks for reading.",
          unsubscribeLabel: "Unsubscribe",
          unsubscribeUrl: "{{unsubscribe_url}}",
          style: emailStyle({ background: burgundy, color: ivory, align: "center", padding: 32, fontSize: 13 }),
        },
      },
    ],
  },
};
