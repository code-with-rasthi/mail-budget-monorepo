import { useEffect, useRef, useState } from "react";
import type { WebsiteTemplate } from "@/puck/website/templates/template-model";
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
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(`${template.name} website`),
    [error, setError] = useState("");
  useEffect(() => {
    const previous = document.activeElement,
      element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={styles.pageDialog}
      aria-labelledby="website-template-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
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
        <h2 id="website-template-title">Create a website from {template.name}</h2>
        <p>
          Your current website will be kept in Your websites. This starts an independent copy of the
          template’s default pages, header, footer and article layout.
        </p>
        <label>
          Website name
          <input
            autoFocus
            required
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <p>The original template stays unchanged. Copies are saved in this browser.</p>
        {error && <p role="alert">{error}</p>}
        <div className={styles.dialogActions}>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={!name.trim()}>
            Create website copy
          </button>
        </div>
      </form>
    </dialog>
  );
}
