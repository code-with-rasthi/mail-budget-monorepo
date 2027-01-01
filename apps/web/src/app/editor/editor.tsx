"use client";

import { useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { EditorLoading } from "@/components/editor/editor-loading";
import { EditorToolsProvider } from "@/components/editor/provide-editor-tools";
import { EditorShell } from "@/components/editor/editor-shell";
import styles from "@/components/editor/editor-shell.module.css";
import { AccountProvider, useAccount } from "@/dashboard/account";
import { readSelectedPublication } from "@/dashboard/selected-publication";
import { localDraftsHref, publicationEditorHref, publicationEditorTarget } from "@/lib/editor-routes";
import "@puckeditor/core/puck.css";

function OpenSelectedPublication() {
  const { publications } = useAccount();
  useEffect(() => {
    const saved = readSelectedPublication();
    const publication = publications.find((item) => item.id === saved) ?? publications[0];
    // The workspace store is scoped to a full page load.
    window.location.replace(publicationEditorHref(publication.id));
  }, [publications]);
  return <EditorLoading />;
}

export function Editor() {
  const query = useSearchParams();
  const target = publicationEditorTarget(query);
  if (target || query.get("local") === "1") {
    return <EditorToolsProvider><EditorShell target={target} /></EditorToolsProvider>;
  }
  return (
    <AccountProvider
      fallback={(status) =>
        status === "loading" ? (
          <EditorLoading />
        ) : (
          <main className={styles.recoveryScreen}>
            <h1>Couldn’t open the editor</h1>
            <p>{status.error}</p>
            <button type="button" onClick={status.retry}>
              Try again
            </button>
            <a href={localDraftsHref}>Local drafts</a>
          </main>
        )
      }
    >
      <OpenSelectedPublication />
    </AccountProvider>
  );
}
