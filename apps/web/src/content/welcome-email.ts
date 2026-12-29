import type { BlockStyle } from "../components/editor/mock-data";
import { emailStyle, renderNewsletter } from "../puck/newsletter/render.ts";
import type { EmailFooterPublication } from "../puck/newsletter/footer";
import type { NewsletterData } from "../puck/newsletter/model";
import { linkBlankButtons } from "./email-template.ts";
import { defaultBodyStyle, type BodyData, type NewsletterDesign } from "./model.ts";
import { escapeContent } from "./render.ts";

export const welcomeStarters = [
  { id: "logoipsum", name: "Logoipsum", description: "A warm greeting and two illustrated inbox tips." },
  { id: "editorial", name: "Editorial letter", description: "A serif masthead, a personal letter, and two illustrated inbox tips." },
] as const;

export type WelcomeStarter = (typeof welcomeStarters)[number]["id"];
export type WelcomeDesign = NewsletterDesign & { starter: WelcomeStarter | "blank" };
export type WelcomeSettings = {
  enabled: boolean;
  subject: string;
  body: string;
  design: WelcomeDesign | null;
  revision: number;
};
/** The saved welcome email itself, without the switch. */
export type SavedWelcomeEmail = Pick<WelcomeSettings, "subject" | "body" | "design">;

export function welcomeStarter(value: unknown) {
  return welcomeStarters.find(({ id }) => id === value);
}

export function welcomePersonalization(firstName?: string) {
  const name = firstName?.trim() || "there";
  return (text: string) => text.replace(/\{\{first_name\}\}/g, () => name);
}

function copy(id: string, name: string, text: string, style: Partial<BlockStyle> = {}): NewsletterData["content"][number] {
  return { type: "EmailText", props: { id, name, text, style: emailStyle(style) } };
}

const burgundy = "#3B1716";
const logoipsumSideInset = 8;
const ink = "#162638";
const cream = "#F5EFE8";
const welcomeContactsGif = "/templates/logoipsum/newsletter/logoipsum-welcome-contacts.gif";
const welcomeSocialProfiles = {
  instagram: "https://www.instagram.com/",
  linkedin: "https://www.linkedin.com/",
  facebook: "https://www.facebook.com/",
};
const logoipsumBanner = {
  src: "/templates/logoipsum/newsletter/logoipsum-welcome-banner.png",
  alt: "Welcome! Good Reads Start Here.",
};

function welcomeLayout(starter: WelcomeDesign["starter"], subject: string, publicationName: string): NewsletterData {
  return {
    root: {
      props: {
        subject,
        preheader: "",
        articleHeaderImage: starter === "logoipsum" ? { ...logoipsumBanner } : { src: "", alt: "" },
        articleHeaderStyles: { cover: { width: 600, radius: 10, align: "center" } },
      },
    },
    content: [
      {
        type: "EmailHeader",
        props: {
          id: "welcome-brand",
          name: "Email header",
          text: "",
          style: emailStyle({ padding: 0, align: "center",
            ...(starter === "logoipsum" ? {
              paddingTop: 8, paddingLeft: logoipsumSideInset, paddingRight: logoipsumSideInset,
            } : {}),
          }),
        },
      },
      {
        type: "EmailArticleBody",
        props: { id: "welcome-body", name: "Email body", showTitle: false, showMeta: false, style: emailStyle({ padding: 0 }) },
      },
      {
        type: "EmailFooter",
        props: {
          id: "welcome-footer",
          name: "Email footer",
          text: starter === "blank" ? "" : `You’re receiving this email because you subscribed to ${publicationName}.`,
          unsubscribeLabel: "Unsubscribe",
          unsubscribeUrl: "{{unsubscribe_url}}",
          ...(starter !== "blank" ? {
            social: [{
              type: "EmailSocialLinks" as const,
              props: {
                id: `welcome-${starter}-social`,
                name: "Social Links",
                profiles: { ...welcomeSocialProfiles },
                display: starter === "logoipsum" ? "Icons only" as const : "Text only" as const,
                iconTone: starter === "logoipsum" ? "Light" as const : "Dark" as const,
                iconSize: 14,
                style: starter === "logoipsum" ? emailStyle({
                  padding: 0, gap: 6, align: "right", color: "#FFFFFF",
                  borderWidth: 1, borderColor: "#CDBAB8", radius: 30,
                }) : emailStyle({
                  padding: 0, gap: 12, align: "center", fontSize: 11, letterSpacing: 1, color: "#54453F",
                }),
              },
            }],
          } : {}),
          style: emailStyle({
            ...(starter === "logoipsum" ? {
              background: burgundy, color: "#FFFFFF", radius: 12, footerInset: logoipsumSideInset,
            }
              : { background: cream, color: "#463A32", align: "center" }),
            ...(starter === "editorial" ? { font: "Georgia", footerLogoWidth: 92 } : {}),
            fontSize: 13, padding: 24,
          }),
        },
      },
    ],
  };
}

