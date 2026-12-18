"use client";
import { useEffect, useRef, useState } from "react";
import { useDashboard } from "@/dashboard/store";
import type { Publication } from "@/dashboard/model";
import type { NewsletterDesign } from "@/content/model";
import { articlePreviewRecord } from "@/content/fixtures";
import { renderNewsletter } from "@/puck/newsletter/render";
import { logoipsumSampleIssue } from "@/puck/website/templates/logoipsum/article-preview";
import {
  listEmailTemplates,
  readEmailTemplate,
  publicationTemplatesUrl as templatesUrl,
  type EmailTemplateSummary as EmailTemplate,
} from "@/dashboard/email-templates-api";
import { api, type ApiError } from "@/lib/api";
import { formatPostDate } from "./posts";
import { EmailPreview } from "../editor/email-preview";
import { EmailTemplateThumbnail } from "./email-template-thumbnail";
import { Icon } from "./icon";
import { Badge, Button, Empty, Modal, PageIntro, Search, Tabs } from "./ui";
import s from "./dashboard.module.css";

type Load =
  | { state: "loading" }
  | { state: "ready"; catalog: EmailTemplate[]; mine: EmailTemplate[] }
  | { state: "error"; message: string };

const editorHref = (publicationId: string, templateId: string) =>
  "/content?publication=" + publicationId + "&template=" + templateId;

function EmailTemplateVisual({ template, publication }: {
  template: EmailTemplate;
  publication?: Publication;
}) {
  const element = useRef<HTMLDivElement>(null);
  const [design, setDesign] = useState<NewsletterDesign | null>();
  const [showPreview, setShowPreview] = useState(false);
  const publicationId = publication?.id;

  useEffect(() => {
    let active = true;
    if (!element.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      readEmailTemplate(template.id, publicationId)
        .then((value) => { if (active) setDesign(value); })
        .catch(() => { if (active) setDesign(null); });
    }, { rootMargin: "180px" });
    observer.observe(element.current);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [template.id, publicationId]);

  const sample = !publication && template.catalogKey === "logoipsum-newsletter" ? logoipsumSampleIssue : undefined;
  const previewNames: Record<string, string> = {
    "logoipsum-newsletter": "Logoipsum",
    "avenue-newsletter": "Avenue",
    "aera-newsletter": "AERA",
    "forma-newsletter": "FORMA",
  };
  const identity = publication ?? { name: previewNames[template.catalogKey ?? ""] ?? "Your Publication" };
  const subject = design?.email.root.props?.subject ?? "";
  const article = design && {
    ...(sample ?? articlePreviewRecord.draft),
    title: sample?.title ?? (subject || template.name),
    body: design.body,
    emailSubject: subject,
    emailPreheader: design.email.root.props?.preheader ?? "",
  };
  const html = design && article && renderNewsletter(design.email, {
    article,
    baseUrl: window.location.origin,
    publication: identity,
  }).html;

  return (
    <div ref={element} aria-busy={design === undefined}>
      {html ? (
        <button
          type="button"
          className={s.templatePreviewButton}
          aria-label={"Preview " + template.name}
          onClick={() => setShowPreview(true)}
        >
          <EmailTemplateThumbnail name={template.name} html={html} />
        </button>
      ) : (
        <div className={s.emailTemplateVisual + " " + s.emailTemplatePlaceholder}>
          {design === null ? "Preview unavailable" : "Loading preview…"}
        </div>
      )}
      {showPreview && design && article && (
        <EmailPreview
          data={design.email}
          article={article}
          publication={identity}
          onClose={() => setShowPreview(false)}
        />
      )}
    </div>
  );
}

export function EmailTemplatesScreen() {
  const { publication, notify } = useDashboard();
  return <EmailTemplatesGallery key={publication.id} publication={publication} notify={notify} />;
}

