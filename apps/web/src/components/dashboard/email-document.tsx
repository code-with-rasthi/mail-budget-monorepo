"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BodyData } from "@/content/model";
import { readEmailTemplate, type EmailTemplateSummary } from "@/dashboard/email-templates-api";
import type { Publication } from "@/dashboard/model";
import { api } from "@/lib/api";
import { withHiddenScrollbars } from "@/lib/preview-scrollbars";
import { siteUrl } from "@/lib/publication";
import type { NewsletterData } from "@/puck/newsletter/model";
import { renderNewsletter } from "@/puck/newsletter/render";
import s from "./dashboard.module.css";

export type EmailPreviewChoice = EmailTemplateSummary & { owned: boolean };
export type PreviewSource = { template: EmailPreviewChoice } | { postId: string };

export function EmailDocument({ title, source, publication, cardPreview = false }: {
  title: string;
  source: PreviewSource;
  publication: Publication;
  cardPreview?: boolean;
}) {
  const [preview, setPreview] = useState<{ email: NewsletterData; body: BodyData }>();
  const [problem, setProblem] = useState("");
  const previewFrame = useRef<HTMLIFrameElement>(null);
  const loaded = Boolean(preview) && !problem;
  const template = "template" in source ? source.template : undefined;
  const postId = "postId" in source ? source.postId : undefined;
  const templateId = template?.id;
  const owned = template?.owned;

  useEffect(() => {
    let active = true;
    if (!postId && !templateId) return;
    const request = postId
      ? api<{ emailLayout: NewsletterData | null; body: BodyData }>("/publications/" + publication.id + "/posts/" + postId)
        .then(({ emailLayout, body }) => {
          if (!emailLayout) throw new Error("This post has no email design.");
          return { email: emailLayout, body };
        })
      : readEmailTemplate(templateId!, owned ? publication.id : undefined);
    request.then((value) => { if (active) setPreview(value); })
      .catch((error: Error) => { if (active) setProblem(error.message); });
    return () => { active = false; };
  }, [owned, postId, publication.id, templateId]);

  useLayoutEffect(() => {
    const frame = previewFrame.current;
    const card = frame?.parentElement;
    if (!cardPreview || !frame || !card) return;

    // Keep the iframe wider than the newsletter's mobile breakpoint before scaling it down.
    const fit = () => {
      if (card.clientWidth === 0) return;
      const scale = Math.min(0.85, card.clientWidth / 640);
      frame.style.setProperty("--email-card-preview-scale", String(scale));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(card);
    return () => observer.disconnect();
  }, [cardPreview, loaded]);

  if (problem) return <p className={s.emailPreviewMessage}>{problem}</p>;
  if (!preview) return <p className={s.emailPreviewMessage} role="status">Loading preview…</p>;
  const { html } = renderNewsletter(preview.email, {
    body: preview.body,
    publication,
    baseUrl: window.location.origin,
    linkUrl: siteUrl(publication.slug),
  });
  return (
    <iframe
      ref={previewFrame}
      title={title}
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={withHiddenScrollbars(html)}
    />
  );
}
