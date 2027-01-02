import type { BlockStyle } from "../components/editor/mock-data";
import type { BodyData, BodyHeadingLevel, BodyProps, BodyStyle } from "./model";
import { BODY_FONTS, BODY_HEADING_SIZES, bodyHeadingLevel, defaultBodyStyle } from "./model.ts";
import { youtubeId } from "../puck/website/queries.ts";
import { resolveSitePaint, siteFontRole, siteFontStack, type SiteAppearance } from "../puck/website/site-appearance.ts";
import { emailBodyFont, emailFont, followsEmailFont, type EmailAppearance } from "../puck/newsletter/email-appearance.ts";
import { emailButton, emailWeight, normalizedEmailStyle } from "../puck/newsletter/email-style.ts";
import { borderWidthCss } from "../puck/shared/border.ts";
import { isPaintHex, resolvePaletteColor, resolvePalettePaint, type ColorPalette } from "../puck/shared/palette.ts";
import { inlineTypographyAttribute, inlineTypographyStyle } from "../puck/shared/inline-typography.ts";
import { columnDeviceWidths, columnTrackStyles } from "../puck/shared/columns.ts";
import { localRasterImage } from "../puck/shared/image-crop.ts";
import { templateWebImage } from "../lib/template-images.ts";
import { dividerLabel, dividerLine, dividerPaint, type DividerPaint } from "../puck/shared/divider.ts";
import { emailPadding, hasPaddingSides, paddingDeclaration, paddingPixels, paddingShorthand, savedPadding } from "../puck/shared/padding.ts";
import { emailColumnsTable, newsletterColumnSlots, newsletterColumnWidths } from "./columns.ts";
import { postEmailImageWidth, postImageStyle } from "./post-image-style.ts";
import { FIRST_NAME_PLACEHOLDER, FIRST_NAME_TAG, firstNameAttributes, firstNameFallback, firstNameMarkup, firstNameOwner } from "../puck/shared/first-name.ts";

export const escapeContent = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
  );
export const decodeEntities = (value: string) =>
  value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, entity: string) => {
    if (entity[0] !== "#")
      return (
        { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" } as Record<
          string,
          string
        >
      )[entity.toLowerCase()];
    const code =
      entity[1].toLowerCase() === "x"
        ? parseInt(entity.slice(2), 16)
        : parseInt(entity.slice(1), 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code)
      : "\ufffd";
  });
