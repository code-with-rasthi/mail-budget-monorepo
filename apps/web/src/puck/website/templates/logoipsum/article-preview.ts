import { createDemoArticleDataset, type DemoArticle } from "../../../../content/demo/articles.ts";
import { logoipsumNewsletterTemplate } from "../../../../content/logoipsum-newsletter.ts";
import { logoipsumAssets } from "./assets.ts";

export const logoipsumPreviewPublicationId = "logoipsum-preview";
export const logoipsumArticlePreviewPath = "/templates/logoipsum/articles/";
const sampleSlug = "demo-art-of-seeing-differently";
export const logoipsumDemoArticles = createDemoArticleDataset(logoipsumPreviewPublicationId)
  .articles.filter((article) => article.status === "published")
  .map((article) => article.slug !== sampleSlug ? article : {
    ...article,
    body: logoipsumNewsletterTemplate.body,
    publicHref: logoipsumArticlePreviewPath + article.slug,
    image: logoipsumAssets.sampleRailway,
    imageAlt: "Railway tracks leading into sunlit mist",
    imageWidth: 738,
    imageHeight: 370,
    emailSubject: logoipsumNewsletterTemplate.email.root.props?.subject ?? article.emailSubject,
    emailPreheader: logoipsumNewsletterTemplate.email.root.props?.preheader ?? article.emailPreheader,
    emailTemplate: logoipsumNewsletterTemplate.email,
    templateId: `default:${logoipsumNewsletterTemplate.id}`,
    templateName: logoipsumNewsletterTemplate.name,
  });
export const logoipsumSampleIssue = findLogoipsumDemoArticle(sampleSlug);

export function logoipsumDemoArticleHref(article: Pick<DemoArticle, "slug">) {
  return logoipsumArticlePreviewPath + article.slug;
}

export function findLogoipsumDemoArticle(slug: string) {
  return logoipsumDemoArticles.find((article) => article.slug === slug);
}
