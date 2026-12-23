import { logoipsumAssets } from "../puck/website/templates/logoipsum/assets.ts";
import { emailStyle } from "../puck/newsletter/render.ts";
import { defaultBodyStyle, type BodyData, type BodyStyle, type NewsletterDesign } from "./model.ts";

const burgundy = "#742D2C";
const deepBurgundy = "#3B1716";
const canvas = "#F6F2F1";
const muted = "#637085";
const panelInset = 18;

type IssueBlock = BodyData["content"][number];
const copyStyle = {
  ...defaultBodyStyle, background: "transparent", padding: 0, radius: 0,
  color: muted, fontSize: 14, lineHeight: 1.6,
};

function copy(id: string, name: string, html: string): IssueBlock {
  return { type: "BodyText", props: { id, name, html, style: { ...copyStyle } } };
}

function list(id: string, name: string, items: string[]): IssueBlock {
  return {
    type: "BodyList",
    props: {
      id, name, html: `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`,
      style: { ...copyStyle },
    },
  };
}

function title(id: string, text: string): IssueBlock {
  return {
    type: "BodyHeading",
    props: {
      id, name: text, html: `✱  ${text}`, level: "h2",
      style: { ...copyStyle, padding: 3, color: burgundy, fontSize: 19, lineHeight: 1.3 },
    },
  };
}

function label(id: string, text: string): IssueBlock {
  return {
    type: "BodyText",
    props: {
      id, name: text, html: text,
      style: { ...copyStyle, padding: 3, fontSize: 11, lineHeight: 1.3 },
    },
  };
}

function image(id: string, name: string, src: string, alt: string): IssueBlock {
  return {
    type: "BodyImage",
    props: { id, name, src, alt, style: { ...copyStyle, padding: 3, radius: 6 } },
  };
}

// The transparent strip provides the gap between panels without colouring the shared body.
function panel(id: string, name: string, content: IssueBlock[], style: Partial<BodyStyle> = {}): IssueBlock {
  return {
    type: "BodyContainer",
    props: {
      id, name, style: { ...copyStyle, padding: 6 },
      content: [{
        type: "BodyContainer",
        props: {
          id: `${id}-card`, name: `${name} panel`,
          style: {
            ...copyStyle, background: "#FFFFFF", borderColor: "#DFD0CC", borderWidth: 1,
            radius: 8, padding: 17, ...style,
          },
          content,
        },
      }],
    },
  };
}

