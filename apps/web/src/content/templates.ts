import { emailSection, emailWidget, footerSection } from "../puck/newsletter/post-sections.ts";
import { hasUnsubscribe } from "../puck/newsletter/widgets.ts";
import { visibleEmailBlocks } from "../puck/newsletter/masthead.ts";
import type { BodyData, BodyStyle, ContentLibrary, NewsletterDesign } from "./model";
import type { Data } from "@puckeditor/core";
import { BODY_FONTS, defaultBodyStyle, postEmailFields } from "./model.ts";
import { dividerLine } from "../puck/shared/divider.ts";
import type { NewsletterData } from "../puck/newsletter/model";
import { articleEmailTemplate } from "./email-template.ts";
import { newPostEmailLayout } from "../puck/newsletter/article-header.ts";
import { emailStyle, normalizedEmailStyle } from "../puck/newsletter/render.ts";
import { followsEmailFont } from "../puck/newsletter/email-appearance.ts";
import { escapeContent, renderRichText } from "./render.ts";
import { clonePageData } from "../components/editor/workspace-model.ts";
import { validBody } from "./library.ts";

/** Import the pre-existing starter's editable story; header/footer remain email layout. */
export function newsletterBody(
  source: NewsletterData,
  fallback: BodyData = { root: { props: {} }, content: [] },
): BodyData {
  if (source.content.some((node) => node.type === "EmailArticleBody"))
    return structuredClone(fallback);
  type Node = { type: string; props: Record<string, unknown> };
  const walk = (items: unknown): Node[] =>
    Array.isArray(items)
      ? items.flatMap<Node>((node: Node) => {
          const p = node.props;
          const old = normalizedEmailStyle(p.style as Parameters<typeof normalizedEmailStyle>[0]);
          const style: BodyStyle = {
            ...defaultBodyStyle,
            fontSize: old.fontSize,
            lineHeight: old.lineHeight,
            color: old.color,
            background: old.background,
            padding: old.padding,
            gap: old.gap,
            radius: old.radius,
            align: old.align as BodyStyle["align"],
          };
          const common = { id: String(p.id), name: String(p.name ?? node.type), style };
          if (node.type === "EmailText") {
            const text = escapeContent(p.text).replace(/\r\n|\n|\r/g, "<br>");
            const formatted = (p.inlineContent as { html?: unknown } | undefined)?.html;
            return [
              {
                type: "BodyText",
                props: {
                  ...common,
                  html: typeof formatted === "string" ? renderRichText(formatted) :
                    `<p>${["Bold", "Semibold"].includes(old.weight) ? `<strong>${text}</strong>` : text}</p>`,
                },
              },
            ];
          }
          if (node.type === "EmailImage")
            return [{ type: "BodyImage", props: { ...common, src: String(p.src), alt: old.alt } }];
          if (node.type === "EmailButton")
            return [{ type: "BodyButton", props: { ...common, label: old.label, href: old.url } }];
          if (node.type === "EmailDivider") return [{
            type: "BodyDivider",
            props: {
              ...common,
              ...(typeof p.label === "string" && p.label.trim() && { label: p.label }),
              style: {
                ...style, ...dividerLine(old),
                borderWidth: Math.max(1, old.borderWidth), borderColor: old.borderColor,
                paddingUnit: old.paddingUnit, paddingLinked: old.paddingLinked,
                paddingTop: old.paddingTop, paddingRight: old.paddingRight,
                paddingBottom: old.paddingBottom, paddingLeft: old.paddingLeft,
                font: followsEmailFont(old) ? undefined : BODY_FONTS.find((family) => family === old.font),
                fontWeight: old.weight === "Bold" || old.weight === "Semibold" ? 700 : 400,
              },
            },
          }];
          if (node.type === "EmailColumns")
            return [
              {
                type: "BodyColumns",
                props: {
                  ...common, left: walk(p.left), right: walk(p.right),
                  ...(p.columnLayout ? {
                    columnLayout: p.columnLayout, stackOnMobile: p.stackOnMobile ?? true,
                    third: walk(p.third), fourth: walk(p.fourth),
                  } : {}),
                },
              },
            ];
          return [];
        })
      : [];
  return { root: { props: {} }, content: walk(source.content) } as BodyData;
}
export function blankNewsletterDesign(): NewsletterDesign {
  const email: NewsletterData = {
    root: { props: { subject: "", preheader: "", layoutVersion: 2 } },
    content: [
      emailSection("blank-brand", "Introduction", [
        emailWidget("EmailPublicationName", "blank-publication", { color: "#FF704B", weight: "Bold" }),
        emailWidget("EmailPostTitle", "blank-title", { paddingTop: 12 }),
        emailWidget("EmailExcerpt", "blank-excerpt", { paddingTop: 6 }),
        emailWidget("EmailAuthors", "blank-authors", { paddingTop: 8 }),
        emailWidget("EmailDate", "blank-date", { paddingTop: 6 }),
      ], { padding: 24 }),
      { type: "EmailArticleBody", props: {
        id: "shared-article-body", name: "Article Content", showTitle: false, showMeta: false, style: emailStyle(),
      } },
      footerSection({ id: "blank-footer", style: emailStyle({ fontSize: 12, padding: 24, color: "#8A91A0" }) }),
    ],
  };
  return {
    name: "Blank",
    body: { root: { props: {} }, content: [] },
    email: articleEmailTemplate(email),
  };
}
export function upgradeNewsletterTemplates(
  library: ContentLibrary,
  source: NewsletterData,
): ContentLibrary {
  if (library.templates !== undefined) return library;
  return {
    ...library,
    templates: [
      {
        id: "existing-newsletter",
        name: "Existing newsletter design",
        body: newsletterBody(source, library.records[0]?.draft.body ?? { root: { props: {} }, content: [] }),
        email: articleEmailTemplate(source),
      },
    ],
  };
}
export function validateDesign(design: NewsletterDesign) {
  if (!design.name.trim() || design.name.trim().length > 80)
    throw new Error("Enter a template name of 1–80 characters.");
  if (!validBody(design.body)) throw new Error("This template has invalid content blocks.");
  if (design.email.content.filter((node) => node.type === "EmailArticleBody").length !== 1)
    throw new Error("Include Article Content exactly once in the email layout.");
  if (!hasUnsubscribe(visibleEmailBlocks(design.email)))
    throw new Error("Add an Unsubscribe widget to the email layout.");
}
export function saveNewsletterTemplate(
  library: ContentLibrary,
  id: string,
  design: NewsletterDesign,
): ContentLibrary {
  validateDesign(design);
  const existing = library.templates ?? [];
  if (existing.length >= 100 && !existing.some((item) => item.id === id))
    throw new Error("This local library supports up to 100 templates.");
  const template = {
    id,
    name: design.name.trim(),
    body: structuredClone(design.body),
    email: structuredClone(design.email),
  };
  return {
    ...library,
    templates: existing.some((item) => item.id === id)
      ? existing.map((item) => (item.id === id ? template : item))
      : [...existing, template],
  };
}
export function updateNewsletterTemplateDraft(
  library: ContentLibrary,
  id: string,
  draft: NewsletterDesign,
): ContentLibrary {
  const templates = library.templates ?? [];
  const saved = templates.find((item) => item.id === id);
  if (!saved) throw new Error("This template no longer exists.");
  const same = sameDesign;
  if (same(saved, draft)) {
    if (!saved.draft) return library;
    return {
      ...library,
      templates: templates.map((item) =>
        item.id === id
          ? { id: item.id, name: item.name, body: item.body, email: item.email }
          : item,
      ),
    };
  }
  if (saved.draft && same(saved.draft, draft)) return library;
  return {
    ...library,
    templates: templates.map((item) =>
      item.id === id
        ? {
            ...item,
            draft: {
              name: draft.name,
              body: structuredClone(draft.body),
              email: structuredClone(draft.email),
            },
          }
        : item,
    ),
  };
}