function editorialLetter(publicationName: string): NewsletterData["content"] {
  const name = escapeContent(publicationName);
  const inset = { padding: 0, paddingLeft: 44, paddingRight: 44 };
  const serif = { ...inset, font: "Georgia", color: "#342822", lineHeight: 1.16 };
  const note = { ...inset, color: "#463A32", fontSize: 15, lineHeight: 1.6 };
  const centered = { align: "center" };
  const formatted = (id: string, name: string, html: string, style: Partial<BlockStyle>): NewsletterData["content"][number] => ({
    type: "EmailText",
    props: { id: `welcome-editorial-${id}`, name, text: "", inlineContent: { html: `<p>${html}</p>` }, style: emailStyle(style) },
  });
  const steps = [
    {
      number: "01", title: "Move this email to your main inbox",
      description: "If this email landed in Spam or Promotions, mark it as safe and move it to your main inbox.",
      src: "/templates/email/welcome/editorial-inbox-placeholder.png",
      alt: "Placeholder for an example of moving an email to the main inbox",
    },
    {
      number: "02", title: "Add us to your contact list",
      description: "Add our sender address to your contacts so the next letter is easy to find.",
      src: welcomeContactsGif,
      alt: "Gmail inbox demonstration",
    },
  ];
  return [
    formatted("masthead", "Masthead", `<em>${name}</em>`, {
      ...serif, ...centered, background: cream, fontSize: 23, paddingTop: 26, paddingBottom: 30,
    }),
    formatted("headline", "Welcome headline", "<em>Welcome</em> to<br />the unexpected", {
      ...serif, ...centered, background: cream, fontSize: 46, lineHeight: 1.04,
      paddingLeft: 16, paddingRight: 16, paddingBottom: 66,
    }),
    formatted("greeting", "Greeting", "<em>Dear {{first_name}},</em>", {
      ...serif, ...centered, fontSize: 30, paddingTop: 52, paddingBottom: 22,
    }),
    copy("welcome-editorial-letter", "Letter from the editor",
      `${publicationName} is for people who like to look twice. We share bold ideas, quiet stories, and fresh views on how we live.\n\nA new letter comes every Sunday morning. Read it slowly, with something warm in hand.`,
      { ...note, ...centered, paddingBottom: 26 }),
    formatted("signature", "Signature", "<em>Yours,</em><br />The editor", {
      ...serif, ...centered, fontSize: 21, lineHeight: 1.35, paddingBottom: 48,
    }),
    {
      type: "EmailDivider",
      props: { id: "welcome-editorial-divider", name: "Divider",
        style: emailStyle({ ...inset, borderWidth: 1, borderColor: "#DDD2C8" }) },
    },
    copy("welcome-editorial-kicker", "Inbox guide label", "INBOX GUIDE", {
      ...note, ...centered, fontSize: 10, letterSpacing: 2.4, paddingTop: 42, paddingBottom: 12,
    }),
    formatted("steps-title", "Inbox guide heading", "Make sure you don’t <em>miss us</em>", {
      ...serif, ...centered, fontSize: 33, paddingBottom: 13,
    }),
    copy("welcome-editorial-steps-intro", "Inbox guide introduction",
      "Letters sometimes land in the wrong folder. Take a minute to help your next Sunday letter reach you.",
      { ...note, ...centered, paddingBottom: 28 }),
    ...steps.flatMap(({ number, title, description, src, alt }): NewsletterData["content"] => [
      {
        type: "EmailColumns",
        props: {
          id: `welcome-editorial-step-${number}`, name: `Step ${number}`,
          leftWidth: 19, stackOnMobile: false,
          style: emailStyle({ ...inset, paddingBottom: 16, gap: 8 }),
          left: [formatted(`number-${number}`, `Number ${number}`, `<em>${number}</em>`, {
            ...serif, paddingLeft: 0, paddingRight: 0, color: "#744D3E", fontSize: 28,
          })],
          right: [
            copy(`welcome-editorial-step-heading-${number}`, "Step title", title, {
              ...serif, paddingLeft: 0, paddingRight: 0, fontSize: 21, paddingBottom: 6,
            }),
            copy(`welcome-editorial-step-copy-${number}`, "Step instructions", description, {
              ...note, paddingLeft: 0, paddingRight: 0, fontSize: 14, lineHeight: 1.45,
            }),
          ],
        },
      },
      {
        type: "EmailImage",
        props: {
          id: `welcome-editorial-media-${number}`, name: `Step ${number} image`, src,
          style: emailStyle({ ...inset, paddingBottom: 32, alt }),
        },
      },
    ]),
    formatted("tip", "Spam folder tip",
      "<strong>Found us in Spam?</strong> Mark the email as Not spam so future issues reach your inbox.",
      { ...note, padding: 14, paddingLeft: 14, paddingRight: 14, fontSize: 13,
        background: "#FCFAF7", borderWidth: 1, borderColor: "#DDD2C8" }),
    {
      type: "EmailDivider",
      props: { id: "welcome-editorial-spacer", name: "Footer spacing",
        style: emailStyle({ padding: 20, borderColor: "#FFFFFF" }) },
    },
  ];
}

