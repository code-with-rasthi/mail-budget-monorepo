import type { BlockStyle } from "@/components/editor/mock-data";
import type { ArticleHeaderField, NewsletterData, ExportIssue } from "./model";
import type { ArticleDocument, BodyData } from "../../content/model";
import { ARTICLE_HEADER_DETAILS, emailArticleHeader, emailHeaderFieldStyle, emailHeaderFields } from "./article-header.ts";
import { EMAIL_FOOTER_BRAND, emailFooterContent, emailFooterLogoWidth, type EmailFooterPublication } from "./footer.ts";
import { authorImageUrl, authorInitials } from "../../content/authors.ts";
import { contentUrl, renderBody } from "../../content/render.ts";
import { BORDER_WIDTH_FIELDS, borderWidths } from "../shared/border.ts";
import {
  PADDING_SIDES,
  paddingDeclaration,
  paddingLimit,
  paddingNumber,
  paddingPixels,
  safePaddingUnit,
} from "../shared/padding.ts";

const baseStyle: BlockStyle = {
  width: 552,
  height: 220,
  widthMode: "Fill",
  heightMode: "Hug",
  align: "left",
  verticalAlign: "top",
  direction: "Vertical",
  gap: 20,
  padding: 24,
  font: "Arial",
  weight: "Regular",
  color: "#29334A",
  fontSize: 16,
  fontUnit: "Px",
  letterSpacing: 0,
  lineHeight: 1.6,
  background: "#FFFFFF",
  borderColor: "#E6E8ED",
  borderWidth: 0,
  radius: 0,
  opacity: 100,
  shadow: "None",
  overlay: "#000000",
  overlayOpacity: 0,
  label: "Read the story",
  url: "https://example.com/story",
  fit: "Contain",
  alt: "",
  columns: 2,
};
export const EMAIL_FONTS = ["Arial", "Verdana", "Georgia", "Times New Roman", "Courier New"];
export const EMAIL_COLUMN_TYPES = ["EmailText", "EmailImage", "EmailButton", "EmailDivider"];
export const DEFAULT_EMAIL_IMAGE =
  "https://placehold.co/1120x480/e7eee9/3b6256/png?text=A+fresh+perspective";

export function emailStyle(patch: Partial<BlockStyle> = {}): BlockStyle {
  return { ...baseStyle, ...patch };
}
function number(value: unknown, fallback: number, min: number, max: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}
function color(value: unknown, fallback: string) {
  return typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value : fallback;
}

