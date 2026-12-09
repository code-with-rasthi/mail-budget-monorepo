import type { BodyData } from "./model";
import { renderBody } from "./render";
import styles from "./content.module.css";

export function WebArticleBody({ data }: { data: BodyData }) {
  const result = renderBody(data, "web");
  return (
    <div className={styles.body}>
      {result.issues.length > 0 && <p role="alert">Some article blocks could not be rendered.</p>}
      <div dangerouslySetInnerHTML={{ __html: result.html }} />
    </div>
  );
}
