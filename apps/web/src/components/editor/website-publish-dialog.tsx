"use client";

import { useEffect, useRef, useState } from "react";
import { findWebsiteSampleContent, type SampleItem, type SampleTarget } from "@/content/sample-content";
import { SampleContentDialog } from "@/content/sample-content-dialog";
import type { WebsiteOverview } from "@/dashboard/website-api";
import { api } from "@/lib/api";
import { siteUrl, type ApiPublication } from "@/lib/publication";
import type { Workspace } from "./workspace-model";
import { prepareRemotePublish, publishRemote } from "./workspace-store";
import { EditorIcon } from "./editor-icon";
import styles from "./editor-shell.module.css";

type PublishDetails = { overview: WebsiteOverview; href: string; canPublish: boolean };

export function WebsitePublishDialog({ publicationId, workspace, onGoTo, onClose }: {
  publicationId: string;
  workspace: Workspace;
  /** Closes this window and opens the page of a leftover sample. */
  onGoTo: (target: SampleTarget) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [details, setDetails] = useState<PublishDetails>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [live, setLive] = useState(false);
  const [copied, setCopied] = useState(false);
  const [samples, setSamples] = useState<SampleItem[]>([]);
  const asking = samples.length > 0;

  useEffect(() => {
    // The warning takes this window's place until it is answered.
    if (asking) return;
    const element = dialog.current!;
    const opener = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [asking]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      prepareRemotePublish(),
      api<Pick<ApiPublication, "slug" | "permissions">>(`/publications/${publicationId}`),
    ]).then(([overview, publication]) => {
      if (!cancelled) setDetails({
        overview, href: siteUrl(publication.slug), canPublish: publication.permissions.includes("website.edit"),
      });
    }).catch((failure: unknown) => {
      if (!cancelled) setError(failure instanceof Error ? failure.message : "Could not prepare this website.");
    });
    return () => { cancelled = true; };
  }, [publicationId, attempt]);

  /** Publishing with leftover template content is allowed, but only on purpose. */
  async function publish(anyway = false) {
    if (!details || !details.canPublish || publishing) return;
    const left = anyway ? [] : findWebsiteSampleContent(workspace);
    setSamples(left);
    if (left.length) return;
    setPublishing(true);
    setError("");
    try {
      await publishRemote(details.overview.revision);
      setLive(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The website could not be published.");
    } finally {
      setPublishing(false);
    }
  }
  function refresh() {
    setDetails(undefined);
    setError("");
    setAttempt((current) => current + 1);
  }
  const overview = details?.overview;
  if (asking)
    return (
      <SampleContentDialog website items={samples} onGoTo={onGoTo} onContinue={() => void publish(true)} onClose={onClose} />
    );
  return (
    <dialog
      ref={dialog}
      className={`${styles.pageDialog} ${styles.websitePublishDialog}`}
      aria-labelledby="website-publish-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!publishing) onClose();
      }}
    >
      {live && details ? (
        <>
          <div className={styles.siteLiveIcon}><EditorIcon name="check" size={22} /></div>
          <h2 id="website-publish-title">Your site is live</h2>
          <p>New edits stay in your draft until you publish again.</p>
          <div className={styles.liveSiteLink}>
            <input readOnly aria-label="Live website link" value={details.href}
              onFocus={(event) => event.currentTarget.select()} />
            <button type="button" className={styles.openSectionLibrary} onClick={async () => {
              try {
                await navigator.clipboard.writeText(details.href);
                setCopied(true);
              } catch {
                setError("Select the address above to copy it manually.");
              }
            }}>{copied ? "Copied" : "Copy link"}</button>
          </div>
          {error && <p role="alert">{error}</p>}
          <div className={styles.pageDialogActions}>
            <button type="button" onClick={onClose}>Keep editing</button>
            <a href={details.href} className={styles.pagePrimary} target="_blank" rel="noopener noreferrer">Visit site</a>
          </div>
        </>
      ) : (
        <>
          <h2 id="website-publish-title">Publish your site</h2>
          {details && overview ? (
            <>
              <div className={styles.publishAddress}>
                <EditorIcon name="globe" size={17} />
                <strong>{new URL(details.href).host}</strong>
              </div>
              <p>{overview.hasUnpublishedChanges
                ? `Publish the current draft with ${overview.pages.length} ${overview.pages.length === 1 ? "page" : "pages"} and shared site sections.`
                : "The current draft is already live."}</p>
              {overview.published && <p className={styles.fieldHint}>
                Last published {new Date(overview.published.publishedAt).toLocaleString()}.
              </p>}
              {!details.canPublish && <p>Your role cannot publish this website.</p>}
            </>
          ) : !error && <p role="status">Saving and checking the draft…</p>}
          {error && <p role="alert" className={styles.pageError}>{error}</p>}
          <div className={styles.pageDialogActions}>
            <button type="button" disabled={publishing} onClick={onClose}>Cancel</button>
            {error ? <button type="button" className={styles.pagePrimary} onClick={refresh}>Refresh draft summary</button>
              : <button type="button" className={styles.pagePrimary}
                  disabled={!details?.canPublish || !overview?.hasUnpublishedChanges || publishing}
                  onClick={() => void publish()}>{publishing ? "Publishing…" : "Publish now"}</button>}
          </div>
        </>
      )}
    </dialog>
  );
}
