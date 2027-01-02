"use client";
import { useEffect, useRef, useState } from "react";
import { can } from "@/dashboard/access";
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
import { api } from "@/lib/api";
import { siteUrl } from "@/lib/publication";
import { EmailPreview } from "../editor/email-preview";
import { EmailTemplateThumbnail } from "./email-template-thumbnail";
import { formatPostDate } from "./posts";
import { Icon } from "./icon";
import { Badge, Button, Empty, Modal, Panel, Search, Tabs } from "./ui";
import s from "./dashboard.module.css";

type Load =
  | { state: "loading" }
  | ({ state: "ready" } & Awaited<ReturnType<typeof listEmailTemplates>>)
  | { state: "error"; message: string };

const editorHref = (publicationId: string, templateId: string) =>
  "/content?" + new URLSearchParams({ publication: publicationId, template: templateId });

function EmailTemplateCard({ template, publication, children }: {
  template: EmailTemplate;
  publication?: Publication;
  children: (preview: React.ReactNode) => React.ReactNode;
}) {
  const element = useRef<HTMLElement>(null);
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
    "daily-edit-newsletter": "The Daily Edit",
    "aera-newsletter": "AERA",
    "forma-newsletter": "FORMA",
    "veeera-newsletter": "Veeera",
    "journia-newsletter": "Journia",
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
    templatePreview: true,
    baseUrl: window.location.origin,
    publication: identity,
  }).html;

  return (
    <article ref={element} className={s.emailLibraryCard} aria-label={template.name} aria-busy={design === undefined}>
      {html ? (
        <button
          type="button"
          className={s.templatePreviewButton + " " + s.emailLibraryVisual}
          aria-label={"Preview " + template.name}
          onClick={() => setShowPreview(true)}
        >
          <EmailTemplateThumbnail name={template.name} html={html} />
        </button>
      ) : (
        <div className={s.emailLibraryVisual + " " + s.emailPreviewMessage}>
          {design === null ? "Preview unavailable" : "Loading preview…"}
        </div>
      )}
      {children(<Button disabled={!html} onClick={() => setShowPreview(true)}>Preview</Button>)}
      {showPreview && design && article && (
        <EmailPreview
          data={design.email}
          article={article}
          templatePreview
          publication={identity}
          linkUrl={publication && siteUrl(publication.slug)}
          onClose={() => setShowPreview(false)}
        />
      )}
    </article>
  );
}

export function EmailTemplatesScreen() {
  const { publication } = useDashboard();
  return <PublicationTemplates key={publication.id} />;
}