const sameDesign = (left: NewsletterDesign, right: NewsletterDesign) =>
  JSON.stringify(comparableDesign(left)) === JSON.stringify(comparableDesign(right));
export function newsletterTemplateHasChanges(
  template: NewsletterDesign & { draft?: NewsletterDesign },
) {
  return !!template.draft && !sameDesign(template, template.draft);
}

function comparableDesign(design: NewsletterDesign) {
  const document = (source: Data) => {
    const copy = structuredClone(source);
    if (copy.root.props) delete (copy.root.props as Record<string, unknown>).id;
    return copy;
  };
  const normalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(normalize);
    if (value !== null && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .filter(
            ([key, value]) =>
              !(
                ["readOnly", "zones"].includes(key) &&
                value !== null &&
                typeof value === "object" &&
                !Object.keys(value).length
              ),
          )
          .map(([key, value]) => [key, normalize(value)]),
      );
    return value;
  };
  return normalize({
    name: design.name,
    body: document(design.body),
    email: document(design.email),
  });
}
export function createPostFromTemplate(
  library: ContentLibrary,
  record: ContentLibrary["records"][number],
  design: NewsletterDesign,
  templateId?: string,
): ContentLibrary {
  if (library.records.length >= 200)
    throw new Error("This local library supports up to 200 posts.");
  if (library.records.some((item) => item.id === record.id))
    throw new Error("A post already uses this ID.");
  const draft = {
    ...structuredClone(record.draft),
    ...postEmailFields(record.draft),
    body: clonePageData(design.body, `${record.id}-body`) as BodyData,
    emailTemplate: newPostEmailLayout(clonePageData(design.email, `${record.id}-email`) as NewsletterData),
    templateId,
    templateName: design.name,
  };
  return { ...library, records: [...library.records, { ...record, draft }] };
}
