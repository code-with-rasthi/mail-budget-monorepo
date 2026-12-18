import type { BodyData, BodyHeadingLevel, BodyStyle } from "./model";
import { BODY_HEADING_SIZES, bodyHeadingLevel, defaultBodyStyle } from "./model.ts";
import { youtubeId } from "../puck/website/queries.ts";

export const escapeContent = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
  );
const decodeEntities = (value: string) =>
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
      return new URL(source, base.origin).href;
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
const bounded = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : fallback;
export function normalizedBodyStyle(value: Partial<BodyStyle> = {}, heading?: BodyHeadingLevel): BodyStyle {
  value = value && typeof value === "object" ? value : {};
  const color = (value: unknown, fallback: string) =>
    typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value : fallback;
  return {
    color: color(value.color, defaultBodyStyle.color),
    background: color(value.background, "#FFFFFF"),
    fontSize: bounded(value.fontSize, heading ? BODY_HEADING_SIZES[heading] : defaultBodyStyle.fontSize, 10, 48),
    lineHeight: bounded(value.lineHeight, 1.7, 1, 3),
    padding: bounded(value.padding, 12, 0, 80),
    gap: bounded(value.gap, 24, 0, 60),
    radius: bounded(value.radius, 8, 0, 40),
    align: ["left", "center", "right"].includes(value.align ?? "") ? value.align! : "left",
  };
}
/** Rebuild the small rich-text vocabulary; authored attributes/HTML never pass through. */
export function renderRichText(
  value: unknown,
  options: { email?: boolean; baseUrl?: string; resolveHref?: (href: string) => string; personalize?: (text: string) => string } = {},
) {
  const allowed = new Set([
    "p",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "br",
    "a",
    "ul",
    "ol",
    "li",
    "blockquote",
    "code",
  ]);
  return (String(value ?? "").match(/<[^>]*>|[^<]+|</g) ?? [])
    .map((token) => {
      if (!token.startsWith("<")) {
        const decoded = decodeEntities(token);
        return escapeContent(options.personalize?.(decoded) ?? decoded);
      }
      const match = token.match(/^<\s*(\/?)\s*([a-z][\w:-]*)\b([^>]*)>$/i);
      if (!match || !allowed.has(match[2].toLowerCase())) return escapeContent(token);
      const [, closing, original, attributes] = match;
      const tag = original.toLowerCase();
      if (closing) return tag === "br" ? "" : `</${tag}>`;
      if (tag === "a") {
        const attr = attributes.match(/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
        const href = contentUrl(decodeEntities(attr?.[1] ?? attr?.[2] ?? attr?.[3] ?? ""), {
          baseUrl: options.baseUrl,
          web: !options.email,
        });
        const link = href && (options.resolveHref?.(href) ?? href);
        return `<a${link ? ` href="${escapeContent(link)}"` : ""} style="color:#2370d5;text-decoration:underline;">`;
      }
      const style =
        tag === "p"
          ? ' style="margin:0 0 12px;"'
          : tag === "ul" || tag === "ol"
            ? ` style="margin:0 0 12px;padding-left:24px;list-style-type:${tag === "ul" ? "disc" : "decimal"};"`
          : tag === "blockquote"
            ? ' style="margin:12px 0;padding-left:16px;border-left:3px solid #2370d5;"'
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
) {
  const issues: { blockId: string; message: string }[] = [];
  const email = target === "email";
  const row = (body: string, style: string) =>
    email ? `<tr><td style="${style}">${body}</td></tr>` : `<div style="${style}">${body}</div>`;
  const table = (body: string) =>
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tbody>${body}</tbody></table>`;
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
        const s = normalizedBodyStyle(p.style, heading);
        const typography = `font-family:Arial,sans-serif;font-size:${s.fontSize}px;line-height:${s.lineHeight};color:${s.color};text-align:${s.align};overflow-wrap:break-word;`;
        const surface = `padding:${s.padding}px;background-color:${s.background};border-radius:${s.radius}px;${typography}`;
        const inner = Math.max(24, available - s.padding * 2);
        let html = "";
        if (node.type === "BodyText" || node.type === "BodyList")
          html = renderRichText(p.html, { email, baseUrl, resolveHref, personalize });
        else if (heading) {
          html = `<${heading} style="margin:0;font-size:inherit;line-height:inherit;">${renderRichText(p.html, { email, baseUrl, resolveHref, personalize })}</${heading}>`;
        } else if (node.type === "BodyImage") {
          const src = contentUrl(p.src, { image: true, web: !email || preview, baseUrl });
          if (!src)
            issues.push({
              blockId: p.id,
              message: `${p.name ?? "Image"}: enter a valid image URL${email ? " and a website address for local images" : ""}.`,
            });
          html = src
            ? `<img src="${escapeContent(src)}" alt="${escapeContent(p.alt)}"${email ? ` width="${Math.round(inner)}"` : ""} style="display:block;width:100%;height:auto;border-radius:${s.radius}px;" />`
            : "<p>Choose an image URL</p>";
        } else if (node.type === "BodyVideo") {
          const video = renderBodyVideo(p, target, s.radius, inner, baseUrl, preview);
          if (!video)
            issues.push({ blockId: p.id, message: `${p.name ?? "YouTube video"}: enter a valid YouTube URL.` });
          html = video ?? "<p>Add a YouTube URL</p>";
        } else if (node.type === "BodyButton") {
          const source = contentUrl(p.href, { web: !email || preview, baseUrl });
          const href = source && (resolveHref?.(source) ?? source);
          if (!href)
            issues.push({ blockId: p.id, message: `${p.name ?? "Button"}: enter a valid link.` });
          html = `<a${href ? ` href="${escapeContent(href)}"` : ""} style="display:inline-block;background-color:#2370d5;color:#ffffff;padding:12px 20px;border-radius:${s.radius}px;text-decoration:none;font-weight:600;">${escapeContent(personalize?.(String(p.label ?? "")) ?? p.label)}</a>`;
        } else if (node.type === "BodyDivider")
          html = '<hr style="border:0;border-top:1px solid #dce5ef;margin:0;" />';
        else if (node.type === "BodyContainer")
          html = email
            ? table(walk(p.content, inner, depth + 1))
            : walk(p.content, inner, depth + 1);
        else if (node.type === "BodyColumns") {
          const left = walk(p.left, (inner - s.gap) / 2, depth + 1);
          const right = walk(p.right, (inner - s.gap) / 2, depth + 1);
          html = email
            ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tbody><tr><td class="email-column email-column-left" width="50%" valign="top" style="width:50%;vertical-align:top;padding-right:${s.gap / 2}px;">${table(left)}</td><td class="email-column email-column-right" width="50%" valign="top" style="width:50%;vertical-align:top;padding-left:${s.gap / 2}px;">${table(right)}</td></tr></tbody></table>`
            : `<div class="content-columns" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:${s.gap}px;"><div>${left}</div><div>${right}</div></div>`;
        } else {
          issues.push({ blockId: p.id ?? "body", message: "Unsupported article body block." });
          return "";
        }
        return row(html, surface);
      })
      .join("");
  };
  const body = walk(data.content, Math.max(24, availableWidth));
  return { html: email ? table(body) : body, issues };
}
