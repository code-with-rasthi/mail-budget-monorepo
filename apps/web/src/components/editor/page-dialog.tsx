"use client";
import { useState } from "react";
import { EditorDialog } from "./editor-dialog";
import { availablePath, slugPath, validatePage, type WebsitePage } from "./workspace-model";
import styles from "./editor-shell.module.css";

export type PageAction = "create" | "rename" | "duplicate" | "delete";
export type PageValues = { name: string; path: string; layout: string };
export function PageDialog({
  action,
  page,
  pages,
  layouts,
  onCommit,
  onClose,
}: {
  action: PageAction;
  page?: WebsitePage;
  pages: WebsitePage[];
  layouts: { id: string; name: string }[];
  onCommit: (values: PageValues) => void;
  onClose: () => void;
}) {
  const initialName =
    action === "duplicate" ? `${page?.name ?? "Page"} copy`.slice(0, 80) : (page?.name ?? "");
  const [name, setName] = useState(initialName);
  const [path, setPath] = useState(
    action === "duplicate"
      ? availablePath(pages, `${page?.path === "/" ? "/home" : page?.path}-copy`)
      : (page?.path ?? "/new-page"),
  );
  const [customPath, setCustomPath] = useState(action !== "create");
  const [layout, setLayout] = useState("");
  const [error, setError] = useState("");
  const deleting = action === "delete";
  const title = {
    create: "Create page",
    rename: "Page details",
    duplicate: "Duplicate page",
    delete: "Delete page",
  }[action];
  return (
    <EditorDialog title={title} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const issue = deleting
            ? null
            : validatePage(pages, name, path, action === "rename" ? page?.id : undefined);
          if (issue) {
            setError(issue);
            return;
          }
          try {
            onCommit({ name, path, layout });
            onClose();
          } catch (failure) {
            setError(
              failure instanceof Error ? failure.message : "This page could not be updated.",
            );
          }
        }}
      >
        {deleting ? (
          <p>
            Delete “{page?.name}” ({page?.path}) and its content? The shared header and footer will
            remain.
          </p>
        ) : (
          <>
            <label>
              Page name
              <input
                required
                maxLength={80}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  if (!customPath) setPath(availablePath(pages, slugPath(event.target.value)));
                  setError("");
                }}
              />
            </label>
            <label>
              Page URL
              <input
                required
                value={path}
                readOnly={action === "rename" && page?.path === "/"}
                onChange={(event) => {
                  setCustomPath(true);
                  setPath(event.target.value);
                  setError("");
                }}
                spellCheck={false}
              />
            </label>
            <p className={styles.pageSettingsHint}>
              {page?.path === "/" && action === "rename"
                ? "The home page always opens at /."
                : "A unique path on your website, such as /about-us."}
            </p>
            {action === "create" && (
              <label>
                Starting layout
                <select required value={layout} onChange={(event) => setLayout(event.target.value)}>
                  <option value="" disabled>Choose a page template</option>
                  {layouts.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <p className={styles.pageSettingsHint}>
              Header and footer are shared across pages. Add a menu link separately when you’re
              ready.
            </p>
          </>
        )}
        {error && (
          <p role="alert" className={styles.pageError}>
            {error}
          </p>
        )}
        <div className={styles.pageDialogActions}>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={deleting ? styles.pageDanger : styles.pagePrimary}
            disabled={action === "create" && !layout}>
            {title === "Page details" ? "Save details" : title}
          </button>
        </div>
      </form>
    </EditorDialog>
  );
}
