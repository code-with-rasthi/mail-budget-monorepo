"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { articlePreviewRecord } from "@/content/fixtures";
import { readEmailTemplate, type EmailTemplateSummary } from "@/dashboard/email-templates-api";
import { createPost, newPostTemplates, postEditorHref } from "@/dashboard/posts-api";
import { readerCount, segmentAudience } from "@/dashboard/campaign-audience-model";
import { useSegmentsApi } from "@/dashboard/segment-source";
import { segmentEmailDraft } from "@/dashboard/segment-email-draft";
import type { Segment } from "@/dashboard/segments-api";
import { EMAIL_PREHEADER_LIMIT, EMAIL_SUBJECT_LIMIT } from "@/puck/newsletter/email-envelope";
import { renderNewsletter } from "@/puck/newsletter/render";
import { useCampaignAudiencePreview } from "./campaign-audience";
import { EmailTemplateThumbnail } from "./email-template-thumbnail";
import { Icon } from "./icon";
import { errorMessage, SegmentProblem, useLoad } from "./segment-shared";
import { Button, Field, Modal } from "./ui";
import css from "./segment-email.module.css";
import s from "./dashboard.module.css";

const thumbnailWidth = 640;

const categories = { catalog: "Publinn templates", mine: "My templates" } as const;
type Category = keyof typeof categories;

function DraftTemplate({
  template,
  read,
  publicationName,
  lastUsed,
  selected,
  choose,
}: {
  template: EmailTemplateSummary;
  read: typeof readEmailTemplate;
  publicationName: string;
  lastUsed: boolean;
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
    () => visible ? read(template.id) : Promise.resolve(null),
    [template.id, read, visible],
  );
  const design = useLoad(load);
  const html = useMemo(() => design.data && renderNewsletter(design.data.email, {
    article: { ...articlePreviewRecord.draft, title: template.name, body: design.data.body },
    templatePreview: true,
    baseUrl: window.location.origin,
    publication: { name: publicationName },
  }).html.replace(
    "</head>",
    `<style>html,body{width:${thumbnailWidth}px!important;max-width:${thumbnailWidth}px!important;margin:0!important}</style></head>`,
  ), [design.data, template.name, publicationName]);

  return (
    <button type="button" ref={element} className={css.templateChoice} aria-pressed={selected} onClick={choose}>
      <span ref={thumbnail} className={css.templateThumbnail}
        style={{ "--template-scale": scale } as CSSProperties}>
        {html ? (
          <EmailTemplateThumbnail name={template.name} html={html} />
        ) : <span className={css.templatePlaceholder}><Icon name="template" size={30} /></span>}
        {selected && <span className={css.templateCheck}><Icon name="check" size={14} /></span>}
      </span>
      <span className={css.templateLabel}>{template.name}</span>
      {lastUsed && <small>Used last time</small>}
    </button>
  );
}

type PresetCopy = { name: string; field: ReactNode; save: () => Promise<Segment | undefined> };

