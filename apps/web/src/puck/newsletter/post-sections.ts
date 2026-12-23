import type { BlockStyle } from "../../components/editor/mock-data";
import type { NewsletterData, ArticleHeaderField, NewsletterProps } from "./model";
import { emailArticleHeader, emailArticleSections, emailHeaderFieldStyle } from "./article-header.ts";
import { emailStyle } from "./render.ts";
import { widgetNames, type EmailWidgetType } from "./widgets.ts";

type Node = NewsletterData["content"][number];
type Style = Partial<BlockStyle>;

export function emailWidget(type: EmailWidgetType, id: string, style: Style = {}, label?: string): Node {
  return { type, props: {
    id, name: widgetNames[type], ...(label !== undefined ? { label } : {}),
    style: emailStyle({
      background: "transparent", padding: 0, fontSize: 14, lineHeight: 1.4,
      ...(type === "EmailPostTitle" && { fontSize: 32, weight: "Bold" }),
      ...(type === "EmailExcerpt" && { fontSize: 18 }),
      ...(type === "EmailPublicationLogo" && { widthMode: "Fixed", width: 120 }),
      ...style,
    }),
  } };
}

export function emailSection(id: string, name: string, content: Node[], style: Style = {}): Extract<Node, { type: "EmailSection" }> {
  return { type: "EmailSection", props: { id, name, content, style: emailStyle({ padding: 0, background: "transparent", ...style }) } };
}

export function banner(id: string, src: string, alt: string, style: Style = {}): Extract<Node, { type: "EmailImage" }> {
  return { type: "EmailImage", props: {
    id, name: "Banner", src, style: emailStyle({ padding: 0, align: "center", background: "transparent", alt, ...style }),
  } };
}

export function footerSection(props: Partial<NewsletterProps["EmailFooter"]> & { id: string; style: BlockStyle }): Node {
  const { id, style, social = [] } = props;
  const copy = String(props.text ?? "");
  const type: Style = { color: style.color, font: style.font, fontSize: style.fontSize,
    align: style.align, lineHeight: style.lineHeight, weight: style.weight, letterSpacing: style.letterSpacing };
  const gap = { ...type, paddingBottom: 8 };
  const children: Node[] = [];
  const logo = emailWidget("EmailPublicationLogo", id + "-logo", { ...gap, width: style.footerLogoWidth ?? 120 });
  if (!style.footerLogoHidden && social.length && style.align !== "center") {
    children.push({ type: "EmailColumns", props: {
      id: id + "-links", name: "Publication and social links", left: [logo], right: social as Node[],
      columnLayout: { desktop: [45, 55] }, stackOnMobile: true,
      style: emailStyle({ background: "transparent", padding: 0, gap: 12, verticalAlign: "middle" }),
    } });
  } else {
    if (!style.footerLogoHidden) children.push(logo);
    children.push(...social as Node[]);
  }
  children.push(emailWidget("EmailAddress", id + "-address", gap));
  if (copy && !["Your publication · Your address", "The Budgetly Letter\nYour publication address"].includes(copy)) {
    children.push({ type: "EmailText", props: {
      id: id + "-note", name: "Subscription note", text: copy,
      style: emailStyle({ background: "transparent", padding: 0, ...type }),
    } });
  }
  children.push(emailWidget("EmailUnsubscribe", id + "-unsubscribe", { ...type, paddingTop: 12 }, props.unsubscribeLabel || "Unsubscribe"));
  children.push(emailWidget("EmailBrand", id + "-brand", { ...type, paddingTop: 10 }));
  return emailSection(id, "Publication details", children, style);
}

/** Convert a legacy post on editor entry. Welcome emails use their own compatible layout. */
export function postSections(data: NewsletterData): NewsletterData {
  if (data.root.props?.layoutVersion === 2) return data;
  const { header, body } = emailArticleSections(data);
  if (!body) return data;
  const { visibility, styles, image, readOnlinePosition } = emailArticleHeader(data);
  const parent = (header ?? body).props.style;
  const base = (key: ArticleHeaderField) => emailHeaderFieldStyle(key, parent, styles);
  const id = header?.props.id ?? body.props.id + "-intro";
  const intro: Node[] = [];
  if (header && visibility.headerText) intro.push({
    type: "EmailText", props: {
      id: id + "-text", name: "Header text", text: header.props.text,
      style: emailStyle({ ...base("headerText"), padding: 0, paddingLeft: 0, paddingRight: 0,
        paddingTop: 0, paddingBottom: 0, background: "transparent", borderWidth: 0 }),
    },
  });
  for (const [key, type] of [
    ["title", "EmailPostTitle"], ["subtitle", "EmailExcerpt"], ["authors", "EmailAuthors"],
    ["date", "EmailDate"], ["readingTime", "EmailReadingTime"],
  ] as const) {
    if (visibility[key]) intro.push(emailWidget(type, id + "-" + key, { ...base(key), paddingTop: 6 }));
  }
  if (header?.props.masthead) {
    const block = banner(id + "-image", image?.src ?? "", image?.alt ?? "", { ...base("cover"), widthMode: "Fixed" });
    intro.push({ type: "EmailImage", props: { ...block.props, masthead: header.props.masthead } });
  } else if (visibility.cover) {
    const style = { ...base("cover"), widthMode: "Fixed" as const };
    if (image?.src) intro.push(banner(id + "-image", image.src, image.alt, style));
    else if (!image) intro.push(emailWidget("EmailCover", id + "-cover", style));
  }
  if (visibility.readOnline) {
    const link = emailWidget("EmailReadOnline", id + "-link", { ...base("readOnline"), paddingBottom: 6 });
    if (readOnlinePosition === "top") intro.unshift(link);
    else intro.push(link);
  }
  const content: Node[] = [];
  for (const node of data.content) {
    if (node === header) content.push(emailSection(id, "Masthead", intro, parent));
    else if (node.type === "EmailFooter") content.push(footerSection(node.props));
    else if (node.type === "EmailHeader") content.push({ type: "EmailText", props: node.props });
    else if (node === body) {
      if (!header && (content.length || intro.length)) {
        content.splice(0, content.length, emailSection(id, "Masthead", [...content, ...intro]));
      }
      content.push({ ...body, props: { ...body.props, name: "Article Content", showTitle: false, showMeta: false } });
    } else content.push(node);
  }
  const props = { subject: "", preheader: "", ...data.root.props, layoutVersion: 2 as const };
  delete props.articleHeader;
  delete props.articleHeaderStyles;
  delete props.articleHeaderImage;
  delete props.readOnlinePosition;
  return { ...data, root: { ...data.root, props }, content };
}
