"use client";
import { useEffect, useState } from "react";
import { useDashboard } from "@/dashboard/store";
import type { DashboardTemplate } from "@/dashboard/model";
import { api, type ApiError } from "@/lib/api";
import { formatPostDate } from "./posts";
import { TemplateVisual } from "./templates";
import { Icon } from "./icon";
import { Badge, Button, Empty, Modal, PageIntro, Search, Tabs } from "./ui";
import s from "./dashboard.module.css";

/** A newsletter design in the catalog, or one of the publication's own (GET …/templates). */
interface EmailTemplate {
  id: string;
  catalogKey?: string | null;
  name: string;
  description: string | null;
  version?: number;
  hasUnsavedChanges?: boolean;
  updatedAt?: string;
}
type Load =
  | { state: "loading" }
  | { state: "ready"; catalog: EmailTemplate[]; mine: EmailTemplate[] }
  | { state: "error"; message: string };

const templatesUrl = (publicationId: string) => "/publications/" + publicationId + "/templates";
const editorHref = (publicationId: string, templateId: string) =>
  "/content?publication=" + publicationId + "&template=" + templateId;

/** The dashboard card's look for a newsletter design. */
function card(t: EmailTemplate, publicationId: string | null): DashboardTemplate {
  return {
    id: t.id,
    publicationId,
    name: t.name,
    kind: "Newsletter",
    style: t.catalogKey === "blank" ? "editorial" : "letter",
    description: t.description ?? "",
  };
}

export function EmailTemplatesScreen() {
  const { publication, notify } = useDashboard();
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
    Promise.all([
      api<{ items: EmailTemplate[] }>("/templates?kind=email"),
      api<{ items: EmailTemplate[] }>(templatesUrl(publication.id)),
    ])
      .then(
        ([catalog, mine]) =>
          active && setLoad({ state: "ready", catalog: catalog.items, mine: mine.items }),
      )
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
  async function copy(from: EmailTemplate, open: boolean) {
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
      if (open) {
        window.location.assign(editorHref(publication.id, created.id));
        return;
      }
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

  const blank = load.catalog.find((t) => t.catalogKey === "blank") ?? load.catalog[0];
  return (
    <>
      <PageIntro description="Give every edition a familiar feel. Start with a design, make it yours.">
        {canEdit && blank && (
          <Button variant="primary" disabled={!!busy} onClick={() => copy(blank, true)}>
            <Icon name="plus" size={14} />
            New template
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
              <TemplateVisual template={card(t, shownTab === "mine" ? publication.id : null)} />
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
                            onClick={() => copy(t, false)}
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
                      <Button disabled={!!busy} onClick={() => copy(t, false)}>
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
