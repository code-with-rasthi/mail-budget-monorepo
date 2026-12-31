import type { Data } from "@puckeditor/core";
import type { ArticleDocument } from "./model";
import type { NewsletterData } from "../puck/newsletter/model";
import { emailArticleHeader } from "../puck/newsletter/article-header.ts";
import { emailFooterContent } from "../puck/newsletter/footer.ts";
import { MASTHEAD_PHOTOS, visibleEmailBlocks } from "../puck/newsletter/masthead.ts";
import { SOCIAL_PLATFORMS } from "../puck/newsletter/social-links.ts";
import { decodeEntities } from "./render.ts";
import {
  SAMPLE_IMAGES, SAMPLE_LABELS, SAMPLE_LINKS, SAMPLE_NAMES, SAMPLE_PHRASES, SAMPLE_PROFILES, SAMPLE_TITLES,
  SAMPLE_WEBSITE_IMAGES, SAMPLE_WEBSITE_PHRASES,
} from "./sample-phrases.ts";

/**
 * Where the editor should go for an item: a field ("title", "subject", "preheader", "excerpt",
 * "cover", "banner"), or a block ("content:<id>" in the body, "layout:<id>" in the email layout).
 * In the website editor it is "<view>#<block id>", such as "part:footer#copyright".
 */
export type SampleTarget = string;
export type SampleItem = {
  /** The part of a post ("Post body"), or the page or shared part of a website ("Footer"). */
  area: string;
  /** What is left, such as "Text" or "Link to example.com". */
  label: string;
  /** The leftover words, so the writer recognises them. */
  text: string;
  target: SampleTarget;
};

type Node = { type: string; props: Record<string, unknown> };
export type BlockContent = {
  id: string;
  name: string;
  type: string;
  phrases: string[];
  images: { src: string; alt: string }[];
  links: string[];
  /** Social links by network, or by the name a website shows for them. */
  profiles: Record<string, unknown>;
};

/** One comparable form for sample text and post text, whatever the editor did to the markup. */
export const normalizePhrase = (text: string) =>
  text.normalize("NFC").replace(/[\s\u00a0]+/g, " ").trim().replace(/^✱ /, "");

/** The paragraphs, list items and lines of a rich-text value, without formatting. */
function phrases(value: unknown, html = true) {
  if (typeof value !== "string") return [];
  const lines = html
    ? value.split(/<\/?(?:p|li|ul|ol|br|div|blockquote|h[1-6])\b[^>]*>|\n/i)
        .map((line) => decodeEntities(line.replace(/<[^>]*>/g, "")))
    : value.split(/\r\n|\r|\n/);
  return lines.map(normalizePhrase).filter(Boolean);
}

const linksIn = (value: unknown) =>
  typeof value === "string"
    ? [...value.matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)]
        .map((match) => decodeEntities(match[1] ?? match[2]))
    : [];

const string = (value: unknown) => (typeof value === "string" ? value : "");

const list = (value: unknown) => (Array.isArray(value) ? value as Record<string, unknown>[] : []);

/** The paragraphs of a website text. Single line breaks only shape a heading, so they stay inside one. */
const paragraphs = (text: unknown, inline?: unknown) =>
  typeof inline === "string"
    ? phrases(inline.replace(/(?:<br\b[^>]*>\s*){2,}/gi, "</p><p>").replace(/<br\b[^>]*>/gi, " "))
    : string(text).split(/\n\s*\n/).map(normalizePhrase).filter(Boolean);

const headerPhotos = new Set<string>(MASTHEAD_PHOTOS.map(({ src }) => src));

