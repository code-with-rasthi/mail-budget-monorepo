import type { BodyData } from "./model";
import { renderBody } from "./render";
import styles from "./content.module.css";

export function WebArticleBody({
  data,
  resolveHref,
}: { data: BodyData; resolveHref?: (href: string) => string }) {
  const result = renderBody(data, "web", undefined, undefined, resolveHref);
  return (
    <div className={styles.body}>
      {result.issues.length > 0 && <p role="alert">Some article blocks could not be rendered.</p>}
      <div dangerouslySetInnerHTML={{ __html: result.html }} />
    </div>
  );
}