const body: BodyData = {
  root: { props: {} },
  content: [
    panel("logoipsum-issue-intro", "Today’s brief", [
      copy("logoipsum-issue-opening", "Issue introduction",
        "<p><strong>Good morning. Add a line here to greet your readers.</strong><br />Introduce your main story in two or three sentences. Say what is new, who it affects, and why it is worth reading today.</p><p><strong>Also today:</strong> name two or three other things in this issue, so readers know what else to look for.</p><p><strong>In today’s brief:</strong></p>"),
      list("logoipsum-issue-brief-list", "In today’s brief", [
        "Your main story headline",
        "Your technology story headline",
        "Your reader tip headline",
        "A line about the rest of this issue",
      ]),
    ]),
    panel("logoipsum-issue-workplace", "Workplace", [
      label("logoipsum-issue-workplace-label", "WORKPLACE"),
      title("logoipsum-issue-workplace-title", "Your main story headline goes here"),
      image("logoipsum-issue-workplace-image", "Workplace photo", logoipsumAssets.newsletterWorkplace,
        "Colleagues behind office windows with a city reflected in the glass"),
      copy("logoipsum-issue-workplace-text", "Workplace story",
        "<p>Write two or three sentences about your main story. Say what happened, who it affects, and where the information comes from.</p><p><strong>Why it matters:</strong> Explain in one sentence why this story matters to your readers.</p>"),
      list("logoipsum-issue-workplace-takeaways", "Main story points", [
        "Add the first thing readers should remember.",
        "Add a second point that supports your story.",
        "Add a third point, or delete this line.",
      ]),
      copy("logoipsum-issue-workplace-closing", "Workplace takeaway",
        "<p><strong>Try this:</strong> Suggest one small thing readers can do this week, and say what they might notice.</p>"),
    ]),
    panel("logoipsum-issue-partner", "Partner feature", [
      label("logoipsum-issue-partner-label", "PARTNER FEATURE"),
      title("logoipsum-issue-partner-title", "Your partner’s headline goes here"),
      image("logoipsum-issue-partner-image", "Glass office towers", logoipsumAssets.glassOfficeTowers,
        "A street-level view of glass office towers"),
      copy("logoipsum-issue-partner-copy", "Partner feature copy",
        "<p>Describe your partner in one or two sentences. Say what they offer and why your readers might like it.</p><p><strong>A short line to introduce the points below</strong></p>"),
      list("logoipsum-issue-partner-list", "Partner feature points", [
        "Add one thing your partner offers.",
        "Add a second detail that helps readers decide.",
        "Add a third detail, or delete this line.",
      ]),
    ]),
    panel("logoipsum-issue-technology", "Technology", [
      label("logoipsum-issue-technology-label", "TECHNOLOGY"),
      title("logoipsum-issue-technology-title", "Your technology headline goes here"),
      image("logoipsum-issue-technology-image", "AI tools photo", logoipsumAssets.newsletterTechnology,
        "A person wearing a virtual reality headset beside a laptop and sticky notes"),
      copy("logoipsum-issue-technology-text", "Technology story",
        "<p>Write two or three sentences about a technology story. Explain what changed in plain words, and how it could affect the way your readers work.</p><p><strong>What to look for:</strong></p>"),
      list("logoipsum-issue-technology-list", "Technology story points", [
        "Add the first thing readers should look for.",
        "Add a second point in one short sentence.",
        "Add a last point, or delete this line.",
      ]),
    ]),
    panel("logoipsum-issue-quick-hits", "Quick Hits", [{
      type: "BodyHeading",
      props: {
        id: "logoipsum-quick-hits-heading", name: "Quick Hits heading", html: "Quick Hits", level: "h2",
        style: { ...copyStyle, color: "#FFFFFF", fontSize: 27, lineHeight: 1.2, align: "center" },
      },
    }], { background: deepBurgundy, gradientTo: burgundy, gradientAngle: 135, borderWidth: 0, padding: 28 }),
    panel("logoipsum-issue-reader-tip", "Reader tip of the week", [
      label("logoipsum-issue-reader-label", "READER TIP OF THE WEEK"),
      title("logoipsum-issue-reader-title", "Your reader tip headline goes here"),
      image("logoipsum-issue-reader-image", "Ideas photo", logoipsumAssets.newsletterIdeas,
        "A light bulb in front of a wall of colourful sticky notes"),
      copy("logoipsum-issue-reader-intro", "Reader tip introduction",
        "<p>Say who sent this week’s tip, with their permission:</p>"),
      {
        type: "BodyContainer",
        props: {
          id: "logoipsum-issue-reader-quote", name: "Reader quote",
          style: { ...copyStyle, background: canvas, borderColor: "#DFD0CC", borderWidth: 1, padding: 12, radius: 5 },
          content: [copy("logoipsum-issue-reader-quote-text", "Quote text",
            "“Add the reader’s tip here, in their own words. Two or three sentences work well. Check the quote with them before you send it.”")],
        },
      },
      copy("logoipsum-issue-reader-outro", "Reader reply prompt",
        "<p>Invite readers to send you a tip. <strong>Ask them to reply to this email</strong> and say how you will use it.</p>"),
    ]),
    panel("logoipsum-issue-tools", "Trending tools", [
      title("logoipsum-issue-tools-title", "Trending tools"),
      list("logoipsum-issue-tools-list", "Trending tools list", [
        "<strong>First tool</strong> – say what it does and who it helps",
        "<strong>Second tool</strong> – say what problem it solves",
        "<strong>Third tool</strong> – say how you have used it",
        "<strong>Fourth tool</strong> – say why readers might try it",
      ]),
    ]),
    panel("logoipsum-issue-digest", "Everything else today", [
      title("logoipsum-issue-digest-title", "Everything else today"),
      copy("logoipsum-issue-digest-text", "Today’s short reads",
        "<p><strong>First topic:</strong> Sum up a short story in one sentence, and link to where you read it.</p><p><strong>Second topic:</strong> Add another short story. Check any numbers before you include them.</p><p><strong>Third topic:</strong> Share one more update your readers would want to know about.</p><p><strong>Fourth topic:</strong> Finish with something lighter, or delete this line.</p>"),
    ]),
    panel("logoipsum-issue-highlights", "Highlights from the week", [
      title("logoipsum-issue-highlights-title", "Highlights from the week"),
      list("logoipsum-issue-highlights-list", "Weekly highlights", [
        "Add a link to your last issue: <strong>its headline</strong>",
        "Add a link to a useful guide: <strong>its title</strong>",
        "Add a link to an older post: <strong>its headline</strong>",
      ]),
    ]),
  ],
};

