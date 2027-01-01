import type { DemoArticle } from "@/content/demo/articles";
import { escapeContent } from "@/content/render";
import { defaultBodyStyle } from "@/content/model";
import { formaAssets } from "./assets";

export function formaPreviewArticle(article: DemoArticle): DemoArticle {
  const images = [
    { src: article.image, alt: article.imageAlt },
    { src: formaAssets.magazine, alt: "An open magazine beside flowers" },
  ];
  let headingCount = 0;
  const content = article.body.content.flatMap<DemoArticle["body"]["content"][number]>((block) => {
    if (block.type === "BodyImage" || block.props.id === `${article.id}-intro`) return [];
    if (block.type !== "BodyHeading") return [block];
    const image = images[headingCount++];
    const heading =
      headingCount === 1
        ? { ...block, props: { ...block.props, html: escapeContent(article.subtitle) } }
        : block;
    if (!image) return [heading];
    return [
      heading,
      {
        type: "BodyImage" as const,
        props: {
          id: `${block.props.id}-photo`,
          name: image.alt,
          ...image,
          style: { ...defaultBodyStyle, padding: 0, radius: 3 },
        },
      },
    ];
  });
  return { ...article, body: { ...article.body, content } };
}
