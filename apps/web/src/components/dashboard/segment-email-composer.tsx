"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { articlePreviewRecord } from "@/content/fixtures";
import { readEmailTemplate, type EmailTemplateSummary } from "@/dashboard/email-templates-api";
import { createPost, newPostTemplates, postEditorHref } from "@/dashboard/posts-api";
import { segmentEmailDraft } from "@/dashboard/segment-email-draft";
import type { Segment } from "@/dashboard/segments-api";
import { EMAIL_PREHEADER_LIMIT, EMAIL_SUBJECT_LIMIT } from "@/puck/newsletter/email-envelope";
import { renderNewsletter } from "@/puck/newsletter/render";
import { EmailTemplateThumbnail } from "./email-template-thumbnail";
import { Icon } from "./icon";
import { errorMessage, SegmentProblem, useLoad } from "./segment-shared";
import { Button, Field, Modal } from "./ui";
import css from "./segment-email.module.css";
import s from "./dashboard.module.css";

const thumbnailWidth = 640;

const categories = { all: "All templates", catalog: "Starter templates", mine: "My templates" } as const;
type Category = keyof typeof categories;
type TemplateChoice = EmailTemplateSummary & { owned?: boolean };

function DraftTemplate({
  template,
  publicationId,
  publicationName,
  selected,
  choose,
}: {
  template: TemplateChoice;
  publicationId: string;
  publicationName: string;
  selected: boolean;
  choose: () => void;
}) {
  const element = useRef<HTMLButtonElement>(null);
  const thumbnail = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [scale, setScale] = useState(0.22);
  useEffect(() => {
    if (!element.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      setVisible(true);
    }, { rootMargin: "100px" });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible || !thumbnail.current) return;
    const observer = new ResizeObserver(([entry]) => setScale(entry.contentRect.width / thumbnailWidth));
    observer.observe(thumbnail.current);
    return () => observer.disconnect();
  }, [visible]);
  const load = useCallback(
    () => visible ? readEmailTemplate(template.id, template.owned ? publicationId : undefined) : Promise.resolve(null),
    [template.id, template.owned, publicationId, visible],
  );
  const design = useLoad(load);
  const html = design.data && renderNewsletter(design.data.email, {
    article: { ...articlePreviewRecord.draft, title: template.name, body: design.data.body },
    templatePreview: true,
    baseUrl: window.location.origin,
    publication: { name: publicationName },
  }).html.replace(
    "</head>",
    `<style>html,body{width:${thumbnailWidth}px!important;max-width:${thumbnailWidth}px!important;margin:0!important}</style></head>`,
  );

  return (
    <button type="button" ref={element} className={css.templateChoice} aria-pressed={selected} onClick={choose}>
      <span ref={thumbnail} className={css.templateThumbnail}
        style={{ "--template-scale": scale } as CSSProperties}>
        {html ? (
          <EmailTemplateThumbnail name={template.name} html={html} />
        ) : <span className={css.templatePlaceholder}><Icon name="template" size={30} /></span>}
      </span>
      <span className={css.templateLabel}>
        {template.name}
        {selected && <Icon name="check" size={14} />}
      </span>
    </button>
  );
}

