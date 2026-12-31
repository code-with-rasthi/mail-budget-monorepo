"use client";
import type { SampleItem, SampleTarget } from "./sample-content";
import { EditorDialog } from "../components/editor/editor-dialog";
import shell from "../components/editor/editor-shell.module.css";
import styles from "./sample-content-dialog.module.css";

/** A website lists up to this many items at once. More than that starts with the pages and their counts. */
const SHORT_LIST = 12;

/** Shown before publishing or emailing a post, or publishing a website, that still holds a template's sample content. */
export function SampleContentDialog({
  items, emails = false, website = false, onGoTo, onContinue, onClose,
}: {
  items: SampleItem[];
  /** Whether the post is about to be emailed, or only goes on the website. */
  emails?: boolean;
  /** Whether the items are from a whole website instead of one post. */
  website?: boolean;
  onGoTo: (target: SampleTarget) => void;
  onContinue: () => void;
  onClose: () => void;
}) {
  const areas = [...new Set(items.map(({ area }) => area))];
  const folded = website && items.length > SHORT_LIST;
  return (
    <EditorDialog
      className={styles.dialog}
      title={`This ${website ? "website" : "post"} still has sample content`}
      subtitle={<>
        {emails ? "Your subscribers" : "Your website’s readers"} will see{" "}
        {items.length === 1 ? "this part" : `these ${items.length} parts`} of the template as{" "}
        {items.length === 1 ? "it is" : "they are"}.{" "}
        {folded ? "Open a page below, then choose a part to go to it." : "Choose one to go to it."}
      </>}
      onClose={onClose}
    >
      <div className={styles.areas}>
        {areas.map((area) => {
          const inArea = items.filter((item) => item.area === area);
          const list = (
            <ul>
              {inArea.map((item, index) => (
                <li key={index}>
                  <button type="button" onClick={() => onGoTo(item.target)}>
                    <strong>{item.label}</strong>
                    {item.text && <span>{item.text}</span>}
                  </button>
                </li>
              ))}
            </ul>
          );
          return website ? (
            <details key={area} open={!folded}>
              <summary>{area} ({inArea.length})</summary>
              {list}
            </details>
          ) : (
            <section key={area} aria-label={area}>
              <h3>{area}</h3>
              {list}
            </section>
          );
        })}
      </div>
      <footer className={shell.pageDialogActions}>
        <button type="button" onClick={onContinue}>
          {emails ? "Continue to Send" : "Publish anyway"}
        </button>
        <button type="button" className={shell.pagePrimary} onClick={onClose}>Keep editing</button>
      </footer>
    </EditorDialog>
  );
}