// Shared normalization keeps the editable preview and exported styles in agreement.
export function normalizedEmailStyle(value: Partial<BlockStyle> = {}): BlockStyle {
  const s = emailStyle(value);
  const unit = safePaddingUnit(s.paddingUnit);
  const maxPadding = paddingLimit(unit, true);
  const padding = paddingNumber(s.padding, Math.min(24, maxPadding), maxPadding);
  const borderWidth = number(s.borderWidth, 0, 0, 12);
  return {
    ...s,
    paddingUnit: unit,
    ...Object.fromEntries(
      PADDING_SIDES.map((side) => [
        `padding${side}`,
        s[`padding${side}`] === undefined
          ? undefined
          : paddingNumber(s[`padding${side}`], padding, maxPadding),
      ]),
    ),
    font: EMAIL_FONTS.includes(s.font) ? s.font : "Arial",
    fontUnit: "Px",
    fontSize: number(s.fontSize, 16, 8, 72),
    weight: ["Regular", "Medium", "Semibold", "Bold"].includes(s.weight) ? s.weight : "Regular",
    color: color(s.color, baseStyle.color),
    background: color(s.background, "#FFFFFF"),
    borderColor: color(s.borderColor, baseStyle.borderColor),
    width: number(s.width, 552, 24, 600),
    widthMode: ["Fixed", "Fill", "Hug"].includes(s.widthMode) ? s.widthMode : "Fill",
    heightMode: "Hug",
    padding,
    gap: number(s.gap, 20, 0, 60),
    radius: number(s.radius, 0, 0, 40),
    borderWidth,
    ...Object.fromEntries(
      BORDER_WIDTH_FIELDS.map(([, key]) => [
        key,
        s[key] === undefined ? undefined : number(s[key], borderWidth, 0, 12),
      ]),
    ),
    letterSpacing: number(s.letterSpacing, 0, -2, 8),
    lineHeight: number(s.lineHeight, 1.6, 0.8, 3),
    align: ["left", "center", "right"].includes(s.align) ? s.align : "left",
    verticalAlign: ["top", "middle", "bottom"].includes(s.verticalAlign) ? s.verticalAlign : "top",
    opacity: 100,
    shadow: "None",
    overlayOpacity: 0,
    fit: "Contain",
    columns: 2,
  };
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!,
  );
}
export function emailUrl(
  value: unknown,
  options: { image?: boolean; unsubscribe?: boolean } = {},
): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (options.unsubscribe && url === "{{unsubscribe_url}}") return url;
  if (/[\u0000-\u0020\u007f]/.test(url)) return null;
  if (!options.image && (/^mailto:[^<>"\s]+$/i.test(url) || /^tel:\+?[\d().-]+$/i.test(url)))
    return url;
  try {
    const parsed = new URL(url);
    return ["https:", "http:"].includes(parsed.protocol) && parsed.hostname ? url : null;
  } catch {
    return null;
  }
}
export function emailWeight(weight: string): number {
  const weights: Record<string, number> = {
    Regular: 400,
    Medium: 500,
    Semibold: 600,
    Bold: 700,
  };
  return weights[weight] ?? 400;
}
export function emailFont(font: string) {
  return font === "Georgia" || font === "Times New Roman"
    ? `${font}, serif`
    : font === "Courier New"
      ? "Courier New, monospace"
      : `${font}, sans-serif`;
}
function text(value: unknown) {
  return escapeHtml(value).replace(/\r\n|\r|\n/g, "<br />");
}
function typography(s: BlockStyle) {
  return `font-family:${emailFont(s.font)};font-size:${s.fontSize}px;font-weight:${emailWeight(s.weight)};line-height:${s.lineHeight};letter-spacing:${s.letterSpacing}px;color:${s.color};text-align:${s.align};`;
}
function surface(s: BlockStyle) {
  const widths = borderWidths(s);
  const border = Object.values(widths).every((width) => width === widths.borderTopWidth)
    ? `border:${widths.borderTopWidth}px solid ${s.borderColor};`
    : BORDER_WIDTH_FIELDS.map(
        ([side, key]) => `border-${side.toLowerCase()}:${widths[key]}px solid ${s.borderColor};`,
      ).join("");
  return `background-color:${s.background};${border}border-radius:${s.radius}px;`;
}

function emailPadding(s: BlockStyle, available: number) {
  const fallback = `padding:${PADDING_SIDES.map((side) => `${paddingPixels(s, side, available)}px`).join(" ")};`;
  return s.paddingUnit === "px" ? paddingDeclaration(s) : fallback + paddingDeclaration(s);
}

/** Pure renderer: consumes document data, never the editor DOM or React markup. */
export function renderNewsletter(
  data: NewsletterData,
  context: {
    article?: ArticleDocument;
    body?: BodyData;
    baseUrl?: string;
    publication?: EmailFooterPublication;
    unsubscribeUrl?: string;
    personalize?: (text: string) => string;
  } = {},
): {
  html: string;
  issues: ExportIssue[];
} {
  const issues: ExportIssue[] = [];
  let hasFooter = false;
  const article = context.article;
  const sharedBody = context.body ?? article?.body;
  const personalized = (value: unknown) => context.personalize?.(String(value ?? "")) ?? String(value ?? "");
  const articleHeader = emailArticleHeader(data, !!context.body && !article);
  const metadata = article && emailHeaderFields(article, articleHeader.visibility, articleHeader.image);
  function issue(id: string, message: string) {
    issues.push({ blockId: id, message });
  }
  type Node = { type: string; props: Record<string, unknown> };
  function rows(items: unknown, available: number, inColumn = false): string {
    if (!Array.isArray(items)) return "";
    return items
      .map((node: Node) => {
        const p = node.props;
        const id = String(p.id ?? "root");
        const name = String(p.name ?? node.type);
        if (inColumn && !EMAIL_COLUMN_TYPES.includes(node.type)) {
          issue(id, `${name}: this block cannot be placed inside an email column.`);
          return "";
        }
        const s = normalizedEmailStyle((p.style ?? {}) as Partial<BlockStyle>);
        const borders = borderWidths(s);
        const innerWidth = Math.max(
          24,
          available -
            paddingPixels(s, "Left", available) -
            paddingPixels(s, "Right", available) -
            borders.borderLeftWidth -
            borders.borderRightWidth,
        );
        const cell = `${emailPadding(s, available)}${typography(s)}${surface(s)}`;
        const isArticleHeader = articleHeader.targetId === id;
        const fieldStyle = (field: ArticleHeaderField) =>
          normalizedEmailStyle(emailHeaderFieldStyle(field, s, articleHeader.styles));
        let header = "";
        if (metadata && isArticleHeader) {
          const cover = contentUrl(metadata.cover?.src, { image: true, baseUrl: context.baseUrl });
          const readOnline = contentUrl(metadata.publicHref, { baseUrl: context.baseUrl });
          const image = fieldStyle("cover");
          const width = Math.round(Math.min(innerWidth, image.width));
          const margins = image.align === "left" ? "12px auto 0 0" : image.align === "right" ? "12px 0 0 auto" : "12px auto 0";
          const avatarStyle = "display:inline-block;width:24px;height:24px;vertical-align:middle;border-radius:50%;background-color:#e8edf3;color:#35465a;text-align:center;font:600 10px/24px Arial,sans-serif;";
          const avatars = metadata.avatars.map((profile, index) => {
            const src = contentUrl(authorImageUrl(profile.avatarUrl), { image: true, baseUrl: context.baseUrl });
            const style = avatarStyle + (index ? "margin-left:-5px;" : "");
            return src
              ? `<img src="${escapeHtml(src)}" alt="" width="24" height="24" style="${style}object-fit:cover;" />`
              : `<span aria-hidden="true" style="${style}">${text(authorInitials(profile.displayName))}</span>`;
          }).join("");
          const details = ARTICLE_HEADER_DETAILS.filter((field) => metadata[field]).map((field, index) => {
            const separator = index ? (field === "date" ? " | " : " · ") : "";
            const pictures = field === "authors" && avatars ? `<span style="margin-right:8px;">${avatars}</span>` : "";
            return `${separator}<span style="${typography(fieldStyle(field))}">${pictures}${text(metadata[field])}</span>`;
          }).join("");
          const link = fieldStyle("readOnline");
          header = [
            metadata.title && `<h1 style="margin:12px 0 6px;${typography(fieldStyle("title"))}">${text(metadata.title)}</h1>`,
            metadata.subtitle && `<p style="margin:6px 0;${typography(fieldStyle("subtitle"))}">${text(metadata.subtitle)}</p>`,
            details && `<p style="margin:6px 0;font-size:12px;">${details}</p>`,
            cover && `<img src="${escapeHtml(cover)}" alt="${escapeHtml(metadata.cover?.alt)}" width="${width}" border="0" style="display:block;width:100%;max-width:${width}px;height:auto;border:0;border-radius:${image.radius}px;margin:${margins};" />`,
            readOnline && `<p style="margin:6px 0;text-align:${link.align};"><a href="${escapeHtml(readOnline)}" style="${typography(link)}text-decoration:underline;">Read online</a></p>`,
          ].filter(Boolean).join("");
        }
        let body = "";
        if (node.type === "EmailHeader" && !articleHeader.imageOnly) {
          const tag = header ? "p" : "h1";
          const brand = !isArticleHeader || articleHeader.visibility.headerText;
          const style = isArticleHeader ? fieldStyle("headerText") : s;
          body = (brand ? `<${tag} style="margin:0;${typography(style)}">${text(personalized(p.text))}</${tag}>` : "") + header;
        } else if (node.type === "EmailArticleBody") {
          if (!sharedBody)
            issue(id, `${name}: select an article for the shared newsletter body.`);
          else {
            const rendered = renderBody(sharedBody, "email", context.baseUrl, innerWidth, undefined, false, context.personalize);
            issues.push(...rendered.issues);
            body = header + rendered.html;
          }
        } else if (node.type === "EmailText")
          body = `<p style="margin:0;${typography(s)}">${text(personalized(p.text))}</p>`;
        else if (node.type === "EmailImage" || node.type === "EmailHeader") {
          const isWelcomeHeader = node.type === "EmailHeader";
          if (isWelcomeHeader && (!isArticleHeader || !articleHeader.image?.src)) return "";
          const src = contentUrl(isWelcomeHeader ? articleHeader.image?.src : p.src, { image: true, baseUrl: context.baseUrl });
          if (!src) issue(id, `${name}: enter a valid image URL and a website address for local images.`);
          const image = isWelcomeHeader ? fieldStyle("cover") : s;
          const alt = isWelcomeHeader ? articleHeader.image?.alt : s.alt;
          const width = Math.round(
            isWelcomeHeader || image.widthMode === "Fixed" ? Math.min(innerWidth, image.width) : innerWidth,
          );
          body = src
            ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="${width}" border="0" style="display:block;width:100%;max-width:${width}px;height:auto;border:0;border-radius:${image.radius}px;margin:${image.align === "center" ? "0 auto" : image.align === "right" ? "0 0 0 auto" : "0"};" />`
            : `<p style="margin:0;color:#8a91a0;">Choose an image URL</p>`;
        } else if (node.type === "EmailButton") {
          const url = emailUrl(s.url);
          if (!url) issue(id, `${name}: enter an absolute HTTP(S), mailto, or tel link.`);
          const width =
            s.widthMode === "Fill"
              ? ' width="100%"'
              : s.widthMode === "Fixed"
                ? ` width="${Math.round(Math.max(24, Math.min(available - 48, s.width)))}"`
                : "";
          // Button padding applies to the link; row spacing stays separate.
          const buttonWidth =
            s.widthMode === "Fixed" ? Math.min(available - 48, s.width) : available - 48;
          const outlookPadding = PADDING_SIDES.map(
            (side) => `${paddingPixels(s, side, buttonWidth)}px`,
          ).join(" ");
          return `<tr><td align="${s.align}" style="padding:16px 24px;"><table role="presentation" border="0" cellspacing="0" cellpadding="0" align="${s.align}"${width}><tr><td align="${s.align}" bgcolor="${s.background}" style="${surface(s)}mso-padding-alt:${outlookPadding};"><a href="${escapeHtml(url ?? "#")}" style="display:block;${emailPadding(s, buttonWidth)}${typography(s)}text-decoration:none;mso-padding-alt:0;border-radius:${s.radius}px;">${text(personalized(s.label))}</a></td></tr></table></td></tr>`;
        } else if (node.type === "EmailDivider") {
          return `<tr><td style="${emailPadding(s, available)}background-color:${s.background};"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td height="${Math.max(1, s.borderWidth)}" style="height:${Math.max(1, s.borderWidth)}px;line-height:${Math.max(1, s.borderWidth)}px;font-size:1px;background-color:${s.borderColor};">&#8203;</td></tr></table></td></tr>`;
        } else if (node.type === "EmailColumns") {
          const columnWidth = Math.max(24, (innerWidth - s.gap) / 2);
          body = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td class="email-column email-column-left" width="50%" valign="${s.verticalAlign}" style="width:50%;vertical-align:${s.verticalAlign};padding-right:${s.gap / 2}px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${rows(p.left, columnWidth, true)}</table></td><td class="email-column email-column-right" width="50%" valign="${s.verticalAlign}" style="width:50%;vertical-align:${s.verticalAlign};padding-left:${s.gap / 2}px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${rows(p.right, columnWidth, true)}</table></td></tr></table>`;
        } else if (node.type === "EmailFooter") {
          hasFooter = true;
          const unsubscribe = emailUrl(context.unsubscribeUrl ?? p.unsubscribeUrl, { unsubscribe: true });
          if (!unsubscribe) issue(id, `${name}: enter an unsubscribe URL or {{unsubscribe_url}}.`);
          const footer = emailFooterContent(context.publication, String(p.text ?? ""));
          const logo = contentUrl(footer.logoUrl, { image: true, baseUrl: context.baseUrl });
          const logoWidth = Math.round(Math.min(innerWidth, emailFooterLogoWidth(s.footerLogoWidth)));
          const identity = logo
            ? `<img src="${escapeHtml(logo)}" alt="${escapeHtml(footer.name)}" width="${logoWidth}" border="0" style="display:inline-block;width:${logoWidth}px;max-width:100%;height:auto;border:0;" />`
            : text(footer.name);
          const label = String(p.unsubscribeLabel ?? "").trim() || "Unsubscribe";
          const paragraph = (contents: string, margin: string) =>
            `<p style="margin:${margin};${typography(s)}">${contents}</p>`;
          body = [
            identity && paragraph(identity, "0 0 8px"),
            footer.address && paragraph(text(footer.address), "0 0 8px"),
            footer.copy && paragraph(text(personalized(footer.copy)), "0"),
            paragraph(`<a href="${escapeHtml(unsubscribe ?? "#")}" style="color:${s.color};text-decoration:underline;">${text(label)}</a>`, "12px 0 0"),
            paragraph(EMAIL_FOOTER_BRAND, "10px 0 0"),
          ].filter(Boolean).join("");
        } else {
          issue(id, `${name}: unsupported email block.`);
          return "";
        }
        return `<tr><td align="${s.align}" valign="${s.verticalAlign}" style="${cell}">${body}</td></tr>`;
      })
      .join("");
  }
  const content = rows(data.content, 600);
  if (!data.content.length) issue("root", "Add content before exporting the newsletter.");
  if (!hasFooter) issue("root", "Add a Footer block with an unsubscribe link before exporting.");
  const shared = data.content.some((node) => node.type === "EmailArticleBody");
  const subject = escapeHtml(
    shared && context.article
      ? context.article.emailSubject || context.article.title
      : personalized(data.root.props?.subject ?? "Newsletter"),
  );
  const preheader = escapeHtml(
    shared && context.article ? context.article.emailPreheader : personalized(data.root.props?.preheader),
  );
  const html = `<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><meta name="x-apple-disable-message-reformatting" /><title>${subject}</title>
<style>html{font-size:16px;}body{margin:0;padding:0;}table{border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt;}img{border:0;outline:none;text-decoration:none;}@media only screen and (max-width:620px){.email-frame{width:100%!important;}.email-column{display:block!important;width:100%!important;box-sizing:border-box!important;padding-left:0!important;padding-right:0!important;}.email-column-right{padding-top:16px!important;}.email-outer{padding:0!important;}}</style>
</head><body style="margin:0;padding:0;background-color:#F0F2F5;word-break:break-word;">
<div style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;max-height:0;width:0;overflow:hidden;mso-hide:all;">${preheader}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#F0F2F5"><tr><td class="email-outer" align="center" style="padding:28px 12px;">
<!--[if mso]><table role="presentation" width="600" align="center" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
<table class="email-frame" role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#FFFFFF" style="width:100%;max-width:600px;background-color:#FFFFFF;">${content}</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
  return { html, issues };
}