function blockContent({ type, props }: Node): BlockContent {
  const style = (props.style ?? {}) as Record<string, unknown>;
  const inline = (props.inlineContent as { html?: unknown } | undefined)?.html;
  const content: BlockContent = {
    id: String(props.id), name: string(props.name), type,
    phrases: [], images: [], links: [], profiles: {},
  };
  switch (type) {
    case "BodyText":
    case "BodyHeading":
    case "BodyList":
      content.phrases = phrases(props.html);
      content.links = linksIn(props.html);
      break;
    case "BodyImage":
      content.images = [{ src: string(props.src), alt: string(props.alt) }];
      break;
    case "BodyVideo":
      content.phrases = phrases(props.title, false);
      content.links = [string(props.url)];
      break;
    case "BodyButton":
      content.phrases = phrases(props.label, false);
      content.links = [string(props.href)];
      break;
    case "BodyDivider":
    case "EmailDivider":
      content.phrases = phrases(props.label, false);
      break;
    case "EmailHeader":
      content.phrases = phrases(props.text, false);
      break;
    case "EmailText":
    case "EmailHeading":
      content.phrases = typeof inline === "string" ? phrases(inline) : phrases(props.text, false);
      content.links = linksIn(inline);
      break;
    case "EmailImage":
      // The header's photo gallery is meant to be used as it is.
      if (!props.masthead || !headerPhotos.has(string(props.src)))
        content.images = [{ src: string(props.src), alt: string(style.alt) }];
      break;
    case "EmailButton":
      content.phrases = phrases(style.label, false);
      content.links = [string(style.url)];
      break;
    case "EmailFooter":
      // The untouched "Your publication · Your address" line is replaced when an email is sent.
      content.phrases = phrases(emailFooterContent({ name: "" }, string(props.text)).copy, false);
      break;
    case "EmailSocialLinks":
      content.profiles = (props.profiles ?? {}) as Record<string, unknown>;
      break;

    // Website blocks
    case "Section":
    case "Container":
    case "Columns":
    case "Slide":
      if (style.backgroundType === "image") content.images = [{ src: string(style.backgroundImage), alt: "" }];
      break;
    case "Heading":
    case "Text":
      content.phrases = paragraphs(props.text, inline);
      content.links = linksIn(inline);
      break;
    case "RichText":
    case "CustomHtml":
      content.phrases = phrases(props.html);
      content.links = linksIn(props.html);
      break;
    case "Divider":
      content.phrases = phrases(props.label, false);
      break;
    case "Button":
      content.phrases = phrases(style.label, false);
      content.links = [string(style.url)];
      break;
    case "Image":
    case "Logo":
      content.images = [{ src: string(props.src), alt: string(style.alt) }];
      content.links = [string(props.href)];
      content.profiles = { [string(style.alt) || content.name]: props.href };
      break;
    case "Menu":
    case "SocialLinks":
      content.links = list(props.items).map(({ href }) => string(href));
      content.profiles = Object.fromEntries(list(props.items).map(({ label, href }) => [string(label), href]));
      break;
    case "ProcessSteps":
      content.phrases = list(props.steps).flatMap((step) => [step.title, step.description].flatMap((text) => paragraphs(text)));
      break;
    case "TeamCarousel":
    case "Testimonials":
      content.phrases = list(props.items).flatMap((item) => [item.name, item.role, item.quote].flatMap((text) => paragraphs(text)));
      content.images = list(props.items).flatMap((item) => [item.image, item.logo].map((src) => ({ src: string(src), alt: "" })));
      break;
    case "Carousel":
      // Its videos stay saved, unseen, while it shows posts or slides.
      if (props.source !== "videos") break;
      content.phrases = list(props.videos).flatMap(({ title }) => paragraphs(title));
      content.images = list(props.videos).map(({ thumbnail }) => ({ src: string(thumbnail), alt: "" }));
      content.links = list(props.videos).map(({ url }) => string(url));
  }
  return content;
}

/** Every block of a body or email layout in reading order, including blocks inside other blocks. */
export function documentBlocks(nodes: unknown): BlockContent[] {
  if (!Array.isArray(nodes)) return [];
  return (nodes as Node[]).flatMap((node) => {
    if (!node?.props) return [];
    const { left, right, third, fourth, content, social } = node.props;
    return [blockContent(node), ...[left, right, third, fourth, content, social].flatMap(documentBlocks)];
  });
}

const texts = new Set(SAMPLE_PHRASES);
const images = new Set(SAMPLE_IMAGES);
const titles = new Set(SAMPLE_TITLES);
const labels = new Set(SAMPLE_LABELS.map(([name, text]) => name + "\n" + text));

