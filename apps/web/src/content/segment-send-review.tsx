"use client";

import { useCallback, useState } from "react";
import { CampaignAudiencePicker } from "@/components/dashboard/campaign-audience";
import { Icon } from "@/components/dashboard/icon";
import { errorMessage, number, SegmentProblem, useLoad } from "@/components/dashboard/segment-shared";
import { Button, Modal } from "@/components/dashboard/ui";
import { listAudienceSegments, previewCampaignAudience } from "@/dashboard/posts-api";
import { useSegmentsApi } from "@/dashboard/segment-source";
import { renderNewsletter } from "@/puck/newsletter/render";
import segmentStyles from "@/components/dashboard/segments.module.css";
import styles from "./newsletter-editor.module.css";
import type { ArticleDocument, NewsletterDesign } from "./model";
import { saveRemoteCampaignAudience, type RemotePost } from "./store";

export function SegmentSendReview({ article, design, remote, close, preview, confirm }: {
  article: ArticleDocument;
  design: NewsletterDesign;
  remote: RemotePost;
  close: () => void;
  preview: () => void;
  confirm: () => Promise<void>;
}) {
  const { publicationId, campaignAudience } = remote;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => ({
    ...(await previewCampaignAudience(publicationId, campaignAudience)),
    audience: campaignAudience,
  }), [campaignAudience, publicationId]);
  const loadNames = useCallback(() => listAudienceSegments(publicationId), [publicationId]);
  const count = useLoad(load);
  const options = useLoad(loadNames);
  const recipients = count.data?.audience === campaignAudience ? count.data.count : undefined;
  const names = campaignAudience.emailIncludeSegments.map((id) => options.data?.find((item) => item.id === id)?.name);
  const audience = names.length ? names.filter(Boolean).join(", ") || "Selected segments" : {
    EVERYONE: "Everyone", FREE: "Free readers", PAID: "Paid readers",
  }[campaignAudience.audience];
  const [checks] = useState(() => {
    const { html, issues } = renderNewsletter(design.email, {
      article,
      body: design.body,
      baseUrl: window.location.origin,
      publication: remote.emailPublication,
    });
    const markup = document.createElement("template");
    markup.innerHTML = html;
    const links = markup.content.querySelectorAll("a[href]").length;
    const missingAlt = [...markup.content.querySelectorAll("img")].filter((image) => !image.alt.trim()).length;
    return { links, missingAlt, issues };
  });
  const subject = article.emailSubject.trim() || article.title.trim();
  const preheader = article.emailPreheader.trim();

  async function send() {
    if (!useSegmentsApi || busy || !recipients || !subject || checks.issues.length) return;
    setBusy(true);
    setError("");
    try {
      await confirm();
      close();
    } catch (reason) {
      setError(errorMessage(reason));
      setBusy(false);
    }
  }

  return (
    <Modal title={editing ? "Change who gets it" : "Ready to send"} className={segmentStyles.segmentModal}
      onClose={() => { if (!busy) close(); }}>
      {editing ? (
        <div className={styles.sendReview}>
          <CampaignAudiencePicker
            publicationId={publicationId}
            initial={campaignAudience}
            onSave={async (selection, updateTier, previous) => {
              await saveRemoteCampaignAudience(selection, updateTier, previous);
              setEditing(false);
            }}
          />
          <div className={styles.sendReviewActions}><Button onClick={() => setEditing(false)}>Back</Button></div>
        </div>
      ) : (
        <div className={styles.sendReview}>
          <p>{useSegmentsApi ? "Review the email and its audience before sending." : "Review this draft and its sample audience. Email delivery isn’t connected."}</p>
          <ul className={styles.sendChecks}>
            <ReviewCheck ok={!checks.issues.length} title={`${number(checks.links)} ${checks.links === 1 ? "link" : "links"} in this email`}>
              {checks.issues[0]?.message ?? "Review destinations in the email preview."}
            </ReviewCheck>
            <ReviewCheck ok={!!subject && !!preheader} title={subject && preheader ? "Subject and preview text are set" : "Review your subject and preview text"}>
              {subject || "Add a subject before sending."}
            </ReviewCheck>
            <ReviewCheck ok={checks.missingAlt === 0} title={checks.missingAlt ? `${checks.missingAlt} ${checks.missingAlt === 1 ? "image needs" : "images need"} alt text` : "Images have alt text"}>
              Helps readers who cannot see images.
            </ReviewCheck>
          </ul>
          <div className={styles.sendReviewFields}>
            <div>
              <span>Who gets it</span>
              <Button disabled={busy} onClick={() => setEditing(true)} aria-label="Change who gets it">
                {audience}{recipients !== undefined && `, ${number(recipients)} ${recipients === 1 ? "reader" : "readers"}`}
                <Icon name="down" size={14} />
              </Button>
            </div>
            <div>
              <span>Post to</span>
              <p>{article.publishOnWeb ? "Website and email" : "Email only"}</p>
            </div>
          </div>
          {recipients === undefined && !count.error && <p role="status">Counting readers…</p>}
          <SegmentProblem error={count.error} retry={count.refresh} />
          <SegmentProblem error={error} />
          <div className={styles.sendReviewActions}>
            <Button disabled={busy} onClick={() => { close(); preview(); }}>Preview email</Button>
            {useSegmentsApi ? (
              <Button variant="primary" disabled={busy || !recipients || !subject || !!checks.issues.length} onClick={() => void send()}>
                {busy ? "Sending…" : recipients ? `Send to ${number(recipients)} ${recipients === 1 ? "reader" : "readers"}` : "Send email"}
              </Button>
            ) : <Button variant="primary" onClick={close}>Done</Button>}
          </div>
        </div>
      )}
    </Modal>
  );
}

function ReviewCheck({ ok, title, children }: { ok: boolean; title: string; children: string }) {
  return (
    <li data-ok={ok}>
      <span className={styles.sendCheckIcon} aria-hidden="true"><Icon name={ok ? "check" : "info"} size={15} /></span>
      <span><strong>{title}</strong><small>{children}</small></span>
    </li>
  );
}
