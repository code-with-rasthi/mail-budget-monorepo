import type { BlockStyle } from "../components/editor/mock-data";
import { emailStyle } from "../puck/newsletter/render.ts";
import type { NewsletterData } from "../puck/newsletter/model";
import { defaultBodyStyle, type BodyData, type NewsletterDesign } from "./model.ts";
import { escapeContent } from "./render.ts";

export const welcomeStarters = [
  { id: "logoipsum", name: "Logoipsum", description: "A wide photo, a warm greeting, and three reasons to read." },
  { id: "editorial", name: "Editorial letter", description: "A centered serif headline and a personal note." },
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

const burgundy = "#612624";
const ink = "#162638";
const cream = "#F5EFE8";
const logoipsumBanner = {
  src: "/templates/logoipsum/newsletter/logoipsum-welcome-banner.png",
  alt: "Welcome! Good Reads Start Here.",
};

function welcomeLayout(starter: WelcomeDesign["starter"], subject: string): NewsletterData {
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
          style: emailStyle({ padding: 0, align: "center" }),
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
          text: "",
          unsubscribeLabel: "Unsubscribe",
          unsubscribeUrl: "{{unsubscribe_url}}",
          style: emailStyle({
            ...(starter === "logoipsum" ? { background: burgundy, color: "#FFFFFF" }
              : { background: cream, color: "#463A32", align: "center" }),
            fontSize: 13, padding: 24,
          }),
        },
      },
    ],
  };
}

export function createWelcomeDesign(starter: WelcomeStarter, publicationName: string): WelcomeDesign {
  const option = welcomeStarter(starter)!;
  const email = welcomeLayout(starter, `Welcome to ${publicationName}`);
  const body: BodyData = { root: { props: {} }, content: [] };
  if (starter === "logoipsum") {
    email.root.props!.preheader = "Good reads start here. Here’s what you’ll get.";
    const items = [
      ["Fresh perspectives", "See familiar ideas in a new light."],
      ["Clear thinking", "Explore big topics in plain words."],
      ["Ideas you can use", "Take something useful into your week."],
    ];
    body.content = [
      {
        type: "BodyText",
        props: {
          id: "welcome-logoipsum-greeting", name: "Your greeting",
          html: "<p><strong>Hi {{first_name}},</strong></p><p>Thanks for joining us. Each week we’ll send a short selection of stories about business, technology, culture, and design.</p>",
          style: { ...defaultBodyStyle, color: ink, padding: 18 },
        },
      },
      {
        type: "BodyHeading",
        props: {
          id: "welcome-logoipsum-what", name: "What you’ll get", level: "h2",
          html: "More than just another email.",
          style: { ...defaultBodyStyle, color: ink, fontSize: 24, padding: 18 },
        },
      },
      {
        type: "BodyContainer",
        props: {
          id: "welcome-logoipsum-benefits", name: "What to expect", style: { ...defaultBodyStyle, padding: 18 },
          content: items.flatMap(([title, description], index): BodyData["content"] => [
            {
              type: "BodyDivider",
              props: {
                id: `welcome-logoipsum-rule-${index + 1}`, name: "Rule",
                style: { ...defaultBodyStyle, padding: 0 },
              },
            },
            {
              type: "BodyText",
              props: {
                id: `welcome-logoipsum-item-${index + 1}`, name: title,
                html: `<p><strong>0${index + 1} · ${title}</strong><br />${description}</p>`,
                style: { ...defaultBodyStyle, color: ink, padding: 8 },
              },
            },
          ]),
        },
      },
    ];
  } else if (starter === "editorial") {
    email.root.props!.preheader = "A personal note from the editor.";
    email.content.splice(1, 0,
      copy("welcome-editorial-headline", "Welcome headline", "Welcome to\nthe unexpected", {
        font: "Georgia", align: "center", background: cream, color: "#342822",
        fontSize: 38, lineHeight: 1.12, paddingBottom: 36,
      }),
      copy("welcome-editorial-greeting", "Your greeting", "Dear {{first_name}},", {
        font: "Georgia", align: "center", fontSize: 22, color: "#342822", paddingTop: 36, paddingBottom: 0,
      }),
      copy("welcome-editorial-letter", "Letter from the editor",
        `${publicationName} is for people who like to look twice. We share ideas, quiet stories, and fresh ways of seeing the familiar.\n\nA new letter arrives each week. Read it slowly, with something warm in hand.\n\nYours,\nThe editor`,
        { font: "Georgia", align: "center", fontSize: 17, color: "#342822", paddingBottom: 36 }),
    );
  }
  return { name: option.name, starter, body, email };
}

export function openWelcomeDesign(settings: WelcomeSettings, publicationName: string, starter?: string): WelcomeDesign | null {
  const option = welcomeStarter(starter);
  if (option) return createWelcomeDesign(option.id, publicationName);
  if (settings.design) {
    const draft = structuredClone(settings.design);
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
    email: welcomeLayout("blank", settings.subject),
  };
}
