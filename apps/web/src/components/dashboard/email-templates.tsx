"use client";

import { useEffect, useState } from "react";
import { useDashboard } from "@/dashboard/store";
import {
  listEmailTemplates,
  publicationTemplatesUrl as templatesUrl,
  type EmailTemplateSummary as EmailTemplate,
} from "@/dashboard/email-templates-api";
import { api } from "@/lib/api";
import { EmailDocument, type EmailPreviewChoice } from "./email-document";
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

export function EmailTemplatesScreen() {
  const { publication } = useDashboard();
  return <PublicationTemplates key={publication.id} />;
}

function PublicationTemplates() {
  const { publication, notify } = useDashboard();
  const canEdit = publication.permissions?.includes("templates.edit") ?? true;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<"library" | "mine">("library");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<EmailTemplate | null>(null);
  const [preview, setPreview] = useState<EmailPreviewChoice | null>(null);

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
            <article className={s.emailLibraryCard} key={template.id} aria-label={template.name}>
              <div className={s.emailLibraryVisual} aria-hidden="true">
                <EmailDocument
                  title={template.name + " thumbnail"}
                  source={{ template: { ...template, owned } }}
                  publication={publication}
                  thumbnail
                />
              </div>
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
                        <Button variant="ghost" disabled={!!busy} onClick={(event) => {
                          event.currentTarget.closest("details")?.removeAttribute("open");
                          setError("");
                          setRemoving(template);
                        }}>Delete</Button>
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
                  <Button onClick={() => setPreview({ ...template, owned })}>Preview</Button>
                </div>
              </div>
            </article>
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
      {preview && (
        <Modal title={preview.name + " preview"} onClose={() => setPreview(null)} wide>
          <div className={s.emailTestFrame}>
            <EmailDocument title={preview.name + " email preview"} source={{ template: preview }} publication={publication} />
          </div>
        </Modal>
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