export function SegmentEmailComposer({
  publicationId,
  publicationName,
  segment,
  close,
  back,
}: {
  publicationId: string;
  publicationName: string;
  segment: Pick<Segment, "id" | "name">;
  close: () => void;
  back: () => void;
}) {
  const [subject, setSubject] = useState("");
  const [preheader, setPreheader] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [gallery, setGallery] = useState(false);
  const [category, setCategory] = useState<Category>("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(() => newPostTemplates(publicationId), [publicationId]);
  const templates = useLoad(load);
  const starter = templates.data ? [...templates.data.catalog, ...(templates.data.blank ? [templates.data.blank] : [])] : [];
  const mine = templates.data?.mine.map((template) => ({ ...template, owned: true })) ?? [];
  const all: TemplateChoice[] = [...starter, ...mine];
  const picked: TemplateChoice | undefined = all.find(({ id }) => id === (templateId || templates.data?.selected?.id))
    ?? starter[0] ?? mine[0];
  const featured = all.slice(0, 4);
  const choices = gallery
    ? category === "catalog" ? starter : category === "mine" ? mine : all
    : picked && !featured.some(({ id }) => id === picked.id) ? [picked, ...featured.slice(0, 3)] : featured;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = subject.trim();
    const excerpt = preheader.trim();
    if (!picked || !title || busy || gallery) return;
    setError("");
    setBusy(true);
    try {
      const design = await readEmailTemplate(picked.id, picked.owned ? publicationId : undefined);
      const post = await createPost(publicationId, segmentEmailDraft({
        subject: title,
        preheader: excerpt,
        templateId: picked.id,
        segmentId: segment.id,
        email: design.email,
      }));
      window.location.assign(postEditorHref(publicationId, post.id));
    } catch (reason) {
      setError(errorMessage(reason));
      setBusy(false);
    }
  }

  return (
    <Modal title={gallery ? "Choose an email template" : `New email to ${segment.name}`}
      wide className={css.composerModal} onClose={() => {
        if (busy) return;
        if (gallery) setGallery(false);
        else close();
      }}
    >
      <form className={css.composer} onSubmit={(event) => void submit(event)}>
        {!gallery ? (
          <fieldset className={css.composerFields} disabled={busy}>
            <Field label="Subject">
              <input required maxLength={EMAIL_SUBJECT_LIMIT} value={subject} onChange={(event) => setSubject(event.target.value)}
                placeholder="Write a subject line" />
            </Field>
            <Field label="Preview text">
              <input maxLength={EMAIL_PREHEADER_LIMIT} value={preheader} onChange={(event) => setPreheader(event.target.value)}
                placeholder="Add a line readers will see in their inbox" />
            </Field>
          </fieldset>
        ) : (
          <fieldset className={css.galleryTabs}>
            <legend className={css.srOnly}>Template category</legend>
            {(Object.keys(categories) as Category[]).map((item) => (
              <label key={item}>
                <input type="radio" name="segment-template-category" value={item} checked={category === item}
                  onChange={() => setCategory(item)} />
                <span>{categories[item]}</span>
              </label>
            ))}
          </fieldset>
        )}
        {!gallery && (
          <div className={css.templateHeading}>
            <h3>Email template</h3>
            <Button variant="ghost" disabled={busy || !all.length} onClick={() => setGallery(true)}>
              See all <Icon name="arrow" size={14} />
            </Button>
          </div>
        )}
        <SegmentProblem error={templates.error} retry={templates.refresh} />
        {!templates.data && !templates.error && <p role="status">Loading templates…</p>}
        {templates.data && !choices.length && <p>No templates in this category.</p>}
        {choices.length > 0 && (
          <fieldset className={css.templateChoices} disabled={busy}>
            <legend className={css.srOnly}>Select a template</legend>
            {choices.map((template) => (
              <DraftTemplate key={template.id} template={template} publicationId={publicationId}
                publicationName={publicationName} selected={template.id === picked?.id}
                choose={() => setTemplateId(template.id)} />
            ))}
          </fieldset>
        )}
        <SegmentProblem error={error} />
        <div className={s.formActions}>
          <Button disabled={busy} onClick={gallery ? () => setGallery(false) : back}>Back</Button>
          {gallery ? (
            <Button key="choose-template" type="button" variant="primary"
              disabled={!choices.some(({ id }) => id === picked?.id)}
              onClick={(event) => {
                event.preventDefault();
                setGallery(false);
              }}>Use template</Button>
          ) : (
            <Button key="create-draft" type="submit" variant="primary" disabled={busy || !subject.trim() || !picked}>
              {busy ? "Opening editor…" : "Continue to editor"}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  );
}
