import type { ReactNode } from "react";
import { isDemoArticle, type DemoArticle } from "@/content/demo/articles";
import type { ArticleDocument } from "@/content/model";
import { templatePreviewHref } from "@/lib/template-preview-path";
import { publishedDemoArticles } from "../article-source";
import type { WebsiteTemplate } from "./template-model";
import { TemplatePreviewView } from "./preview-view";

type Page = { id: string; name: string; path: string };
type Destination = { page: Page; article?: never } | { article: ArticleDocument; page?: never };
type Preview = {
  name: string;
  pages: Page[];
  articles: ArticleDocument[];
  render: (destination: Destination) => ReactNode;
};

function standardPreview(
  template: WebsiteTemplate,
  {
    articles = publishedDemoArticles,
    prepareArticle,
    preparePage,
  }: {
    articles?: ArticleDocument[];
    prepareArticle?: (article: DemoArticle) => DemoArticle;
    preparePage?: (data: WebsiteTemplate["articleTemplate"]) => WebsiteTemplate["articleTemplate"];
  } = {},
): Preview {
  const { name, previewHref: base, parts, pages } = template;
  const links = pages.map(({ id, name, path }) => ({
    id,
    name,
    path: templatePreviewHref(base, path),
  }));
  return {
    name,
    pages,
    articles,
    render: ({ page, article }) => {
      const data = article
        ? template.articleTemplate
        : pages.find(({ id }) => id === page?.id)?.data;
      if (!data) return null;
      const path = article ? `/articles/${article.slug}` : page.path;
      return (
        <TemplatePreviewView
          name={name}
          base={base}
          path={path}
          pages={links}
          parts={parts}
          data={preparePage ? preparePage(data) : data}
          article={
            article && prepareArticle && isDemoArticle(article) ? prepareArticle(article) : article
          }
        />
      );
    },
  };
}

// Browse one design without importing the editor's complete template registry.
const previews: Record<string, () => Promise<Preview>> = {
  async avenue() {
    const { avenueTemplate } = await import("./avenue/template");
    return standardPreview(avenueTemplate);
  },
  async "daily-edit"() {
    const { dailyEditTemplate } = await import("./daily-edit/template");
    const { dailyEditNewsletterTemplate } = await import("@/content/daily-edit-newsletter");
    return standardPreview(dailyEditTemplate, {
      prepareArticle: (article) => ({
        ...article, publicHref: `${dailyEditTemplate.previewHref}/articles/${article.slug}`,
        emailTemplate: dailyEditNewsletterTemplate.email,
      }),
    });
  },
  async aera() {
    const { aeraTemplate } = await import("./aera/template");
    return standardPreview(aeraTemplate);
  },
  async veeera() {
    const { veeeraTemplate } = await import("./veeera/template");
    return standardPreview(veeeraTemplate);
  },
  async journia() {
    const { journiaTemplate } = await import("./journia/template");
    return standardPreview(journiaTemplate);
  },
  async noma() {
    const { nomaTemplate } = await import("./noma/template");
    return standardPreview(nomaTemplate);
  },
  async forma() {
    const { formaTemplate } = await import("./forma/template");
    const { formaPreviewArticle } = await import("./forma/preview-article");
    return standardPreview(formaTemplate, { prepareArticle: formaPreviewArticle });
  },
  async logoipsum() {
    const { logoipsumTemplate } = await import("./logoipsum/template");
    const { logoipsumDemoArticles } = await import("./logoipsum/article-preview");
    return standardPreview(logoipsumTemplate, { articles: logoipsumDemoArticles });
  },
  async cloudline() {
    const { cloudlineTemplate } = await import("./cloudline/template");
    const { cloudlineHero } = await import("./cloudline/document");
    const { preparePreviewDocument } = await import("./cloudline/navigation");
    const { cloudlinePreviewArticles } = await import("./cloudline/preview-articles");
    const pages = cloudlineTemplate.pages.map((page) =>
      page.path !== "/"
        ? page
        : {
            ...page,
            data: {
              ...page.data,
              root: {
                props: {
                  ...page.data.root.props,
                  background: cloudlineHero.props.style.background,
                },
              },
            },
          },
    );
    return standardPreview(
      {
        ...cloudlineTemplate,
        pages,
        parts: {
          header: preparePreviewDocument(cloudlineTemplate.parts.header),
          footer: preparePreviewDocument(cloudlineTemplate.parts.footer),
        },
      },
      { articles: cloudlinePreviewArticles, preparePage: preparePreviewDocument },
    );
  },
};

export async function templatePreviewParams() {
  return (
    await Promise.all(
      Object.entries(previews).map(async ([template, load]) => {
        const { pages, articles } = await load();
        return [
          ...pages.map(({ path }) => ({ template, path: path.split("/").filter(Boolean) })),
          ...articles.map(({ slug }) => ({ template, path: ["articles", slug] })),
        ];
      }),
    )
  ).flat();
}

export async function resolveTemplatePreview(template: string, path: string[] = []) {
  if (!Object.hasOwn(previews, template)) return;
  const { name, pages, articles, render } = await previews[template]();
  if (path.length === 2 && path[0] === "articles") {
    const article = articles.find(({ slug }) => slug === path[1]);
    if (article)
      return {
        name,
        title: article.title,
        description: article.excerpt,
        content: render({ article }),
      };
    return;
  }
  const page = pages.find((entry) => entry.path === `/${path.join("/")}`);
  if (page) return { name, title: page.name, description: undefined, content: render({ page }) };
}