const websiteTexts = new Set([...SAMPLE_PHRASES, ...SAMPLE_WEBSITE_PHRASES]);
const websiteImages = new Set([...SAMPLE_IMAGES, ...SAMPLE_WEBSITE_IMAGES]);
/** A template's name, or a "[describe this]" gap, still gives a half-edited website text away. */
const websiteMarks = [
  ...SAMPLE_NAMES, ...SAMPLE_WEBSITE_PHRASES.flatMap((phrase) => phrase.match(/\[[^\]]+\]/g) ?? []),
];

type Samples = { text: (phrase: string) => boolean; image: (src: string) => boolean; contacts?: boolean };
const postSamples: Samples = { text: (phrase) => texts.has(phrase), image: (src) => images.has(src) };
const websiteSamples: Samples = {
  text: (phrase) => websiteTexts.has(phrase) || websiteMarks.some((mark) => phrase.includes(mark)),
  image: (src) => websiteImages.has(src),
  contacts: true,
};

function isExampleLink(value: string) {
  try {
    const { hostname } = new URL(value.trim());
    return hostname === "example.com" || hostname.endsWith(".example.com");
  } catch {
    return false;
  }
}

const exampleEmail = /[\w.+-]+@(?:[\w-]+\.)*example\.com\b/i;

function blockItems(block: BlockContent, area: string, target: SampleTarget, samples = postSamples): SampleItem[] {
  const item = (label: string, text: string): SampleItem => ({ area, label, text, target });
  // Short labels ("Your name", "FINE") could be anyone's words, so the template's own block must hold them.
  const isSample = (phrase: string) => samples.text(phrase) || labels.has(block.name + "\n" + phrase);
  const left = block.phrases.filter(isSample);
  const email = samples.contacts
    ? [...block.phrases, ...block.links].map((text) => exampleEmail.exec(text)?.[0]).find(Boolean) : undefined;
  const image = block.images.find(({ src }) => samples.image(src.trim()));
  const described = block.images.find(({ src, alt }) => src.trim() && isSample(normalizePhrase(alt)));
  const profiles = Object.keys(block.profiles).filter((name) =>
    SAMPLE_PROFILES.includes(string(block.profiles[name]).trim()));
  const words = block.phrases.join(" ") || block.name;
  return [
    ...(left.length ? [item("Text", left.join(" · "))] : []),
    ...(email ? [item("Sample email address", email)] : []),
    ...(block.links.some(isExampleLink) ? [item("Link to example.com", words)] : []),
    ...(samples.contacts && block.links.some((link) => SAMPLE_LINKS.includes(link.trim()))
      ? [item("Sample link", words)] : []),
    ...(image ? [item("Sample image", image.alt || block.name)]
      : described ? [item("Image description", described.alt)] : []),
    ...(profiles.length
      ? [item("Social links without your profile",
          profiles.map((name) => SOCIAL_PLATFORMS.find(({ id }) => id === name)?.label ?? name).join(", "))] : []),
  ];
}

function layoutItems(layout: NewsletterData): SampleItem[] {
  const { visibility, image, targetId } = emailArticleHeader(layout);
  const items: SampleItem[] = [];
  if (visibility.cover && image?.src.trim()) {
    const sample = images.has(image.src.trim());
    if (sample || texts.has(normalizePhrase(image.alt)))
      items.push({
        area: "Email header", label: sample ? "Banner image from the template" : "Banner image description",
        text: image.alt, target: "banner",
      });
  }
  const blocks = visibleEmailBlocks(layout);
  const body = blocks.findIndex((block) => block.type === "EmailArticleBody");
  blocks.forEach((node, index) => {
    // The writer turned this block's own text off, so readers never see it.
    if (node.type === "EmailHeader" && node.props.id === targetId && !visibility.headerText) return;
    const area = node.type === "EmailFooter" || (body >= 0 && index > body) ? "Email footer" : "Email header";
    items.push(...documentBlocks([node]).flatMap((block) => blockItems(block, area, "layout:" + block.id)));
  });
  return items;
}

/**
 * What a post still holds of a template's sample content, compared with the exact samples in
 * sample-phrases.ts, so a writer's own words are never reported. The email layout counts only
 * when the post is about to be emailed; the title and body appear on the website too.
 */