function PublicationTemplates() {
  const { publication, notify } = useDashboard();
  const canEdit = can(publication, "templates.edit");
  const canDelete = can(publication, "templates.delete");
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<"library" | "mine">("library");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<EmailTemplate | null>(null);

  useEffect(() => {
    let active = true;
    listEmailTemplates(publication.id)
      .then((result) => { if (active) setLoad({ state: "ready", ...result }); })
      .catch((problem: Error) => { if (active) setLoad({ state: "error", message: problem.message }); });
    return () => { active = false; };
  }, [publication.id, attempt]);

  if (load.state === "error") return (
    <Panel>
      <Empty title="Email templates couldn’t be loaded" description={load.message}>
        <Button onClick={() => { setLoad({ state: "loading" }); setAttempt((n) => n + 1); }}>Try again</Button>
      </Empty>
    </Panel>
  );

  const owned = tab === "mine";
  const query = search.trim();
  const matches = load.state === "ready" ? (owned ? load.mine : load.catalog).filter((template) =>
    template.name.toLowerCase().includes(query.toLowerCase()),
  ) : [];
  const blankTemplate = load.state === "ready" ? load.blank : undefined;
  const canStart = canEdit && !!blankTemplate;

  function browseLibrary() {
    setSearch("");
    setTab("library");
  }

  async function copy(from: EmailTemplate, mode: "library" | "duplicate" | "blank") {
    if (!canEdit || busy) return;
    setBusy(from.id);
    setError("");
    try {
      const name = mode === "blank" ? "Untitled template" :
        mode === "duplicate" ? from.name.slice(0, 75) + " copy" : undefined;
      const created = await api<EmailTemplate>(templatesUrl(publication.id), {
        method: "POST",
        body: { fromTemplateId: from.id, ...(name && { name }) },
      });
      setLoad((value) => value.state === "ready" ? { ...value, mine: [created, ...value.mine] } : value);
      setSearch("");
      setTab("mine");
      if (mode === "blank") window.location.assign(editorHref(publication.id, created.id));
      else notify("“" + created.name + "” added to My templates.");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn’t create the template.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(template: EmailTemplate) {
    if (!canEdit || busy) return;
    setBusy(template.id);
    setError("");
    try {
      await api<void>(templatesUrl(publication.id) + "/" + template.id, { method: "DELETE" });
      setLoad((value) => value.state === "ready"
        ? { ...value, mine: value.mine.filter(({ id }) => id !== template.id) }
        : value);
      setRemoving(null);
      notify("“" + template.name + "” deleted. Existing posts keep their design.");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn’t delete the template.");
    } finally {
      setBusy(null);
    }
  }

  function startBlank() {
    if (blankTemplate) void copy(blankTemplate, "blank");
  }

  return (
    <>
      <div className={s.emailLibraryToolbar}>
        <Tabs value={tab} onChange={(value) => setTab(value === "mine" ? "mine" : "library")} items={[
          { value: "library", label: "Library" },
          { value: "mine", label: "My templates", count: load.state === "ready" ? load.mine.length : undefined },
        ]} />
        <div className={s.emailLibraryTools}>
          <Search value={search} onChange={setSearch} placeholder="Search templates" />
          {canStart && (
            <Button variant="primary" onClick={startBlank} disabled={!!busy}>
              <Icon name="plus" size={16} /> {busy === blankTemplate.id ? "Creating template…" : "Start from blank"}
            </Button>
          )}
        </div>
      </div>
      {!removing && error && <p className={s.error} role="alert">{error}</p>}
      {load.state === "loading" ? (
        <div role="status">
          <span className={s.srOnly}>Loading email templates…</span>
          <div className={s.emailLibraryGrid} aria-hidden="true">
            {Array.from({ length: 4 }, (_, index) => <div className={s.emailLibrarySkeleton} key={index} />)}
          </div>
        </div>
      ) : matches.length ? (
        <div className={s.emailLibraryGrid} data-collection={tab}>
          {matches.map((template) => (
            <EmailTemplateCard key={template.id + ":" + template.version} template={template} publication={owned ? publication : undefined}>
              {(previewButton) => (
                <div className={s.emailLibraryCardBody}>
                  <div className={s.emailLibraryCardHeading}>
                    <div>
                      <h2>{template.name}</h2>
                      {owned && template.updatedAt ? <p>Edited {formatPostDate(template.updatedAt)}</p> :
                        template.description && <p>{template.description}</p>}
                      {template.hasUnsavedChanges && <Badge status="Draft">Unsaved changes</Badge>}
                    </div>
                    {owned && canEdit && (
                      <details className={s.rowMenu}>
                        <summary aria-label={"More actions for " + template.name}><Icon name="more" size={18} /></summary>
                        <div>
                          <Button variant="ghost" disabled={!!busy} onClick={(event) => {
                            event.currentTarget.closest("details")?.removeAttribute("open");
                            void copy(template, "duplicate");
                          }}>Duplicate</Button>
                          {canDelete && <Button variant="ghost" disabled={!!busy} onClick={(event) => {
                            event.currentTarget.closest("details")?.removeAttribute("open");
                            setError("");
                            setRemoving(template);
                          }}>Delete</Button>}
                        </div>
                      </details>
                    )}
                  </div>
                  <div className={s.emailLibraryCardActions}>
                    {canEdit && (owned ? (
                      <a href={editorHref(publication.id, template.id)} className={`${s.button} ${s.soft}`}>Edit</a>
                    ) : (
                      <Button variant="soft" disabled={!!busy} onClick={() => copy(template, "library")}>
                        {busy === template.id ? "Adding…" : "Use template"}
                      </Button>
                    ))}
                    {previewButton}
                  </div>
                </div>
              )}
            </EmailTemplateCard>
          ))}
          {owned && !query && canStart && (
            <div className={s.emailLibraryCreate}>
              <span className={s.emailLibraryIcon} aria-hidden="true"><Icon name="plus" size={24} /></span>
              <h2>Create a template</h2>
              <p>Save a layout once and reuse it for every issue.</p>
              <div className={s.actions}>
                <Button onClick={startBlank} disabled={!!busy}>Start from blank</Button>
                <Button onClick={browseLibrary}>Browse library</Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <Panel className={s.emailLibraryEmpty}>
          <span className={s.emailLibraryIcon} aria-hidden="true"><Icon name={query ? "search" : "mail"} size={44} /></span>
          {query ? (
            <>
              <h2>No templates match “{query}”</h2>
              <p>Try another word or start with a blank email.</p>
              <div className={s.actions}>
                <Button onClick={() => setSearch("")}>Clear search</Button>
                {canStart && <Button variant="soft" onClick={startBlank} disabled={!!busy}>Start from blank</Button>}
              </div>
            </>
          ) : owned ? (
            <>
              <h2>Save your first template</h2>
              <p>Build a layout once and reuse it for every issue.</p>
              <Button onClick={browseLibrary}>Browse library</Button>
            </>
          ) : <h2>No library templates are available</h2>}
        </Panel>
      )}
      {removing && (
        <Modal title="Delete this template?" onClose={() => { if (!busy) setRemoving(null); }}>
          <p className={s.muted}>
            “{removing.name}” will be removed from My templates. Posts that started from it keep
            their own copy of the design.
          </p>
          {error && <p className={s.error} role="alert">{error}</p>}
          <div className={s.formActions}>
            <Button disabled={!!busy} onClick={() => setRemoving(null)}>Keep template</Button>
            <Button variant="danger" disabled={!!busy} onClick={() => remove(removing)}>
              Delete template
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
