import type { EmailFooterPublication } from "../puck/newsletter/footer";
import type { NewsletterData } from "../puck/newsletter/model";
import { emailStyle, renderNewsletter } from "../puck/newsletter/render.ts";
import type { ArticleDocument } from "./model";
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

/** The future sender can persist this payload before enqueueing delivery. */
export function prepareArticleEmail(
  article: ArticleDocument,
  template: NewsletterData,
  baseUrl: string,
  createdAt: string,
  delivery: { publication?: EmailFooterPublication; unsubscribeUrl?: string } = {},
) {
  const snapshot = {
    article: structuredClone(withArticleAuthors(article)),
    template: articleEmailTemplate(article.emailTemplate ?? template),
    createdAt,
  };
  const result = renderNewsletter(snapshot.template, {
    article: snapshot.article,
    baseUrl,
    ...delivery,
  });
  if (result.issues.length) throw new Error(result.issues.map((issue) => issue.message).join(" "));
  return {
    ...snapshot,
    html: result.html,
    subject: article.emailSubject || article.title,
    preheader: article.emailPreheader,
  };
}
