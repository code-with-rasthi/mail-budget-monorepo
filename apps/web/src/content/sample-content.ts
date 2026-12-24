import type { ArticleDocument } from "./model";
import type { NewsletterData } from "../puck/newsletter/model";
import { emailArticleHeader } from "../puck/newsletter/article-header.ts";
import { emailFooterContent } from "../puck/newsletter/footer.ts";
import { MASTHEAD_PHOTOS, visibleEmailBlocks } from "../puck/newsletter/masthead.ts";
import { SOCIAL_PLATFORMS } from "../puck/newsletter/social-links.ts";
import { decodeEntities } from "./render.ts";
import { SAMPLE_IMAGES, SAMPLE_LABELS, SAMPLE_PHRASES, SAMPLE_PROFILES, SAMPLE_TITLES } from "./sample-phrases.ts";

/**
 * Where the editor should go for an item: a field ("title", "subject", "preheader", "excerpt",
 * "cover", "banner"), or a block ("content:<id>" in the body, "layout:<id>" in the email layout).
 */
export type SampleTarget = string;
export type SampleItem = {
  area: "Post details" | "Email header" | "Post body" | "Email footer";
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

/** Short labels ("Your name", "FINE") could be anyone's words, so the template's own block must hold them. */
const isSamplePhrase = (phrase: string, blockName: string) =>
  texts.has(phrase) || labels.has(blockName + "\n" + phrase);

function isExampleLink(value: string) {
  try {
    const { hostname } = new URL(value.trim());
    return hostname === "example.com" || hostname.endsWith(".example.com");
  } catch {
    return false;
  }
}

function blockItems(block: BlockContent, area: SampleItem["area"], scope: "content" | "layout"): SampleItem[] {
  const item = (label: string, text: string): SampleItem =>
    ({ area, label, text, target: scope + ":" + block.id });
  const left = block.phrases.filter((phrase) => isSamplePhrase(phrase, block.name));
  const profiles = SOCIAL_PLATFORMS.filter(({ id }) =>
    SAMPLE_PROFILES.includes(string(block.profiles[id]).trim()));
  return [
    ...(left.length ? [item("Text", left.join(" · "))] : []),
    ...(block.links.some(isExampleLink)
      ? [item("Link to example.com", block.phrases.join(" ") || block.name)] : []),
    ...block.images.flatMap(({ src, alt }) =>
      images.has(src.trim()) ? [item("Sample image", alt || block.name)]
        : src.trim() && isSamplePhrase(normalizePhrase(alt), block.name)
          ? [item("Image description", alt)] : []),
    ...(profiles.length
      ? [item("Social links without your profile", profiles.map(({ label }) => label).join(", "))] : []),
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
    items.push(...documentBlocks([node]).flatMap((block) => blockItems(block, area, "layout")));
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
    ...documentBlocks(article.body.content).flatMap((block) => blockItems(block, "Post body", "content")),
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
