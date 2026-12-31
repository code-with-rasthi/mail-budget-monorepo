"use client";
import { useState } from "react";
import type { NewsletterDesign, SavedNewsletterTemplate } from "./model";
import { defaultNewsletterTemplates } from "./template-defaults";
import { blankNewsletterDesign, newsletterTemplateHasChanges } from "./templates";
import { EditorDialog } from "../components/editor/editor-dialog";
import shell from "../components/editor/editor-shell.module.css";
import styles from "./newsletter-editor.module.css";

export function NewsletterTemplateLibrary({
  templates,
  onUse,
  onEdit,
  onPreview,
  disabled = false,
  compact = false,
}: {
  templates: SavedNewsletterTemplate[];
  onUse: (design: NewsletterDesign, id?: string) => void;
  onEdit: (template: SavedNewsletterTemplate) => void;
  onPreview: (design: NewsletterDesign, id: string) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const [tab, setTab] = useState<"default" | "mine">("default");
  const [search, setSearch] = useState("");
  const items = (tab === "default" ? defaultNewsletterTemplates : templates).filter((item) =>
    item.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <div className={compact ? styles.compactLibrary : styles.library}>
      <h2>Newsletter templates</h2>
      <p>Choose a starting point. Each post gets its own copy.</p>
      <div className={styles.libraryTabs} role="tablist" aria-label="Newsletter template source">
        <button role="tab" aria-selected={tab === "default"} onClick={() => setTab("default")}>
          Default templates
        </button>
        <button role="tab" aria-selected={tab === "mine"} onClick={() => setTab("mine")}>
          My templates
        </button>
      </div>
      <input
        className={shell.searchInput}
        aria-label="Search newsletter templates"
        placeholder="Search templates…"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <div className={styles.templateGrid}>
        {items.map((item) => (
          <article className={styles.templateCard} key={item.id}>
            <button
              className={styles.templateThumb}
              aria-label={`Preview ${item.name}`}
              onClick={() => onPreview(item, item.id)}
            >
              <span
                style={{
                  color: String(
                    item.email.content.find((node) => node.type === "EmailHeader")?.props.style.color ??
                    item.email.content.find((node) => node.type === "EmailArticleBody")?.props.style.color ??
                    "#FF704B",
                  ),
                }}
              >
                YOUR NEWSLETTER
              </span>
              <strong>{item.name}</strong>
              <i />
              <i />
              <i />
              <div>
                <b />
                <b />
              </div>
              <i />
            </button>
            <h3>{item.name}</h3>
            {newsletterTemplateHasChanges(item) && <small>Draft changes</small>}
            <div className={styles.cardActions}>
              <button disabled={disabled} onClick={() => onUse(item, item.id)}>
                Use template
              </button>
              <button disabled={disabled} onClick={() => onEdit(item)}>
                {" "}
                {tab === "default" ? "Customize" : "Edit"}
              </button>
            </div>
          </article>
        ))}
      </div>
      {!items.length && (
        <p className={styles.emptyLibrary}>
          {tab === "mine"
            ? "Save a post as a template to build your library."
            : "No matching templates."}
        </p>
      )}
    </div>
  );
}
export function NewsletterStartDialog({
  templates,
  onUse,
  onEdit,
  onPreview,
  onClose,
  disabled,
}: {
  templates: SavedNewsletterTemplate[];
  onUse: (design: NewsletterDesign, id?: string) => void;
  onEdit: (template: SavedNewsletterTemplate) => void;
  onPreview: (design: NewsletterDesign, id: string) => void;
  onClose: () => void;
  disabled: boolean;
}) {
  return (
    <EditorDialog title="Create a post" className={styles.startDialog} onClose={onClose}>
      <button className={styles.startBlank} type="button" disabled={disabled} onClick={() => onUse(blankNewsletterDesign())}>
        ＋ Start from scratch
      </button>
      <NewsletterTemplateLibrary
        templates={templates}
        onUse={onUse}
        onEdit={onEdit}
        onPreview={onPreview}
        disabled={disabled}
      />
    </EditorDialog>
  );
}
export function TemplateNameDialog({
  initialName,
  onSave,
  onClose,
}: {
  initialName: string;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName.slice(0, 80));
  const [error, setError] = useState("");
  return (
    <EditorDialog title="Save as template" subtitle="Save this content and email layout to My templates." onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          try {
            onSave(name);
          } catch (error) {
            setError(error instanceof Error ? error.message : "Template could not be saved.");
          }
        }}
      >
        <label>
          Template name
          <input
            value={name}
            maxLength={80}
            required
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {error && (
          <p className={shell.pageError} role="alert">
            {error}
          </p>
        )}
        <div className={shell.pageDialogActions}>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className={shell.pagePrimary} type="submit">
            Save template
          </button>
        </div>
      </form>
    </EditorDialog>
  );
}