export function contentUrl(
  value: unknown,
  options: { baseUrl?: string; image?: boolean; web?: boolean } = {},
) {
  if (typeof value !== "string") return null;
  const source = value.trim();
  if (!source || /[\u0000-\u0020\u007f\\]/.test(source) || source.startsWith("//")) return null;
  if (!options.image && /^(mailto:[^<>"\s]+|tel:\+?[\d().-]+)$/i.test(source)) return source;
  if (source.startsWith("/") || (!options.image && source.startsWith("#"))) {
    if (options.web) return source;
    try {
      const base = new URL(options.baseUrl ?? "");
      if (!["https:", "http:"].includes(base.protocol)) return null;
      // A section link stays on the page; any other short link starts from the home page.
      return new URL(source, source.startsWith("#") ? base : base.origin).href;
    } catch {
      return null;
    }
  }
  try {
    const url = new URL(source);
    return ["https:", "http:"].includes(url.protocol) && url.hostname ? url.href : null;
  } catch {
    return null;
  }
}
export function contentImageUrl(value: unknown, options: { baseUrl?: string; web?: boolean; allowLocal?: boolean } = {}) {
  return options.allowLocal && localRasterImage(value) ? value : contentUrl(value, { ...options, image: true });
}
const bounded = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : fallback;
const color = (value: unknown, fallback: string) =>
  isPaintHex(value) ? value : fallback;

const cssText = (style: object) => Object.entries(style)
  .map(([key, value]) => `${key.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase())}:${value};`).join("");

export function bodyButtonColors(style?: Partial<BodyStyle>) {
  return {
    backgroundColor: color(style?.buttonFill, "#2370d5"),
    color: color(style?.buttonTextColor, "#ffffff"),
  };
}

export function normalizedBodyStyle(value: Partial<BodyStyle> = {}, heading?: BodyHeadingLevel): BodyStyle {
  value = value && typeof value === "object" ? value : {};
  const gradientTo = color(value.gradientTo, "");
  const borderWidth = bounded(value.borderWidth, 0, 0, 8);
  return {
    color: color(value.color, defaultBodyStyle.color),
    ...(BODY_FONTS.some((family) => family === value.font) ? { font: value.font } : {}),
    ...(value.fontStyle === "italic" ? { fontStyle: value.fontStyle } : {}),
    ...(value.fontWeight === 400 || value.fontWeight === 700 ? { fontWeight: value.fontWeight } : {}),
    background: value.background === "transparent" ? "transparent" : color(value.background, "#FFFFFF"),
    ...(gradientTo ? { gradientTo, gradientAngle: bounded(value.gradientAngle, 135, 0, 360) } : {}),
    ...(borderWidth ? { borderWidth, borderColor: color(value.borderColor, "#E4D8D4") } : {}),
    fontSize: bounded(value.fontSize, heading ? BODY_HEADING_SIZES[heading] : defaultBodyStyle.fontSize, 10, 48),
    lineHeight: bounded(value.lineHeight, 1.7, 1, 3),
    ...savedPadding(value, 12),
    gap: bounded(value.gap, 24, 0, 60),
    radius: bounded(value.radius, 8, 0, 40),
    align: ["left", "center", "right"].includes(value.align ?? "") ? value.align! : "left",
  };
}
/** What `style.button` holds. Buttons saved before it existed keep their first, fixed look. */
function savedButton(style: Partial<BodyStyle>): Partial<BlockStyle> {
  if (style.button && typeof style.button === "object") return style.button;
  const colors = bodyButtonColors(style);
  const { font, fontSize, lineHeight, radius } = normalizedBodyStyle(style);
  return {
    background: colors.backgroundColor, color: colors.color, borderColor: colors.backgroundColor,
    ...(font ? { font } : {}), fontSize, lineHeight, radius, weight: "Semibold", widthMode: "Hug",
    padding: 12, paddingUnit: "px", paddingLinked: false,
    paddingTop: 12, paddingRight: 20, paddingBottom: 12, paddingLeft: 20,
  };
}

/** An article's button in the same shape as the email layout's, for the shared panel and renderer. */
export function bodyButtonStyle({ style, label, href }: Pick<BodyProps["BodyButton"], "label" | "href" | "style">): BlockStyle {
  const { align } = normalizedBodyStyle(style);
  return normalizedEmailStyle({ ...savedButton(style ?? {}), align, label, url: href });
}

/** Save a change from the shared panel. The link, text and alignment stay where posts always kept them. */
export function changeBodyButton(style: BodyStyle, { label, align, ...button }: Partial<BlockStyle>) {
  return {
    ...(label === undefined ? {} : { label }),
    ...(align === undefined && !Object.keys(button).length ? {} : {
      style: {
        ...style,
        ...(align === undefined ? {} : { align: align as BodyStyle["align"] }),
        ...(Object.keys(button).length ? { button: { ...savedButton(style), ...button } } : {}),
      },
    }),
  };
}

export function bodyButtonFont(button: BlockStyle, inherited: string, canvas = false) {
  return followsEmailFont(button) ? inherited : emailFont(button.font, canvas);
}

/** The button on a website and on the canvas. Emails use a table instead: see emailButton. */
export function bodyButtonCss(button: BlockStyle, fontFamily: string) {
  return {
    display: "inline-block",
    boxSizing: "border-box" as const,
    maxWidth: "100%",
    ...(button.widthMode === "Hug" ? {} : { width: button.widthMode === "Fill" ? "100%" : `${button.width}px` }),
    padding: paddingShorthand(button),
    backgroundColor: button.background,
    borderStyle: "solid",
    borderWidth: borderWidthCss(button),
    borderColor: button.borderColor,
    borderRadius: `${button.radius}px`,
    color: button.color,
    fontFamily,
    fontSize: `${button.fontSize}px`,
    fontWeight: emailWeight(button.weight),
    lineHeight: button.lineHeight,
    letterSpacing: `${button.letterSpacing}px`,
    textAlign: button.align as BodyStyle["align"],
    textDecoration: "none",
  };
}

export function normalizedBodyDividerStyle(value: Partial<BodyStyle> = {}): BodyStyle {
  const style = normalizedBodyStyle(value);
  return {
    ...style, ...dividerLine(value ?? {}),
    borderWidth: Math.max(1, style.borderWidth ?? 1),
    borderColor: color(value?.borderColor, style.borderColor ?? "#dce5ef"),
  };
}

export function linearBackground(style: Pick<BodyStyle, "gradientTo" | "gradientAngle" | "background">) {
  return style.gradientTo && style.background !== "transparent"
    ? `linear-gradient(${style.gradientAngle ?? 135}deg, ${style.background}, ${style.gradientTo})`
    : undefined;
}

export function bodyFont(font: BodyStyle["font"]) {
  switch (font) {
    case "Georgia": return "Georgia,serif";
    case "Times New Roman": return "'Times New Roman',serif";
    default: return "Arial,sans-serif";
  }
}

export function renderDivider(label: unknown, style: DividerPaint,
  typeStyle = "", emailTable = false) {
  const text = dividerLabel(label);
  const { pattern, width, thickness, color: stroke } = dividerPaint(style);
  const border = `${thickness}px ${pattern} ${stroke}`;
  if (!text && !emailTable) {
    return `<hr style="border:0;border-top:${border};margin:0 auto;width:${width}%;" />`;
  }
  const table = 'role="presentation" cellspacing="0" cellpadding="0" border="0"';
  const line = pattern === "solid"
    ? `<td bgcolor="${stroke}" height="${thickness}" style="height:${thickness}px;background-color:${stroke};font-size:1px;line-height:${thickness}px;">&#8203;</td>`
    : `<td style="border-top:${border};height:0;font-size:0;line-height:0;">&#8203;</td>`;
  const rule = `<td width="50%" valign="middle"><table ${table} width="100%"><tr>${line}</tr></table></td>`;
  const row = text ? `${rule}<td align="center" valign="middle" style="${typeStyle}padding:0 12px;text-align:center;word-break:normal;overflow-wrap:break-word;">${escapeContent(text)}</td>${rule}` : line;
  return `<table ${table} align="center" width="${width}%" style="width:${width}%;margin:0 auto;"><tr>${row}</tr></table>`;
}

/** Rebuild the small rich-text vocabulary; authored attributes/HTML never pass through. */
export function renderRichText(
  value: unknown,
  options: {
    email?: boolean;
    baseUrl?: string;
    resolveHref?: (href: string) => string;
    personalize?: (text: string) => string;
    compactParagraphs?: boolean;
    inlineOnly?: boolean;
    linkColor?: string;
    palette?: ColorPalette;
    canvas?: boolean;
    blockId?: string;
    firstName?: string;
  } = {},
) {
  const allowed = new Set([
    "p",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "strike",
    "del",
    "br",
    "a",
    "ul",
    "ol",
    "li",
    "blockquote",
    "code",
  ]);
  let hasParagraph = false;
  let hasFirstName = false;
  const spans: boolean[] = [];
  const owner = options.blockId ? firstNameOwner(options.blockId) : undefined;
  const source = String(value ?? "").replace(firstNameMarkup, (markup, attributes: string, original: string) => {
    const field = firstNameAttributes(attributes);
    if (!field || field.owner !== owner || hasFirstName) return original;
    hasFirstName = true;
    if (options.canvas) return markup;
    const fallback = escapeContent(firstNameFallback(decodeEntities(field.fallback)));
    if (options.firstName === FIRST_NAME_PLACEHOLDER)
      return `{{first_name|${fallback.replace(/[{}|]/g, "")}}}`;
    return options.firstName?.trim() ? escapeContent(options.firstName.trim()) : fallback;
  });
  return (source.match(/<[^>]*>|[^<]+|</g) ?? [])
    .map((token) => {
      if (!token.startsWith("<")) {
        const decoded = decodeEntities(token);
        return escapeContent(options.personalize?.(decoded) ?? decoded);
      }
      const match = token.match(/^<\s*(\/?)\s*([a-z][\w:-]*)\b([^>]*)>$/i);
      if (!match) return escapeContent(token);
      const [, closing, original, attributes] = match;
      const tag = /^(strike|del)$/i.test(original) ? "s" : original.toLowerCase();
      if (tag === FIRST_NAME_TAG && options.canvas && owner) {
        if (closing) return `</${FIRST_NAME_TAG}>`;
        const field = firstNameAttributes(attributes);
        if (field?.owner === owner) {
          return `<${FIRST_NAME_TAG} data-owner="${escapeContent(owner)}" data-fallback="${escapeContent(firstNameFallback(decodeEntities(field.fallback)))}">`;
        }
      }
      if (tag === "span") {
        if (closing) return spans.pop() ? "</span>" : escapeContent(token);
        const mark = inlineTypographyAttribute(attributes);
        spans.push(!!mark);
        if (!mark) return escapeContent(token);
        const style = inlineTypographyStyle(mark.kind, mark.value, options);
        return `<span data-budgetly-${mark.kind}="${escapeContent(mark.value)}" style="${escapeContent(style)}">`;
      }
      if (!allowed.has(original.toLowerCase())) return escapeContent(token);
      if (options.inlineOnly && ["p", "ul", "ol", "li", "blockquote"].includes(tag)) {
        if (closing || tag !== "p") return "";
        const separator = hasParagraph ? "<br>" : "";
        hasParagraph = true;
        return separator;
      }
      if (closing) return tag === "br" ? "" : `</${tag}>`;
      if (tag === "a") {
        const attr = attributes.match(/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
        const href = contentUrl(decodeEntities(attr?.[1] ?? attr?.[2] ?? attr?.[3] ?? ""), {
          baseUrl: options.baseUrl,
          web: !options.email,
        });
        const link = href && (options.resolveHref?.(href) ?? href);
        return `<a${link ? ` href="${escapeContent(link)}"` : ""} style="color:${color(options.linkColor, "#2370d5")};text-decoration:underline;">`;
      }
      const style =
        tag === "p"
          ? (options.compactParagraphs ? ' style="margin:0;"' : ' style="margin:0 0 12px;"')
          : tag === "ul" || tag === "ol"
            ? ` style="margin:0 0 12px;padding-left:24px;list-style-type:${tag === "ul" ? "disc" : "decimal"};"`
          : tag === "blockquote"
            ? ` style="margin:12px 0;padding-left:16px;border-left:3px solid ${color(options.linkColor, "#2370d5")};"`
            : "";
      return `<${tag}${style}>`;
    })
    .join("");
}

export function renderBodyVideo(
  video: { url: string; thumbnail: string; title: string },
  target: "web" | "email",
  radius: number,
  width: number,
  baseUrl?: string,
  preview = false,
) {
  const id = typeof video.url === "string" && youtubeId(video.url);
  if (!id) return null;
  const watch = `https://www.youtube.com/watch?v=${id}`;
  const title = escapeContent(video.title?.trim() || "YouTube video");
  if (target === "web") {
    return `<iframe src="https://www.youtube-nocookie.com/embed/${id}" title="${title}" loading="lazy" allow="fullscreen; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" style="display:block;width:100%;aspect-ratio:16/9;height:auto;border:0;border-radius:${radius}px;"></iframe>`;
  }
  const thumbnail = contentUrl(video.thumbnail, { image: true, baseUrl, web: preview })
    ?? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  return `<a href="${watch}" style="display:block;text-align:center;color:#2370d5;text-decoration:underline;"><img src="${escapeContent(thumbnail)}" alt="Play ${title} on YouTube"${preview ? "" : ` width="${Math.round(width)}"`} style="display:block;width:100%;height:auto;border:0;border-radius:${radius}px;" /><span style="display:inline-block;margin-top:6px;">&#9654; Watch on YouTube</span></a>`;
}

export function renderBody(
  data: BodyData,
  target: "web" | "email",
  baseUrl?: string,
  availableWidth = 552,
  resolveHref?: (href: string) => string,
  preview = false,
  personalize?: (text: string) => string,
  theming: { websiteAppearance?: SiteAppearance; emailAppearance?: EmailAppearance; allowLocalImages?: boolean; firstName?: string;
    /** Where short links go, when that isn't where the pictures are. */
    linkUrl?: string } = {},
) {
  const issues: { blockId: string; message: string }[] = [];
  const email = target === "email";
  const appearance = email ? undefined : theming.websiteAppearance;
  const emailAppearance = email ? theming.emailAppearance : undefined;
  const linkColor = emailAppearance ? resolvePaletteColor("#2370d5", emailAppearance) : undefined;
  const linkUrl = theming.linkUrl ?? baseUrl;
  const row = (body: string, style: string, fallback?: string) =>
    email ? `<tr><td${fallback ? ` bgcolor="${fallback}"` : ""} style="${style}">${body}</td></tr>`
      : `<div style="${style}">${body}</div>`;
  const table = (body: string) =>
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:separate;border-spacing:0;"><tbody>${body}</tbody></table>`;
  const walk = (items: unknown, available: number, depth = 0): string => {
    if (!Array.isArray(items) || depth > 8) {
      issues.push({
        blockId: "body",
        message: "Article body has invalid or deeply nested content.",
      });
      return "";
    }
    return items
      .map((node) => {
        const p = node?.props ?? {};
        const heading = node.type === "BodyHeading" ? bodyHeadingLevel(p.level) : undefined;
        const normalized = node.type === "BodyDivider" ? normalizedBodyDividerStyle(p.style) : normalizedBodyStyle(p.style, heading);
        const s = appearance ? resolveSitePaint(normalized, appearance) : resolvePalettePaint(normalized, emailAppearance);
        const siteFont = appearance?.[siteFontRole(node.type)];
        const family = siteFont && !s.font ? siteFontStack(siteFont) : emailBodyFont(s.font, emailAppearance, node.type) ?? bodyFont(s.font);
        const typography = `font-family:${family};${s.fontStyle ? "font-style:italic;" : ""}font-size:${s.fontSize}px;line-height:${s.lineHeight};color:${s.color};text-align:${s.align};overflow-wrap:break-word;`;
        const gradient = node.type === "BodyContainer" ? linearBackground(s) : undefined;
        const borderWidth = node.type === "BodyContainer" || node.type === "BodyImage" ? s.borderWidth ?? 0 : 0;
        const border = borderWidth ? `border:${borderWidth}px solid ${s.borderColor};` : "";
        // Posts saved with one padding number keep exactly the HTML they always had.
        const padding = node.type === "BodyDivider" || hasPaddingSides(s)
          ? email ? emailPadding(s, available) : paddingDeclaration(s)
          : `padding:${s.padding}px;`;
        const surface = `${padding}background-color:${s.background};${gradient ? `background-image:${gradient};` : ""}${border}border-radius:${s.radius}px;${typography}`;
        const inner = Math.max(24, available
          - (paddingPixels(s, "Left", available) + paddingPixels(s, "Right", available) + borderWidth * 2));
        let html = "";
        const copyOptions = { email, baseUrl: linkUrl, resolveHref, personalize, linkColor, palette: appearance ?? emailAppearance,
          blockId: p.id, firstName: email ? theming.firstName : undefined };
        if (node.type === "BodyText" || node.type === "BodyList")
          html = renderRichText(p.html, copyOptions);
        else if (heading) {
          html = `<${heading} style="margin:0;font-size:inherit;line-height:inherit;${s.fontWeight ? `font-weight:${s.fontWeight};` : ""}">${renderRichText(p.html, { ...copyOptions, inlineOnly: true })}</${heading}>`;
        } else if (node.type === "BodyImage") {
          const src = contentImageUrl(p.src, { web: !email || preview, baseUrl, allowLocal: !email || preview || theming.allowLocalImages });
          if (!src)
            issues.push({
              blockId: p.id,
              message: `${p.name ?? "Image"}: enter a valid image URL${email ? " and a website address for local images" : ""}.`,
            });
          const fixedWidth = email ? postEmailImageWidth(p.emailWidth) : 0;
          const width = Math.round(Math.min(inner, fixedWidth || inner));
          const pictureStyle = cssText(postImageStyle(p, s, target));
          const frameClass = !email && p.webFrame ? ' class="post-image-frame"' : "";
          html = src
            ? `<img src="${escapeContent(email ? src : templateWebImage(src))}" alt="${escapeContent(p.alt)}"${frameClass}${email ? ` width="${width}"` : ' loading="lazy"'} style="${pictureStyle}" />`
            : "<p>Choose an image URL</p>";
          if (src && p.href) {
            const source = contentUrl(p.href, { web: !email || preview, baseUrl: linkUrl });
            const href = source && (resolveHref?.(source) ?? source);
            if (href) html = `<a href="${escapeContent(href)}" style="display:block;text-decoration:none;">${html}</a>`;
            else issues.push({ blockId: p.id, message: `${p.name ?? "Image"}: enter a valid image link URL.` });
          }
          if (src && fixedWidth) {
            html = `<table role="presentation" width="${width}" align="${s.align}" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:${width}px;"><tr><td>${html}</td></tr></table>`;
          }
        } else if (node.type === "BodyVideo") {
          const video = renderBodyVideo(p, target, s.radius, inner, baseUrl, preview);
          if (!video)
            issues.push({ blockId: p.id, message: `${p.name ?? "YouTube video"}: enter a valid YouTube URL.` });
          html = video ?? "<p>Add a YouTube URL</p>";
        } else if (node.type === "BodyButton") {
          const blank = !String(p.href ?? "").trim();
          // A template's button the writer didn't link would lead nowhere on the site.
          // Emails get the post's address instead: see linkBlankButtons.
          if (blank && !email) return "";
          const source = contentUrl(p.href, { web: !email || preview, baseUrl: linkUrl });
          const href = source && (resolveHref?.(source) ?? source);
          if (!href && !blank)
            issues.push({ blockId: p.id, message: `${p.name ?? "Button"}: enter a valid link.` });
          const label = escapeContent(personalize?.(String(p.label ?? "")) ?? p.label);
          const link = href ? escapeContent(href) : "";
          const palette = appearance ?? emailAppearance;
          if (p.style?.button) {
            const button = resolvePalettePaint(bodyButtonStyle(node.props), palette);
            const font = bodyButtonFont(button, family);
            html = email ? emailButton(button, inner, link, label, { family: font, roundBorder: true })
              : `<a${link && ` href="${link}"`} style="${cssText(bodyButtonCss(button, font))}">${label}</a>`;
          } else {
            const button = resolvePalettePaint(bodyButtonColors(p.style), palette);
            html = `<a${link && ` href="${link}"`} style="display:inline-block;background-color:${button.backgroundColor};color:${button.color};padding:12px 20px;border-radius:${s.radius}px;text-decoration:none;font-weight:600;">${label}</a>`;
          }
        } else if (node.type === "BodyDivider") {
          html = renderDivider(p.label, s, typography + (s.fontWeight ? `font-weight:${s.fontWeight};` : ""));
        } else if (node.type === "BodyContainer")
          html = email
            ? table(walk(p.content, inner, depth + 1))
            : walk(p.content, inner, depth + 1);
        else if (node.type === "BodyColumns" && (p.columnLayout || (email && p.stackOnMobile !== undefined))) {
          const widths = newsletterColumnWidths(p);
          const slots = newsletterColumnSlots(p);
          if (email) {
            html = emailColumnsTable(widths, s.gap, p.stackOnMobile !== false, "top",
              (index, space) => table(walk(p[slots[index]] ?? [], space, depth + 1)), inner);
          } else {
            const responsive = columnDeviceWidths(p.columnLayout, widths, [100]);
            const tracks = columnTrackStyles(responsive.desktop, responsive.tablet, responsive.mobile);
            const css = Object.entries(tracks).map(([name, value]) => name + ":" + value + ";").join("");
            const columns = slots.map((slot, index) =>
              `<div>${walk(p[slot] ?? [], Math.max(24, (inner - s.gap * (slots.length - 1)) * widths[index] / 100), depth + 1)}</div>`).join("");
            html = `<div class="content-responsive-columns" style="${css}gap:${s.gap}px;">${columns}</div>`;
          }
        } else if (node.type === "BodyColumns") {
          const left = walk(p.left, (inner - s.gap) / 2, depth + 1);
          const right = walk(p.right, (inner - s.gap) / 2, depth + 1);
          html = email
            ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tbody><tr><td class="email-column email-column-left" width="50%" valign="top" style="width:50%;vertical-align:top;padding-right:${s.gap / 2}px;">${table(left)}</td><td class="email-column email-column-right" width="50%" valign="top" style="width:50%;vertical-align:top;padding-left:${s.gap / 2}px;">${table(right)}</td></tr></tbody></table>`
            : `<div class="content-columns" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:${s.gap}px;"><div>${left}</div><div>${right}</div></div>`;
        } else {
          issues.push({ blockId: p.id ?? "body", message: "Unsupported article body block." });
          return "";
        }
        return row(html, surface, gradient ? s.background : undefined);
      })
      .join("");
  };
  const body = walk(data.content, Math.max(24, availableWidth));
  return { html: email ? table(body) : body, issues };
}