function EmailTemplatesGallery({ publication, notify }: {
  publication: Publication;
  notify: (message: string) => void;
}) {
  const canEdit = publication.permissions?.includes("templates.edit") ?? true;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<"mine" | "default" | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<EmailTemplate | null>(null);

  useEffect(() => {
    let active = true;
    listEmailTemplates(publication.id)
      .then((templates) => active && setLoad({ state: "ready", ...templates }))
      .catch((err: ApiError) => active && setLoad({ state: "error", message: err.message }));
    return () => {
      active = false;
    };
  }, [publication.id, attempt]);

  if (load.state === "loading") return <p className={s.pageStatus}>Loading email templates…</p>;
  if (load.state === "error")
    return (
      <Empty title="Email templates couldn’t be loaded" description={load.message}>
        <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
      </Empty>
    );

  const shownTab = tab ?? (load.mine.length ? "mine" : "default");
  const list = (shownTab === "mine" ? load.mine : load.catalog).filter((t) =>
    t.name.toLowerCase().includes(search.trim().toLowerCase()),
  );

  /** Copies a catalog design or one of ours into My templates. */
  async function copy(from: EmailTemplate) {
    setBusy(from.id);
    setError("");
    try {
      const created = await api<EmailTemplate>(templatesUrl(publication.id), {
        method: "POST",
        body:
          load.state === "ready" && load.mine.some((t) => t.id === from.id)
            ? { fromTemplateId: from.id, name: (from.name + " copy").slice(0, 80) }
            : { fromTemplateId: from.id },
      });
      setLoad((l) => (l.state === "ready" ? { ...l, mine: [created, ...l.mine] } : l));
      setTab("mine");
      notify("“" + created.name + "” added to My templates.");
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(null);
    }
  }

  async function remove(t: EmailTemplate) {
    setBusy(t.id);
    setError("");
    try {
      await api<void>(templatesUrl(publication.id) + "/" + t.id, { method: "DELETE" });
      setLoad((l) =>
        l.state === "ready" ? { ...l, mine: l.mine.filter((m) => m.id !== t.id) } : l,
      );
      setRemoving(null);
      notify("“" + t.name + "” deleted. Posts that used it keep their own copy.");
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageIntro description="Give every edition a familiar feel. Start with a design, make it yours.">
        {shownTab === "mine" && load.catalog.length > 0 && (
          <Button variant="primary" onClick={() => { setSearch(""); setTab("default"); }}>
            Browse default templates
          </Button>
        )}
      </PageIntro>
      <div className={s.toolbar}>
        <Tabs
          items={[
            { value: "mine", label: "My templates", count: load.mine.length },
            { value: "default", label: "Default templates", count: load.catalog.length },
          ]}
          value={shownTab}
          onChange={(v) => setTab(v as "mine" | "default")}
        />
        <Search value={search} onChange={setSearch} placeholder="Search templates" />
      </div>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      {list.length ? (
        <div className={s.templateGrid}>
          {list.map((t) => (
            <article className={s.templateCard} key={t.id}>
              <EmailTemplateVisual
                key={t.version}
                template={t}
                publication={shownTab === "mine" ? publication : undefined}
              />
              <div className={s.templateCardInfo}>
                <div className={s.inlineTitle}>
                  <h3>{t.name}</h3>
                  {t.hasUnsavedChanges && <Badge status="Draft">Unsaved changes</Badge>}
                </div>
                <p>
                  {shownTab === "mine"
                    ? "Version " +
                      t.version +
                      (t.updatedAt ? " · edited " + formatPostDate(t.updatedAt) : "")
                    : t.description}
                </p>
                <div>
                  {shownTab === "mine" ? (
                    <>
                      {canEdit ? (
                        <a
                          className={s.button + " " + s.secondary}
                          href={editorHref(publication.id, t.id)}
                        >
                          Edit
                          <Icon name="edit" size={13} />
                        </a>
                      ) : (
                        <span className={s.muted}>Editors can change templates</span>
                      )}
                      {canEdit && (
                        <>
                          <Button
                            variant="ghost"
                            aria-label={"Duplicate " + t.name}
                            disabled={!!busy}
                            onClick={() => copy(t)}
                          >
                            <Icon name="copy" size={15} />
                          </Button>
                          <Button
                            variant="ghost"
                            aria-label={"Delete " + t.name}
                            disabled={!!busy}
                            onClick={() => {
                              setError("");
                              setRemoving(t);
                            }}
                          >
                            <Icon name="trash" size={15} />
                          </Button>
                        </>
                      )}
                    </>
                  ) : (
                    canEdit && (
                      <Button disabled={!!busy} onClick={() => copy(t)}>
                        {busy === t.id ? "Adding…" : "Add to My templates"}
                        <Icon name="arrow" size={13} />
                      </Button>
                    )
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <Empty
          title={search ? "No matching templates" : "Your collection starts here"}
          description={
            search
              ? "Try a different name or switch collections."
              : "Add a default template to make it your own. Each post keeps its own copy of the design it started from."
          }
        >
          <Button
            onClick={() => {
              setSearch("");
              setTab("default");
            }}
          >
            Browse default templates
          </Button>
        </Empty>
      )}
      {removing && (
        <Modal title="Delete this template?" onClose={() => setRemoving(null)}>
          <p className={s.muted}>
            “{removing.name}” will be removed from My templates. Posts that started from it keep
            their own copy of the design.
          </p>
          {error && (
            <p className={s.error} role="alert">
              {error}
            </p>
          )}
          <div className={s.formActions}>
            <Button onClick={() => setRemoving(null)}>Keep template</Button>
            <Button variant="danger" disabled={!!busy} onClick={() => remove(removing)}>
              Delete template
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
