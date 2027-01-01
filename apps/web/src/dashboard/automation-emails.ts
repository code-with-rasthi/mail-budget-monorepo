import { defaultBodyStyle, type BodyData, type NewsletterDesign } from "../content/model.ts";
import { emailStyle } from "../puck/newsletter/render.ts";

/** The words and photo of one ready-made email. */
export type ReadyEmail = {
  subject: string;
  preheader: string;
  title: string;
  text: string;
  button?: string;
  image?: string;
};

const photo = (name: string) => `/demo-content/articles/${name}.webp`;

/** `{name}` becomes the publication's name. */
const emails = {
  welcome: {
    subject: "Welcome to {name}", preheader: "A few calm minutes, every week", title: "Hello, and welcome",
    text: "Thank you for joining {name}. Once a week you get one good story and a few things worth your time.",
    button: "Read our best story", image: photo("ocean-view-room"),
  },
  stories: {
    subject: "Our 3 most loved stories", preheader: "Readers come back to these again and again", title: "Start with these three",
    text: "New here? These are the stories our readers share the most. Pick one and take your time.",
    button: "See the stories", image: photo("open-magazine"),
  },
  question: {
    subject: "What do you like to read?", preheader: "One click helps us choose", title: "One easy question",
    text: "Tell us what you enjoy most, and we will send you more of it.",
    button: "Pick your favourites", image: photo("reading-glasses"),
  },
  thanks: {
    subject: "Thank you for supporting {name}", preheader: "Here is everything you get", title: "You make this possible",
    text: "Thank you for becoming a paid reader. Every story and the full archive are open to you now.",
    button: "Open the archive", image: photo("gallery-interior"),
  },
  missed: {
    subject: "We miss you", preheader: "Here is what you missed this month", title: "It has been a while",
    text: "You have not opened our emails lately. Here are the best stories from the last month.",
    button: "Catch up", image: photo("quarry-landscape"),
  },
  lastCall: {
    subject: "Should we stop writing?", preheader: "One click and we keep in touch", title: "Do you still want our emails?",
    text: "If you do, just press the button. If not, that is fine too. This is our last email.",
    button: "Keep me on the list", image: photo("chrome-sculpture"),
  },
  invite: {
    subject: "Get more from {name}", preheader: "You have read 5 emails. There is more.", title: "Enjoying the emails?",
    text: "Paid readers get every story and the full archive, and they keep {name} going.",
    button: "See the plans", image: photo("city-towers"),
  },
  inviteAgain: {
    subject: "Still thinking about it?", preheader: "What paid readers like the most", title: "Three things paid readers love",
    text: "The full archive, the long Sunday story, and no limits on what you can read.",
    button: "Choose a plan", image: photo("glass-tower"),
  },
  gift: {
    subject: "Here is your gift", preheader: "Your free guide is inside", title: "Your guide is ready",
    text: "Thank you for asking. Press the button to open your free guide.",
    button: "Open the guide", image: photo("cultural-portrait"),
  },
  anniversary: {
    subject: "One year together", preheader: "Thank you for reading {name}", title: "It has been a year",
    text: "You joined {name} one year ago today. Thank you for staying. Here is our favourite story of the year.",
    button: "Read it", image: photo("ocean-view-room"),
  },
  payment: {
    subject: "Your payment did not go through", preheader: "It takes a minute to fix", title: "Your card did not work",
    text: "We could not take your last payment. Please check your card so you can keep reading.",
    button: "Check my card",
  },
  goodbye: {
    subject: "Sorry to see you go", preheader: "May we ask you one thing?", title: "What could we do better?",
    text: "Your paid plan has ended. You still get our free emails. Tell us why you left, it helps us a lot.",
    button: "Tell us why",
  },
} satisfies Record<string, ReadyEmail>;
export type ReadyEmailKey = keyof typeof emails;
export const readyEmails: Record<ReadyEmailKey, ReadyEmail> = emails;

/** A full email in the shape the email builder opens. */
export function createEmailDesign(email: ReadyEmail, publicationName: string, link = "https://example.com/story"): NewsletterDesign {
  const fill = (text: string) => text.replaceAll("{name}", publicationName);
  const style = { ...defaultBodyStyle, padding: 8 };
  const content: BodyData["content"] = [
    ...(email.image
      ? [{ type: "BodyImage" as const, props: { id: "photo", name: "Photo", src: email.image, alt: "", style } }]
      : []),
    { type: "BodyHeading", props: { id: "title", name: "Title", level: "h2", html: `<p>${fill(email.title)}</p>`, style: { ...style, fontSize: 26, lineHeight: 1.25 } } },
    { type: "BodyText", props: { id: "text", name: "Text", html: `<p>${fill(email.text)}</p>`, style } },
    ...(email.button
      ? [{ type: "BodyButton" as const, props: { id: "button", name: "Button", label: email.button, href: link, style: { ...style, buttonFill: "#208149", buttonTextColor: "#FFFFFF" } } }]
      : []),
  ];
  return {
    name: fill(email.subject),
    body: { root: { props: {} }, content },
    email: {
      root: { props: { subject: fill(email.subject), preheader: fill(email.preheader) } },
      content: [
        { type: "EmailHeader", props: { id: "header", name: "Email header", text: "", style: emailStyle({ align: "center" }) } },
        { type: "EmailArticleBody", props: { id: "body", name: "Email body", showTitle: false, showMeta: false, style: emailStyle({ padding: 16 }) } },
        {
          type: "EmailFooter",
          props: {
            id: "footer", name: "Email footer", text: `You get this email because you signed up for ${publicationName}.`,
            unsubscribeLabel: "Unsubscribe", unsubscribeUrl: "{{unsubscribe_url}}",
            style: emailStyle({ align: "center", fontSize: 13, color: "#5B6472" }),
          },
        },
      ],
    },
  };
}

type Block = { type: string; props: Record<string, unknown> };
function* blocksIn(value: unknown): Generator<Block> {
  if (Array.isArray(value)) for (const item of value) yield* blocksIn(item);
  else if (value && typeof value === "object" && "type" in value && "props" in value) {
    const block = value as Block;
    yield block;
    for (const inner of Object.values(block.props)) if (Array.isArray(inner)) yield* blocksIn(inner);
  }
}
const plain = (html: unknown) =>
  String(html ?? "").replace(/<[^>]+>/g, " ").replaceAll("&nbsp;", " ").replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();

/** Every block of an email, the layout's first. */
export const emailBlocks = (design: NewsletterDesign) => [...blocksIn(design.email.content), ...blocksIn(design.body.content)];

/** What a small picture of the email shows: its first photo, title, text and button. */
export function emailPeek(design: NewsletterDesign) {
  const blocks = emailBlocks(design);
  const first = (...types: string[]) => blocks.find(({ type }) => types.includes(type))?.props;
  const words = first("BodyText", "EmailText");
  return {
    image: String(first("BodyImage", "EmailImage")?.src ?? ""),
    title: plain(first("BodyHeading")?.html),
    text: plain(words?.html ?? (words?.inlineContent as { html?: string } | undefined)?.html ?? words?.text),
    button: String(first("BodyButton")?.label ?? ""),
  };
}