export const logoipsumNewsletterTemplate: NewsletterDesign & { id: string; description: string } = {
  id: "logoipsum-newsletter",
  name: "Logoipsum Newsletter",
  description: "The Logoipsum banner, illustrated stories, and a burgundy Quick Hits section.",
  body,
  email: {
    root: {
      props: {
        subject: "Your email subject goes here",
        preheader: "Write one short line that tells readers what is inside.",
        canvasColor: canvas,
        readOnlinePosition: "top",
        articleHeader: {
          headerText: false, title: false, subtitle: false, authors: false,
          date: false, readingTime: false, cover: true, readOnline: true,
        },
        articleHeaderImage: {
          src: logoipsumAssets.newsletterBanner,
          alt: "Logoipsum. Powered by Publinn.",
        },
        articleHeaderStyles: {
          cover: { width: 600, radius: 7, align: "center" },
          readOnline: { align: "right", fontSize: 12, color: burgundy },
        },
      },
    },
    content: [
      {
        type: "EmailHeader",
        props: {
          id: "logoipsum-email-header",
          name: "Email header",
          text: "",
          style: emailStyle({
            background: "transparent", padding: 0, paddingTop: 14, paddingBottom: 5,
            paddingLeft: panelInset, paddingRight: panelInset,
          }),
        },
      },
      {
        type: "EmailArticleBody",
        props: {
          id: "logoipsum-email-body",
          name: "Newsletter body",
          showTitle: false,
          showMeta: false,
          style: emailStyle({
            background: "transparent", padding: 0, paddingBottom: 5,
            paddingLeft: panelInset - 6, paddingRight: panelInset - 6,
          }),
        },
      },
      {
        type: "EmailFooter",
        props: {
          id: "logoipsum-email-footer",
          name: "Email footer",
          text: "You’re receiving this because you subscribed to this newsletter.",
          unsubscribeLabel: "Unsubscribe",
          unsubscribeUrl: "{{unsubscribe_url}}",
          social: [{
            type: "EmailSocialLinks",
            props: {
              id: "logoipsum-email-social",
              name: "Social Links",
              profiles: {
                instagram: "https://www.instagram.com/",
                linkedin: "https://www.linkedin.com/",
                facebook: "https://www.facebook.com/",
              },
              display: "Icons only",
              iconTone: "Light",
              iconSize: 14,
              style: emailStyle({
                align: "center", padding: 0, gap: 8, color: "#FFFFFF",
                borderColor: "#CDBAB8", borderWidth: 1, radius: 30,
              }),
            },
          }],
          style: emailStyle({
            background: deepBurgundy, backgroundType: "gradient", gradientTo: burgundy, gradientAngle: 135,
            color: "#FFFFFF", align: "center", padding: 29, fontSize: 11,
            radius: 8, footerInset: panelInset,
          }),
        },
      },
    ],
  },
};
