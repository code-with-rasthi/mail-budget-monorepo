import { contentUrl } from "./render.ts";
import { validDocument } from "../components/editor/workspace-model.ts";
import { resolveEmailStyle, type EmailAppearance } from "../puck/newsletter/email-appearance.ts";
import { readEmailMasthead } from "../puck/newsletter/masthead.ts";
import type { NewsletterData } from "../puck/newsletter/model";
import { emailSection } from "../puck/newsletter/post-sections.ts";
import { widgetNames, type EmailWidgetType } from "../puck/newsletter/widgets.ts";
import { inlineTypographyAttribute } from "../puck/shared/inline-typography.ts";
import { customPaletteColor, resolvePaletteColor, resolvePalettePaint } from "../puck/shared/palette.ts";

type Block = NewsletterData["content"][number];
export type ReusableEmailSection = Extract<Block, { type: "EmailSection" }>;

export type SavedEmailSection = {
  id: string;
  name: string;
  includeContent: boolean;
  section: ReusableEmailSection;
};

const slots = ["content", "left", "right", "third", "fourth", "social"] as const;
const blockNames: Record<string, string> = {
  EmailContainer: "Container", EmailColumns: "Columns", EmailSpacer: "Spacer", EmailHeading: "Heading",
  EmailText: "Text", EmailImage: "Picture", EmailButton: "Button", EmailDivider: "Divider", EmailSocialLinks: "Social links",
};
const richTags = new Set(["p", "strong", "b", "em", "i", "u", "s", "strike", "del", "br", "ul", "ol", "li", "blockquote", "code"]);
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export function reusableEmailSection(block: Block): ReusableEmailSection | undefined {
  if (block.type === "EmailSection") return block;
  if (block.type === "EmailImage" && block.props.masthead) {
    return emailSection(`${block.props.id}-section`, block.props.name, [block]);
  }
}

function placeholderHtml(value: string, placeholder: string) {
  const spans: boolean[] = [];
  return (value.match(/<[^>]*>|[^<]+|</g) ?? []).map((part) => {
    if (!part.startsWith("<")) return part.replace(/\S(?:[\s\S]*\S)?/, placeholder);
    const match = part.match(/^<\s*(\/?)\s*([a-z][\w:-]*)\b/i);
    if (!match) return "";
    const name = match[2].toLowerCase();
    if (name === "span") {
      if (match[1]) return spans.pop() ? "</span>" : "";
      const mark = inlineTypographyAttribute(part);
      spans.push(!!mark);
      return mark ? `<span data-budgetly-${mark.kind}="${mark.value}">` : "";
    }
    // Keep the inline emphasis and list structure without carrying over link targets or attributes.
    const tag = name === "a" ? "u" : name;
    return richTags.has(tag) ? `<${match[1]}${tag}>` : "";
  }).join("");
}

function snapshotInlineColors(html: string, appearance?: EmailAppearance) {
  return html.replace(/<span\b[^>]*>/gi, (tag) => {
    const mark = inlineTypographyAttribute(tag);
    if (mark?.kind !== "color") return tag;
    const color = customPaletteColor(resolvePaletteColor(mark.value, appearance));
    return `<span data-budgetly-color="${color}">`;
  });
}

export function snapshotEmailSection(section: ReusableEmailSection, includeContent: boolean, appearance?: EmailAppearance) {
  const snapshot = structuredClone(section);
  function visit(item: Block) {
    const props = item.props;
    const authoredStyle = props.style;
    props.style = resolveEmailStyle(authoredStyle, appearance, item.type, true);
    if (item.type === "EmailImage" && item.props.bannerStyle) {
      item.props.bannerStyle = resolvePalettePaint(item.props.bannerStyle, appearance, true);
    }
    if (props.style.font !== authoredStyle.font) props.style.useEmailFont = false;
    if ((item.type === "EmailImage" || item.type === "EmailHeader") && item.props.masthead) {
      item.props.masthead = readEmailMasthead(item.props.masthead, appearance, true);
    }
    if ((item.type === "EmailHeading" || item.type === "EmailText") && item.props.inlineContent) {
      item.props.inlineContent.html = snapshotInlineColors(item.props.inlineContent.html, appearance);
    }

    if (!includeContent) {
      props.name = blockNames[item.type] ?? widgetNames[item.type as EmailWidgetType] ?? "Section";
      props.style.alt = "";
      props.style.url = "";
      props.style.label = item.type === "EmailButton" ? "Button text" : "";
      delete props.style.backgroundImage;
      delete props.style.backgroundImageMobile;
      if (props.style.backgroundType === "image") props.style.backgroundType = "solid";
      for (const override of Object.values(props.style.responsive ?? {})) {
        if (override) {
          delete override.backgroundImage;
          delete override.backgroundImageMobile;
          delete override.url;
          delete override.alt;
          delete override.label;
          if (override.backgroundType === "image") override.backgroundType = "solid";
        }
      }
      if (item.type === "EmailHeading" || item.type === "EmailText") {
        const placeholder = item.type === "EmailHeading" ? "Your heading here" : "Your text here";
        item.props.text = placeholder;
        if (item.props.inlineContent) item.props.inlineContent.html = placeholderHtml(item.props.inlineContent.html, placeholder);
      }
      if (item.type === "EmailHeader") item.props.text = "Your heading here";
      if (item.type === "EmailFooter") {
        item.props.text = "";
        item.props.unsubscribeLabel = "Unsubscribe";
        item.props.unsubscribeUrl = "{{unsubscribe_url}}";
      }
      if (item.type === "EmailImage") {
        item.props.src = "";
        delete item.props.href;
        delete item.props.crop;
      }
      if ((item.type === "EmailImage" || item.type === "EmailHeader") && item.props.masthead) {
        item.props.masthead = { ...item.props.masthead, logoSrc: "", logoAlt: "", words: "Powered by", lineLogoSrc: "", lineLogoAlt: "" };
      }
      if (item.type === "EmailSocialLinks") item.props.profiles = {};
      if ("label" in props) delete props.label;
    }
    for (const slot of slots) {
      const children = (props as Partial<Record<typeof slot, Block[]>>)[slot];
      children?.forEach(visit);
    }
  }
  visit(snapshot);
  return snapshot;
}

export function savedSectionImages(section: ReusableEmailSection) {
  const images = new Set<string>();
  function visit(item: Block) {
    const raw = item.type === "EmailImage" ? item.props.src : item.props.style.backgroundImage;
    const image = contentUrl(raw, { web: true, image: true });
    if (image) images.add(image);
    for (const slot of slots) {
      const children = (item.props as Partial<Record<typeof slot, Block[]>>)[slot];
      for (const child of children ?? []) {
        if (images.size >= 3) return;
        visit(child);
      }
    }
  }
  visit(section);
  return [...images];
}

export function isSavedEmailSection(value: unknown): value is SavedEmailSection {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string" &&
    typeof value.includeContent === "boolean" && isRecord(value.section) && value.section.type === "EmailSection" &&
    validDocument({ root: { props: {} }, content: [value.section] }, true);
}