export function findSampleContent(
  article: ArticleDocument,
  channels: { web: boolean; email: boolean },
): SampleItem[] {
  if (!channels.web && !channels.email) return [];
  const items: SampleItem[] = [];
  const field = (label: string, value: string, target: SampleTarget) => {
    const text = normalizePhrase(value);
    if (titles.has(text) || texts.has(text)) items.push({ area: "Post details", label, text, target });
  };
  field("Title", article.title, "title");
  field("Excerpt", article.excerpt, "excerpt");
  if (channels.web && images.has(article.image.trim()))
    items.push({ area: "Post details", label: "Sample cover image", text: "", target: "cover" });
  if (channels.email) {
    // Without their own text these repeat the title and excerpt, which are already checked.
    if (article.emailSubject !== article.title) field("Email subject", article.emailSubject, "subject");
    if (article.emailPreheader !== article.excerpt) field("Preview text", article.emailPreheader, "preheader");
  }
  const layout = channels.email && article.emailTemplate ? layoutItems(article.emailTemplate) : [];
  return [
    ...items,
    ...layout.filter((item) => item.area === "Email header"),
    ...documentBlocks(article.body.content).flatMap((block) => blockItems(block, "Post body", "content:" + block.id)),
    ...layout.filter((item) => item.area === "Email footer"),
  ];
}

const warning = (article: ArticleDocument, channels: { web: boolean; email: boolean }) => {
  const items = findSampleContent(article, channels);
  return items.length ? { emails: channels.email, items } : null;
};

/** The warning to show before publishing on the website, or null when nothing is left to change. */
export const publishWarning = (article: ArticleDocument) =>
  warning(article, { web: article.publishOnWeb !== false, email: false });

/** The warning to show before emailing a post, which also puts it on its website. */
export const sendWarning = (article: ArticleDocument) =>
  warning(article, { web: article.publishOnWeb !== false, email: true });

export type PublishWarning = NonNullable<ReturnType<typeof warning>>;

/** The blocks visitors can see. One that is hidden on computers, tablets and phones never reaches them. */
function visibleBlocks(nodes: unknown, hiddenOutside: string[] = []): Node[] {
  return list(nodes).flatMap((value) => {
    const node = value as Node;
    if (!node.props) return [];
    const style = (node.props.style ?? {}) as Record<string, unknown>;
    const hidden = ["hideDesktop", "hideTablet", "hideMobile"]
      .filter((device) => style[device] || hiddenOutside.includes(device));
    if (hidden.length === 3) return [];
    // A carousel keeps its own slides, unseen, while it shows posts or videos.
    const inside = node.type === "Carousel" && node.props.source !== "custom" ? [] : node.props.content;
    return [node, ...visibleBlocks(inside, hidden)];
  });
}

/** The documents a website is published from, as the website editor holds them. */
export type WebsiteDocuments = {
  pages: { id: string; name: string; data: Data }[];
  parts: { header: Data; footer: Data };
  articleTemplate?: Data;
};

/**
 * What a website still holds of its template's sample content, by page, with the shared parts
 * named as in the editor's side panel. The header and footer come first as they are on every
 * page, and are left out when no page shows them.
 */
export function findWebsiteSampleContent({ pages, parts, articleTemplate }: WebsiteDocuments): SampleItem[] {
  const shown = new Set<unknown>();
  const items = (data: Data, area: string, view: string) => visibleBlocks(data.content).flatMap((node) => {
    if (node.type === "SitePart") {
      const { showHeader, showFooter } = (data.root.props ?? {}) as Record<string, unknown>;
      if ((node.props.part === "header" ? showHeader : showFooter) !== false) shown.add(node.props.part);
      return [];
    }
    return blockItems(blockContent(node), area, view + "#" + node.props.id, websiteSamples);
  });
  const onPages = [
    ...pages.flatMap((page) => items(page.data, page.name, "page:" + page.id)),
    ...(articleTemplate ? items(articleTemplate, "Article Page", "article-template") : []),
  ];
  return [
    ...(shown.has("header") ? items(parts.header, "Header", "part:header") : []),
    ...(shown.has("footer") ? items(parts.footer, "Footer", "part:footer") : []),
    ...onPages,
  ];
}