export function PostComposerDialog({ publicationId, publicationName, segment, preset, draft, close }: {
  publicationId: string;
  publicationName: string;
  segment?: Segment;
  preset?: PresetCopy;
  draft?: (back: () => void) => ReactNode;
  close: () => void;
}) {
  const [subject, setSubject] = useState("");
  const [preheader, setPreheader] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [gallery, setGallery] = useState(false);
  const [usingDraft, setUsingDraft] = useState(false);
  const [category, setCategory] = useState<Category>("catalog");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lastKey = "publinn:last-post-template:" + publicationId;
  const load = useCallback(async () => {
    const templates = await newPostTemplates(publicationId);
    let last = "";
    try { last = localStorage.getItem(lastKey) ?? ""; } catch { /* Storage is optional. */ }
    return { ...templates, last };
  }, [publicationId, lastKey]);
  const templates = useLoad(load);
  const starter = templates.data ? [...templates.data.catalog, ...(templates.data.blank ? [templates.data.blank] : [])] : [];
  const mine = templates.data?.mine ?? [];
  const all = [...starter, ...mine];
  const picked = all.find(({ id }) => id === (templateId || templates.data?.selected?.id)) ?? all[0];
  const featured = picked && !all.slice(0, 4).includes(picked) ? [picked, ...all.slice(0, 3)] : all.slice(0, 4);
  const choices = gallery ? category === "catalog" ? starter : mine : featured;
  const preview = useCampaignAudiencePreview(publicationId, segment ? segmentAudience(segment.id) : null);

  // Share the same request between thumbnails, gallery visits and opening the builder.
  const designs = useRef(new Map<string, ReturnType<typeof readEmailTemplate>>());
  const read = useCallback((id: string) => {
    const cached = designs.current.get(id);
    if (cached) return cached;
    const request = readEmailTemplate(id, templates.data?.mine.some((item) => item.id === id) ? publicationId : undefined)
      .catch((reason) => { designs.current.delete(id); throw reason; });
    designs.current.set(id, request);
    return request;
  }, [publicationId, templates.data]);

  async function openExistingDraft() {
    if (busy) return;
    if (!preset) { setUsingDraft(true); return; }
    setBusy(true);
    try {
      if (await preset.save()) setUsingDraft(true);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!picked || !subject.trim() || busy || gallery) return;
    setError("");
    setBusy(true);
    try {
      const design = await read(picked.id);
      const target = segment ?? await preset?.save();
      if (preset && !target) { setBusy(false); return; }
      const post = await createPost(publicationId, segmentEmailDraft({
        subject, preheader, templateId: picked.id, segmentId: target?.id, email: design.email,
      }));
      try { localStorage.setItem(lastKey, picked.id); } catch { /* The draft is already saved. */ }
      window.location.assign(postEditorHref(publicationId, post.id));
    } catch (reason) {
      setError(errorMessage(reason));
      setBusy(false);
    }
  }

  if (usingDraft && draft) return draft(() => setUsingDraft(false));
  const target = segment ?? preset;
  const subtitle = gallery ? "Your subject and preview text stay as they are."
    : segment ? preview.error ? "Reader count unavailable." : preview.count === undefined ? "Counting readers…"
      : useSegmentsApi ? `${readerCount(preview.count)} will get this email.` : `${readerCount(preview.count, true)}. No email will be sent.`
    : preset ? "Save a copy of this segment to use it for your email."
    : "Add a subject and choose a template to start your draft.";

  return (
    <Modal title={gallery ? "Choose a template" : target ? "Email " + target.name : "Create a new post"}
      subtitle={<p className={css.composerSubtitle} role="status">{subtitle}</p>}
      onBack={gallery ? () => setGallery(false) : undefined}
      className={css.composerModal} onClose={() => { if (!busy) close(); }}>
      <form className={css.composer} onSubmit={submit}>
        {!gallery ? (
          <fieldset className={css.composerFields} disabled={busy}>
            <SegmentProblem error={preview.error} retry={preview.retry} />
            {preset?.field}
            <Field label="Subject">
              <input required autoFocus maxLength={EMAIL_SUBJECT_LIMIT} value={subject} onChange={(event) => setSubject(event.target.value)}
                placeholder="What is this email about?" />
            </Field>
            <Field label="Preview text (optional)">
              <input maxLength={EMAIL_PREHEADER_LIMIT} value={preheader} onChange={(event) => setPreheader(event.target.value)}
                placeholder="Add a short line that makes people curious" />
            </Field>
          </fieldset>
        ) : (
          <fieldset className={css.galleryTabs}>
            <legend className={css.srOnly}>Template category</legend>
            {(Object.keys(categories) as Category[]).map((item) => (
              <label key={item}>
                <input type="radio" name="template-category" value={item} checked={category === item}
                  onChange={() => setCategory(item)} />
                <span>{categories[item]} ({item === "catalog" ? starter.length : mine.length})</span>
              </label>
            ))}
          </fieldset>
        )}
        {!gallery && (
          <div className={css.templateHeading}>
            <h3>Select template</h3>
            <Button variant="ghost" disabled={busy || !all.length} onClick={() => {
              setCategory(mine.includes(picked) ? "mine" : "catalog");
              setGallery(true);
            }}>
              See all {all.length || ""} <Icon name="arrow" size={14} />
            </Button>
          </div>
        )}
        <SegmentProblem error={templates.error} retry={templates.refresh} />
        {templates.pending && <p role="status">Loading templates…</p>}
        {templates.data && !choices.length && <p>No templates in this category.</p>}
        {choices.length > 0 && (
          <fieldset className={css.templateChoices} disabled={busy}>
            <legend className={css.srOnly}>Select a template</legend>
            {choices.map((template) => (
              <DraftTemplate key={template.id} template={template} read={read}
                publicationName={publicationName} selected={template.id === picked?.id}
                lastUsed={template.id === templates.data?.last}
                choose={() => { setTemplateId(template.id); setGallery(false); }} />
            ))}
          </fieldset>
        )}
        {!gallery && <>
          <SegmentProblem error={error} />
          <div className={s.formActions}>
            {(draft || preset) && <Button variant="ghost" disabled={busy} onClick={openExistingDraft}>
              {preset ? "Save copy and use a draft" : "Use a draft"}
            </Button>}
            <Button disabled={busy} onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={busy || !subject.trim() || !picked}>
              {busy ? "Opening…" : preset ? "Save copy and open builder" : "Open builder"}
            </Button>
          </div>
        </>}
      </form>
    </Modal>
  );
}
