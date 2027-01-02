import { useState } from "react";
import type { WebsiteTemplate } from "@/puck/website/templates/template-model";
import { EditorDialog } from "./editor-dialog";
import styles from "./editor-shell.module.css";

export function WebsiteTemplateDialog({
  template,
  onCreate,
  onClose,
}: {
  template: WebsiteTemplate;
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(`${template.name} website`),
    [error, setError] = useState("");
  return (
    <EditorDialog title={`Create a website from ${template.name}`} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          try {
            onCreate(name.trim());
            onClose();
          } catch (failure) {
            setError(
              failure instanceof Error ? failure.message : "The website copy could not be created.",
            );
          }
        }}
      >
        <p>
          Your current website will be kept in Your websites. This starts an independent copy of the
          template’s default pages, header, footer and article layout.
        </p>
        <label>
          Website name
          <input
            required
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <p>The original template stays unchanged. Copies are saved in this browser.</p>
        {error && <p role="alert">{error}</p>}
        <div className={styles.pageDialogActions}>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={styles.pagePrimary} disabled={!name.trim()}>
            Create website copy
          </button>
        </div>
      </form>
    </EditorDialog>
  );
}
