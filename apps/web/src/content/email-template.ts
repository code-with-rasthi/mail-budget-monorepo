import type { EmailFooterPublication } from "../puck/newsletter/footer";
import type { NewsletterData } from "../puck/newsletter/model";
import { emailStyle, renderNewsletter } from "../puck/newsletter/render.ts";
import type { ArticleDocument, BodyData } from "./model";
import { postEmailFields } from "./model.ts";
import { withArticleAuthors } from "./authors.ts";
/** Older email starters keep their header/footer; the shared body replaces example story blocks in a copy. */
export function articleEmailTemplate(source: NewsletterData): NewsletterData {
  const copy = structuredClone(source);
  if (copy.content.some((node) => node.type === "EmailArticleBody")) return copy;
  copy.content = [
    ...copy.content.filter((node) => node.type === "EmailHeader"),
    {
      type: "EmailArticleBody",
      props: {
        id: "shared-article-body",
        name: "Newsletter body",
        showTitle: true,
        showMeta: true,
        style: emailStyle({ padding: 24 }),
      },
    },
    ...copy.content.filter((node) => node.type === "EmailFooter"),
  ];
  return copy;
}

/**
 * Templates come with buttons such as "Read the full story" and no link. In a sent email
 * they open the post on the website; a post that isn't on the website goes out without them.
 */
export function linkBlankButtons(body: BodyData, postUrl?: string | null): BodyData {
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value))
      return value.flatMap((item) => {
        if (item?.type !== "BodyButton" || String(item.props?.href ?? "").trim())
          return [visit(item)];
        return postUrl ? [{ ...item, props: { ...item.props, href: postUrl } }] : [];
      });
    if (value && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item)]));
    return value;
  };
  return visit(body) as BodyData;
}

/** The future sender can persist this payload before enqueueing delivery. */
export function prepareArticleEmail(
  article: ArticleDocument,
  template: NewsletterData,
  baseUrl: string,
  createdAt: string,
  { siteUrl, postUrl, ...delivery }: {
    publication?: EmailFooterPublication;
    unsubscribeUrl?: string;
    firstName?: string;
    /** The writer's website, for short links such as /about. */
    siteUrl?: string;
    postUrl?: string | null;
  } = {},
) {
  const emailLayout = articleEmailTemplate(article.emailTemplate ?? template);
  const snapshot = {
    article: structuredClone({ ...withArticleAuthors(article), ...postEmailFields({ ...article, emailTemplate: emailLayout }) }),
    template: emailLayout,
    createdAt,
  };
  const result = renderNewsletter(snapshot.template, {
    article: {
      ...snapshot.article,
      body: linkBlankButtons(snapshot.article.body, postUrl ?? snapshot.article.publicHref),
    },
    baseUrl,
    linkUrl: postUrl ?? siteUrl,
    ...delivery,
  });
  if (result.issues.length) throw new Error(result.issues.map((issue) => issue.message).join(" "));
  return {
    ...snapshot,
    html: result.html,
    subject: result.subject,
    preheader: result.preheader,
  };
}
