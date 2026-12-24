"use client";

import type { BodyData } from "./model";
import { renderBody } from "./render";
import { useSiteAppearance } from "../puck/website/environment";
import { useEmailAppearance } from "../puck/newsletter/email-appearance-context";
import styles from "./content.module.css";

export type ArticleBodyLayout = "standard" | "section-rail";

type BodyBlocks = BodyData["content"];

function storySections(blocks: BodyBlocks) {
  const sections: { heading?: BodyBlocks[number]; blocks: BodyBlocks }[] = [{ blocks: [] }];
  for (const block of blocks) {
    if (block.type === "BodyHeading") sections.push({ heading: block, blocks: [] });
    else sections[sections.length - 1].blocks.push(block);
  }
  return sections.filter(({ heading, blocks }) => heading || blocks.length);
}

export function WebArticleBody({
  data,
  resolveHref,
  target = "web",
  layout = "standard",
}: {
  data: BodyData;
  resolveHref?: (href: string) => string;
  target?: "web" | "email";
  layout?: ArticleBodyLayout;
}) {
  const websiteAppearance = useSiteAppearance();
  const emailAppearance = useEmailAppearance();
  if (target === "web" && layout === "section-rail" && Array.isArray(data.content)) {
    const renderBlocks = (content: BodyBlocks) =>
      renderBody({ ...data, content }, "web", undefined, undefined, resolveHref, false, undefined, { websiteAppearance });
    const sections = storySections(data.content).map(({ heading, blocks }) => ({
      id: (heading ?? blocks[0]).props.id,
      title: heading && renderBlocks([heading]),
      body: renderBlocks(blocks),
    }));
    return (
      <div className={`${styles.body} ${styles.storyRail}`}>
        {sections.some(({ title, body }) => title?.issues.length || body.issues.length) && (
          <p role="alert">Some article blocks could not be rendered.</p>
        )}
        {sections.map(({ id, title, body }) => (
          <div className={styles.storySection} key={id}>
            {title && (
              <div
                className={styles.storyHeading}
                dangerouslySetInnerHTML={{ __html: title.html }}
              />
            )}
            <div className={styles.storyText} dangerouslySetInnerHTML={{ __html: body.html }} />
          </div>
        ))}
      </div>
    );
  }
  const result = renderBody(data, target, undefined, undefined, resolveHref, target === "email", undefined, { websiteAppearance, emailAppearance });
  return (
    <div className={styles.body}>
      {result.issues.length > 0 && <p role="alert">Some article blocks could not be rendered.</p>}
      <div dangerouslySetInnerHTML={{ __html: result.html }} />
    </div>
  );
}