export function createWelcomeDesign(starter: WelcomeStarter, publicationName: string): WelcomeDesign {
  const option = welcomeStarter(starter)!;
  const email = welcomeLayout(starter, `Welcome to ${publicationName}`, publicationName);
  const body: BodyData = { root: { props: {} }, content: [] };
  if (starter === "logoipsum") {
    email.root.props!.preheader = "Good reads start here. Here’s how to keep them in your inbox.";
    const inset = { padding: 0, paddingLeft: 28, paddingRight: 28 };
    const bodyCopy = { ...inset, color: ink, fontSize: 18, lineHeight: 1.45 };
    const media = "/templates/logoipsum/newsletter";
    const divider = (suffix: string): NewsletterData["content"][number] => ({
      type: "EmailDivider",
      props: {
        id: `welcome-logoipsum-${suffix}`, name: "Divider",
        style: emailStyle({ ...inset, borderWidth: 1, borderColor: "#75818A" }),
      },
    });
    const steps = [
      {
        number: "01", title: "Move this email to your main inbox",
        description: "If this email landed in Spam or Promotions, mark it as safe and move it to your main inbox.",
        src: `${media}/logoipsum-welcome-inbox-placeholder.png`,
        alt: "Placeholder for an example of moving an email to the main inbox",
      },
      {
        number: "02", title: "Add us to your contact list",
        description: "Add our sender address to your contacts so you can find our newsletters easily.",
        src: welcomeContactsGif,
        alt: "Gmail inbox demonstration",
      },
    ];
    email.content.splice(1, 0,
      copy("welcome-logoipsum-greeting", "Greeting", "Hi {{first_name}},", {
        ...bodyCopy, fontSize: 27, weight: "Medium", lineHeight: 1.2, paddingTop: 56, paddingBottom: 12,
      }),
      copy("welcome-logoipsum-intro", "Introduction",
        "Thanks for joining us. Once a week, we send you a short set of stories on business, technology, culture and design. They are easy to read and worth your time.",
        { ...bodyCopy, paddingBottom: 38 }),
      copy("welcome-logoipsum-eyebrow", "Three quick steps", "✱  Three quick steps", {
        ...bodyCopy, color: "#742D2C", fontSize: 14, paddingBottom: 8,
      }),
      copy("welcome-logoipsum-title", "Section title", "Make sure you don’t miss us", {
        ...bodyCopy, fontSize: 38, lineHeight: 1.15, paddingBottom: 20,
      }),
      divider("steps-divider"),
      ...steps.flatMap(({ number, title, description, src, alt }): NewsletterData["content"] => [
        {
          type: "EmailColumns",
          props: {
            id: `welcome-logoipsum-step-${number}`, name: `Step ${number}`,
            leftWidth: 25, stackOnMobile: false,
            style: emailStyle({ ...inset, paddingTop: 22, paddingBottom: 12, gap: 8, verticalAlign: "middle" }),
            left: [copy(`welcome-logoipsum-number-${number}`, `Number ${number}`, number, {
              padding: 0, color: ink, fontSize: 54, weight: "Medium", lineHeight: 1,
            })],
            right: [
              copy(`welcome-logoipsum-step-heading-${number}`, "Step title", title, {
                padding: 0, paddingBottom: 4, color: ink, fontSize: 20, weight: "Medium", lineHeight: 1.2,
              }),
              copy(`welcome-logoipsum-step-copy-${number}`, "Step instructions", description, {
                padding: 0, color: ink, fontSize: 18, lineHeight: 1.35,
              }),
            ],
          },
        },
        {
          type: "EmailImage",
          props: {
            id: `welcome-logoipsum-media-${number}`, name: `Step ${number} image`, src,
            style: emailStyle({ ...inset, widthMode: "Fill", paddingBottom: 12, alt }),
          },
        },
      ]),
      divider("closing-divider"),
      copy("welcome-logoipsum-closing", "Closing note",
        `Welcome to ${publicationName}.\n\nSee you in your next newsletter,`,
        { ...bodyCopy, paddingTop: 22, paddingBottom: 10 }),
      copy("welcome-logoipsum-signature", "Signature", `The ${publicationName} team`, {
        ...bodyCopy, weight: "Medium", paddingBottom: 48,
      }),
    );
  } else {
    email.root.props!.preheader = "A personal note from the editor, and two ways to keep us in your inbox.";
    email.content.splice(1, 0, ...editorialLetter(publicationName));
  }
  return { name: option.name, starter, body, email };
}

