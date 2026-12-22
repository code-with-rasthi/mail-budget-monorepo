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
        "<p><strong>Good morning, and welcome to the 2,140 people who joined us this week.</strong><br />Small teams are quietly beating big ones. New data shows groups of five to eight people ship work twice as often, and large companies are starting to copy them.</p><p><strong>Also today:</strong> a smarter way to plan your week, the first real rules for AI at work, and a ten-minute habit from one of our readers.</p><p><strong>In today’s brief:</strong></p>"),
      list("logoipsum-issue-brief-list", "In today’s brief", [
        "Small teams are beating big ones",
        "The new rules of working with AI tools",
        "A ten-minute habit for better ideas",
        "Trending tools and everything else today",
      ]),
    ]),
    panel("logoipsum-issue-workplace", "Workplace", [
      label("logoipsum-issue-workplace-label", "WORKPLACE"),
      title("logoipsum-issue-workplace-title", "Small teams are beating big ones"),
      image("logoipsum-issue-workplace-image", "Workplace photo", logoipsumAssets.newsletterWorkplace,
        "Colleagues behind office windows with a city reflected in the glass"),
      copy("logoipsum-issue-workplace-text", "Workplace story",
        "<p>A new study of 1,200 companies found that teams of five to eight people ship work about twice as often as larger groups, and lose far less time to meetings.</p><p><strong>Why it matters:</strong> Smaller teams have fewer handoffs and can make decisions closer to the work.</p>"),
      list("logoipsum-issue-workplace-takeaways", "What small teams do differently", [
        "Give one person clear ownership of each decision.",
        "Write down the next step so fewer conversations need a meeting.",
        "Check what shipped at the end of each week.",
      ]),
      copy("logoipsum-issue-workplace-closing", "Workplace takeaway",
        "<p><strong>Try this:</strong> Give one small team a goal it can own from start to finish, then see how quickly it gets to a useful first version.</p>"),
    ]),
    panel("logoipsum-issue-partner", "Partner feature", [
      label("logoipsum-issue-partner-label", "PARTNER FEATURE"),
      title("logoipsum-issue-partner-title", "Plan your entire week in five minutes"),
      image("logoipsum-issue-partner-image", "Glass office towers", logoipsumAssets.glassOfficeTowers,
        "A street-level view of glass office towers"),
      copy("logoipsum-issue-partner-copy", "Partner feature copy",
        "<p>Northwind brings your calendar, priorities, and team check-ins into one place so you can see what matters this week.</p><p><strong>A simpler weekly plan</strong></p>"),
      list("logoipsum-issue-partner-list", "Weekly planning steps", [
        "Pick the three things that need your attention.",
        "Set aside time for work that needs focus.",
        "Share the plan with your team.",
      ]),
    ]),
    panel("logoipsum-issue-technology", "Technology", [
      label("logoipsum-issue-technology-label", "TECHNOLOGY"),
      title("logoipsum-issue-technology-title", "The new rules of working with AI tools"),
      image("logoipsum-issue-technology-image", "AI tools photo", logoipsumAssets.newsletterTechnology,
        "A person wearing a virtual reality headset beside a laptop and sticky notes"),
      copy("logoipsum-issue-technology-text", "Technology story",
        "<p>Companies are writing their first real policies for AI at work. Most now say which tools people can use, what information can be shared, and when a person needs to review the result.</p><p><strong>What to look for:</strong></p>"),
      list("logoipsum-issue-technology-list", "AI rules at work", [
        "Use approved tools when working with company information.",
        "Have a person review anything a customer will see.",
        "Tell teammates when an AI tool helped produce the work.",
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
      title("logoipsum-issue-reader-title", "A ten-minute habit for better ideas"),
      image("logoipsum-issue-reader-image", "Ideas photo", logoipsumAssets.newsletterIdeas,
        "A light bulb in front of a wall of colourful sticky notes"),
      copy("logoipsum-issue-reader-intro", "Reader tip introduction",
        "<p>This week’s tip comes from reader Sam Ortiz, a product lead in Leeds:</p>"),
      {
        type: "BodyContainer",
        props: {
          id: "logoipsum-issue-reader-quote", name: "Reader quote",
          style: { ...copyStyle, background: canvas, borderColor: "#DFD0CC", borderWidth: 1, padding: 12, radius: 5 },
          content: [copy("logoipsum-issue-reader-quote-text", "Quote text",
            "“Every morning I write ten ideas on sticky notes before I open my inbox. Most are bad. About one a week is great, and that one is worth the other sixty-nine.”")],
        },
      },
      copy("logoipsum-issue-reader-outro", "Reader reply prompt",
        "<p>Have a habit that works for you? <strong>Reply to this email</strong> and it could be featured next week.</p>"),
    ]),
    panel("logoipsum-issue-tools", "Trending tools", [
      title("logoipsum-issue-tools-title", "Trending tools"),
      list("logoipsum-issue-tools-list", "Trending tools list", [
        "<strong>Focusly</strong> – blocks distracting sites while you do deep work",
        "<strong>Notetaker</strong> – turns meeting recordings into short summaries",
        "<strong>Budgetly</strong> – tracks team spending in one shared sheet",
        "<strong>Slides Lite</strong> – builds a clean deck from a written outline",
      ]),
    ]),
    panel("logoipsum-issue-digest", "Everything else today", [
      title("logoipsum-issue-digest-title", "Everything else today"),
      copy("logoipsum-issue-digest-text", "Today’s short reads",
        "<p><strong>Remote work:</strong> A survey of 5,000 workers found 58% would take a small pay cut to keep working from home.</p><p><strong>Four-day week:</strong> The UK’s largest trial finished its second year, and nine in ten companies kept the shorter week.</p><p><strong>Email:</strong> The average office worker now gets 117 emails a day, about one every four minutes.</p><p><strong>Hiring:</strong> Job posts asking for AI skills tripled this year, mostly in marketing and finance.</p>"),
    ]),
    panel("logoipsum-issue-highlights", "Highlights from the week", [
      title("logoipsum-issue-highlights-title", "Highlights from the week"),
      list("logoipsum-issue-highlights-list", "Weekly highlights", [
        "Read our last issue: <strong>Why the best managers say less</strong>",
        "This week’s guide: <strong>How to run a 15-minute weekly review</strong>",
        "From the archive: <strong>The meeting that should have been an email</strong>",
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
        subject: "Small teams are beating big ones",
        preheader: "Small teams, the new rules for AI at work, and a ten-minute habit for better ideas.",
        canvasColor: canvas,
        readOnlinePosition: "top",
        articleHeader: {
          headerText: false, title: false, subtitle: false, authors: false,
          date: false, readingTime: false, cover: true, readOnline: true,
        },
        articleHeaderImage: {
          src: logoipsumAssets.newsletterBanner,
          alt: "Logoipsum. Powered by Mailbudget.",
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
          name: "Logoipsum footer",
          text: "You’re receiving this because you subscribed to this newsletter.\n© Logoipsum. All rights reserved.",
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
            radius: 8, footerInset: panelInset, footerLogoHidden: true,
          }),
        },
      },
    ],
  },
};