export function openWelcomeDesign(settings: SavedWelcomeEmail, publicationName: string, starter?: string): WelcomeDesign | null {
  const option = welcomeStarter(starter);
  if (option) return createWelcomeDesign(option.id, publicationName);
  if (settings.design) {
    const draft = structuredClone(settings.design);
    if (draft.starter === "logoipsum") {
      const footer = draft.email.content.find((block) =>
        block.type === "EmailFooter" && block.props.id === "welcome-footer");
      if (footer && footer.props.style.footerInset === undefined)
        footer.props.style.footerInset = logoipsumSideInset;
    }
    draft.email.root.props = {
      ...draft.email.root.props,
      subject: settings.subject,
      preheader: draft.email.root.props?.preheader ?? "",
    };
    return draft;
  }

  if (!settings.subject.trim() && !settings.body.trim()) return null;
  const body: BodyData = { root: { props: {} }, content: [] };
  if (settings.body.trim()) {
    body.content = [{
      type: "BodyText",
      props: {
        id: "welcome-existing-message", name: "Existing message", style: { ...defaultBodyStyle, padding: 24 },
        html: settings.body.split(/\r?\n\s*\r?\n/).map((part) =>
          `<p>${escapeContent(part).replace(/\r\n|\r|\n/g, "<br />")}</p>`).join(""),
      },
    }];
  }
  return {
    name: "Existing message",
    starter: "blank",
    body,
    email: welcomeLayout("blank", settings.subject, publicationName),
  };
}

/**
 * The email new subscribers get. {{first_name}} and {{unsubscribe_url}} stay in place for
 * the API to fill in. Throws when the saved design can't be sent as it is.
 */
export function renderWelcomeEmail(
  saved: SavedWelcomeEmail,
  publication: EmailFooterPublication,
  baseUrl: string,
  siteUrl?: string,
) {
  const design = openWelcomeDesign(saved, publication.name);
  if (!design) throw new Error("The welcome email has no subject or message.");
  const { html, issues } = renderNewsletter(design.email, {
    body: linkBlankButtons(design.body), // a button without a link would lead nowhere
    baseUrl,
    linkUrl: siteUrl,
    publication,
    unsubscribeUrl: "{{unsubscribe_url}}",
  });
  if (issues.length) throw new Error(issues.map(({ message }) => message).join(" "));
  return { html, subject: saved.subject, preheader: String(design.email.root.props?.preheader ?? "") };
}
