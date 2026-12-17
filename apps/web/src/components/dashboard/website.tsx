"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useDashboard } from "@/dashboard/store";
import type { DashboardTemplate } from "@/dashboard/model";
import {
  findMenus,
  linkDestination,
  menuTitle,
  normalizeHref,
  setMenuItems,
  type MenuItem,
  type SiteMenu,
} from "@/dashboard/site-docs";
import {
  applyWebsiteTemplate,
  canEditWebsite,
  catalogCard,
  createBlankWebsite,
  templatePagePaths,
  useWebCatalog,
  useWebsiteOverview,
  type WebsiteOverview,
  type WebsitePageSummary,
  type WebsitePart,
} from "@/dashboard/website-api";
import { api, ApiError } from "@/lib/api";
import { publicationEditorHref } from "@/lib/editor-routes";
import { siteUrl } from "@/lib/publication";
import { Icon } from "./icon";
import { Badge, Button, Empty, Field, Modal, Panel } from "./ui";
import { TemplateCard, TemplatePreview, TemplateVisual } from "./templates";
import s from "./dashboard.module.css";

type Place = "header" | "footer";
interface Editing {
  menu: number;
  /** Index of the link in its menu; undefined when adding one. */
  item?: number;
}

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function LinkForm({
  place,
  menus,
  editing,
  saving,
  error,
  onSave,
  onRemove,
  onClose,
}: {
  place: Place;
  menus: SiteMenu[];
  editing: Editing;
  saving: boolean;
  error: string;
  onSave: (menu: number, item: MenuItem) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const link = editing.item === undefined ? undefined : menus[editing.menu].items[editing.item];
  const [problem, setProblem] = useState("");
  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const label = String(data.get("label")).trim();
    const raw = String(data.get("href") ?? "").trim();
    if (!label) return setProblem("Give this link a name.");
    if (!raw && !link?.pageId)
      return setProblem("Add a destination, such as /about or https://example.com.");
    setProblem("");
    const menu = data.has("menu") ? Number(data.get("menu")) : editing.menu;
    // A changed destination replaces the template page link with a plain href.
    const keepsPage = link?.pageId && raw === "";
    const item: MenuItem = keepsPage
      ? { ...link!, label }
      : { ...(link ?? {}), label, href: normalizeHref(raw), pageId: undefined };
    if (!keepsPage) delete item.pageId;
    onSave(menu, item);
  }
  return (
    <Modal
      title={(link ? "Edit " : "Add ") + (place === "header" ? "header" : "footer") + " link"}
      onClose={onClose}
    >
      <form onSubmit={save}>
        <fieldset className={s.plainFieldset} disabled={saving}>
          <Field label="Link name">
            <input name="label" defaultValue={link?.label} maxLength={40} placeholder="About" />
          </Field>
          <Field
            label="Destination"
            hint={
              link?.pageId
                ? "Leave empty to keep linking to the page it points to now."
                : "A page such as /about, a section such as #latest, or a full web address."
            }
          >
            <input
              name="href"
              defaultValue={link?.pageId ? "" : link?.href}
              maxLength={300}
              placeholder={link?.pageId ? "Linked page" : "/about"}
            />
          </Field>
          {editing.item === undefined && menus.length > 1 && (
            <Field label="Column">
              <select name="menu" defaultValue={editing.menu}>
                {menus.map((m) => (
                  <option key={m.index} value={m.index}>
                    {menuTitle(m.name)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {(problem || error) && (
            <p role="alert" className={s.error}>
              {problem || error}
            </p>
          )}
          <div className={s.formActions}>
            {link && (
              <Button variant="danger" onClick={onRemove}>
                Remove link
              </Button>
            )}
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary">
              {saving ? "Saving…" : "Save link"}
            </Button>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

function Navigation({
  place,
  publicationId,
  pagePaths,
  canEdit,
  onChanged,
}: {
  place: Place;
  publicationId: string;
  pagePaths: Record<string, string>;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const { notify } = useDashboard();
  const [part, setPart] = useState<WebsitePart | null>(null);
  const [loadError, setLoadError] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const url = "/publications/" + publicationId + "/website/parts/" + place;

  useEffect(() => {
    let active = true;
    api<WebsitePart>(url)
      .then((p) => active && setPart(p))
      .catch((err: ApiError) => active && setLoadError(err.message));
    return () => {
      active = false;
    };
  }, [url]);

  const menus = part ? findMenus(part.data) : [];
  const title = place === "header" ? "Header Navigation" : "Footer Navigation";

  async function save(next: SiteMenu["items"], menu: number, message: string) {
    if (!part) return;
    setSaving(true);
    setError("");
    try {
      const saved = await api<WebsitePart>(url, {
        method: "PUT",
        body: { version: part.version, data: setMenuItems(part.data, menu, next) },
      });
      setPart(saved);
      onChanged();
      notify(message);
      setEditing(null);
    } catch (err) {
      const e = err as ApiError;
      setError(e.message);
      // Someone else saved first: show their version so the next try starts from it.
      if (e.code === "version_conflict") api<WebsitePart>(url).then(setPart, () => {});
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel className={s.navPanel}>
      <table className={s.navTable}>
        <thead>
          <tr>
            <th scope="col">{title}</th>
            <th scope="col">Destination</th>
            <th scope="col">
              {canEdit && menus.length > 0 && (
                <button className={s.addLink} onClick={() => setEditing({ menu: 0 })}>
                  <Icon name="plus" size={14} />
                  Add Link
                </button>
              )}
            </th>
          </tr>
        </thead>
        <tbody>
          {menus.map((menu) => [
            menus.length > 1 && (
              <tr key={"group-" + menu.index} className={s.navGroup}>
                <th scope="rowgroup" colSpan={3}>
                  {menuTitle(menu.name)}
                </th>
              </tr>
            ),
            ...menu.items.map((link, i) => (
              <tr key={menu.index + "-" + i}>
                <td>{link.label}</td>
                <td>{linkDestination(link, pagePaths)}</td>
                <td>
                  {canEdit && (
                    <div className={s.navActions}>
                      <button
                        className={s.editButton}
                        aria-label={"Edit " + link.label}
                        title="Edit link"
                        onClick={() => {
                          setError("");
                          setEditing({ menu: menu.index, item: i });
                        }}
                      >
                        <Icon name="edit" size={16} />
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            )),
            !menu.items.length && (
              <tr key={"empty-" + menu.index}>
                <td colSpan={3} className={s.muted}>
                  No links yet.
                </td>
              </tr>
            ),
          ])}
          {!part && (
            <tr>
              <td colSpan={3} className={s.muted}>
                {loadError || "Loading links…"}
              </td>
            </tr>
          )}
          {part && !menus.length && (
            <tr>
              <td colSpan={3} className={s.muted}>
                This design’s {place} has no menu. Add one in the website editor.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {editing && (
        <LinkForm
          place={place}
          menus={menus}
          editing={editing}
          saving={saving}
          error={error}
          onClose={() => setEditing(null)}
          onSave={(menu, item) => {
            const items =
              editing.item === undefined
                ? [...menus[menu].items, item]
                : menus[menu].items.map((l, i) => (i === editing.item ? item : l));
            void save(items, menu, "Link saved. Publish to update your live website.");
          }}
          onRemove={() =>
            void save(
              menus[editing.menu].items.filter((_, i) => i !== editing.item),
              editing.menu,
              "Link removed. Publish to update your live website.",
            )
          }
        />
      )}
    </Panel>
  );
}

function SearchSettings({
  home,
  publicationId,
  canEdit,
  onSaved,
}: {
  home: WebsitePageSummary;
  publicationId: string;
  canEdit: boolean;
  onSaved: (page: WebsitePageSummary) => void;
}) {
  const { notify } = useDashboard();
  const [error, setError] = useState("");
  async function save(field: "seoTitle" | "seoDescription", value: string) {
    const v = value.trim() || null;
    if (v === home[field]) return;
    setError("");
    try {
      const page = await api<WebsitePageSummary>(
        "/publications/" + publicationId + "/website/pages/" + home.id,
        { method: "PATCH", body: { version: home.version, [field]: v } },
      );
      onSaved(page);
      notify("Saved. Publish to update your live website.");
    } catch (err) {
      setError((err as ApiError).message);
    }
  }
  return (
    <Panel className={s.seoPanel}>
      <h2>Search &amp; Sharing</h2>
      <p>Control how your website appears in search results and social media.</p>
      <div className={s.seoFields}>
        <Field label="Site Title">
          <input
            key={home.id + "-title-" + home.version}
            defaultValue={home.seoTitle ?? ""}
            placeholder={home.title}
            maxLength={70}
            disabled={!canEdit}
            onBlur={(e) => save("seoTitle", e.target.value)}
          />
        </Field>
        <Field label="Meta Description">
          <input
            key={home.id + "-description-" + home.version}
            defaultValue={home.seoDescription ?? ""}
            placeholder="A sentence about your publication"
            maxLength={160}
            disabled={!canEdit}
            onBlur={(e) => save("seoDescription", e.target.value)}
          />
        </Field>
      </div>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
    </Panel>
  );
}

function Website({
  site,
  onUpdate,
}: {
  site: WebsiteOverview;
  onUpdate: (next: WebsiteOverview) => void;
}) {
  const { publication, templates, notify, record } = useDashboard();
  const canEdit = canEditWebsite(publication);
  const [pagePaths, setPagePaths] = useState<Record<string, string>>({});
  const [publishing, setPublishing] = useState(false);
  const templateId = site.template?.id;
  const samples = templates.filter((t) => t.kind !== "Newsletter" && t.publicationId === null);
  const design = site.template
    ? catalogCard({ ...site.template, description: null }, samples)
    : null;
  // Custom domains are still sample data, so the real subdomain is shown.
  const siteHref = siteUrl(publication.slug);
  const address = new URL(siteHref).host;
  const home = site.pages.find((p) => p.type === "HOME") ?? site.pages.find((p) => p.path === "/");

  useEffect(() => {
    if (!templateId) return;
    let active = true;
    templatePagePaths(templateId)
      .then((paths) => active && setPagePaths(paths))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [templateId]);

  // Menu links name a template page key, or (once saved from the editor) this website's page id.
  const linkPaths = {
    ...pagePaths,
    ...Object.fromEntries(site.pages.map((p) => [p.id, p.path])),
  };
  // Each saved draft change moves the website one revision ahead of what's live.
  const changed = () =>
    onUpdate({ ...site, revision: site.revision + 1, hasUnpublishedChanges: true });

  async function publish() {
    setPublishing(true);
    try {
      await api("/publications/" + publication.id + "/website/publish", {
        method: "POST",
        body: { revision: site.revision },
      });
      onUpdate(await api<WebsiteOverview>("/publications/" + publication.id + "/website"));
      record("Published the website.");
      notify("Website published.");
    } catch (err) {
      const e = err as ApiError;
      notify(e.message);
      if (e.code === "version_conflict")
        api<WebsiteOverview>("/publications/" + publication.id + "/website").then(
          onUpdate,
          () => {},
        );
    } finally {
      setPublishing(false);
    }
  }

  return (
    <>
      <div className={s.websiteTop}>
        <Panel className={s.sitePreview}>
          {design ? (
            <Link
              href={design.preview?.href ?? "/dashboard/web-templates"}
              target={design.preview ? "_blank" : undefined}
              aria-label={"Preview the " + design.name + " design"}
            >
              <TemplateVisual template={design} />
            </Link>
          ) : (
            <div className={s.templateVisual + " " + s.blankWebsiteVisual} aria-hidden="true">
              <Icon name="globe" size={40} />
            </div>
          )}
        </Panel>
        <Panel className={s.sitePages}>
          <h2>Your Pages</h2>
          <ul>
            {site.pages.map((page) => (
              <li key={page.id}>
                <span className={s.sitePageIcon}>
                  <Icon name={page.type === "HOME" ? "home" : "posts"} size={18} />
                </span>
                <strong>
                  {page.title}
                  <small className={s.muted}> {page.path}</small>
                </strong>
                {/* A full page load: the editor keeps its state per load. */}
                <a
                  href={publicationEditorHref(publication.id, page.id)}
                  className={s.editButton}
                  aria-label={"Edit the " + page.title + " page"}
                  title="Edit in the website editor"
                >
                  <Icon name="edit" size={16} />
                </a>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel className={s.publishCard}>
          {site.published ? (
            <Badge status="Published" />
          ) : (
            <Badge status="Draft">Not published</Badge>
          )}
          <h2>{address}</h2>
          <dl>
            <div>
              <dt>Template</dt>
              <dd>{site.template?.name ?? "Custom website"}</dd>
            </div>
            <div>
              <dt>Last Published</dt>
              <dd>{site.published ? formatWhen(site.published.publishedAt) : "Never"}</dd>
            </div>
            <div>
              <dt>Unpublished Changes</dt>
              <dd>{site.hasUnpublishedChanges ? "Waiting to publish" : "None"}</dd>
            </div>
          </dl>
          <div className={s.publishActions}>
            {canEdit && (
              <Button
                variant="primary"
                onClick={publish}
                disabled={publishing || !site.hasUnpublishedChanges}
              >
                {publishing ? "Publishing…" : "Publish Changes"}
              </Button>
            )}
            {site.published && (
              <Link href={siteHref} target="_blank" rel="noopener noreferrer" className={s.button + " " + s.secondary}>
                View live site
              </Link>
            )}
            <Link href="/dashboard/domains" className={s.button + " " + s.secondary}>
              Domain Settings
            </Link>
          </div>
        </Panel>
      </div>
      {!canEdit && (
        <p className={s.info}>
          Only owners, admins and editors can change and publish the website.
        </p>
      )}
      <div className={s.navGrid}>
        {(["header", "footer"] as const).map((place) => (
          <Navigation
            key={place + "-" + site.template?.id}
            place={place}
            publicationId={publication.id}
            pagePaths={linkPaths}
            canEdit={canEdit}
            onChanged={changed}
          />
        ))}
      </div>
      {home && (
        <SearchSettings
          home={home}
          publicationId={publication.id}
          canEdit={canEdit}
          onSaved={(page) =>
            onUpdate({
              ...site,
              revision: site.revision + 1,
              hasUnpublishedChanges: true,
              pages: site.pages.map((p) => (p.id === page.id ? { ...p, ...page } : p)),
            })
          }
        />
      )}
    </>
  );
}

function WebsiteSetup({
  onCreated,
  onExisting,
}: {
  onCreated: (site: WebsiteOverview) => void;
  onExisting: () => void;
}) {
  const { publication, templates, notify, record } = useDashboard();
  const catalog = useWebCatalog();
  const canEdit = canEditWebsite(publication);
  const [preview, setPreview] = useState<DashboardTemplate | null>(null);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");

  async function start(template?: DashboardTemplate) {
    if (!canEdit || applying) return;
    setApplying(true);
    setPreview(null);
    setError("");
    try {
      if (!template) {
        await createBlankWebsite(publication.id);
        window.location.assign(publicationEditorHref(publication.id));
        return;
      }
      const site = await applyWebsiteTemplate(publication.id, template.id);
      onCreated(site);
      record("Applied the " + template.name + " website design.");
      notify(template.name + " is now your website design.");
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === "website_exists") {
        onExisting();
        return;
      }
      setError(problem instanceof Error ? problem.message : "Your website couldn’t be created.");
    } finally {
      setApplying(false);
    }
  }

  return (
    <>
      <Empty
        title="Your website isn't set up yet"
        description="Start from scratch or choose a template to create your website draft."
      />
      <section className={s.websiteStarter}>
        <div className={s.sectionHeader}>
          <h2>Create your website</h2>
        </div>
        {!canEdit && <p className={s.info}>Publication owners, admins and editors can create the website.</p>}
        {catalog.state === "loading" && <p role="status" className={s.muted}>Loading website templates…</p>}
        {catalog.state === "error" && <p role="alert" className={s.error}>{catalog.message}</p>}
        {catalog.state === "ready" && !catalog.value.length && (
          <p className={s.muted}>No website templates are available.</p>
        )}
        {error && <p role="alert" className={s.error}>{error}</p>}
        {applying && <p role="status" className={s.muted}>Creating your website draft…</p>}
        <div className={s.templateGrid} aria-busy={applying}>
          <article className={s.templateCard}>
            <div className={s.templateVisual + " " + s.blankWebsiteVisual} aria-hidden="true">
              <Icon name="plus" size={38} />
            </div>
            <div className={s.templateCardInfo}>
              <div className={s.inlineTitle}>
                <h3>Start from scratch</h3>
              </div>
              <p>Build your own layout from a blank Home page.</p>
              <div>
                <Button onClick={() => void start()} disabled={!canEdit || applying}>
                  Create blank website
                  <Icon name="arrow" size={13} />
                </Button>
              </div>
            </div>
          </article>
          {catalog.state === "ready" && catalog.value.map((entry) => {
            const template = catalogCard(entry, templates);
            return (
              <TemplateCard
                key={template.id}
                template={template}
                onPreview={() => setPreview(template)}
                onSelect={canEdit ? () => void start(template) : undefined}
                selectDisabled={applying}
              />
            );
          })}
        </div>
      </section>
      {preview && (
        <TemplatePreview
          template={preview}
          onClose={() => setPreview(null)}
          onSelect={canEdit && !applying ? () => void start(preview) : undefined}
          live
        />
      )}
    </>
  );
}

export function WebsiteScreen() {
  const { publication } = useDashboard();
  const { load, set, reload } = useWebsiteOverview(publication.id);
  if (load.state === "loading") return <p className={s.pageStatus}>Loading your website…</p>;
  if (load.state === "error")
    return (
      <Empty title="Your website couldn't be loaded" description={load.message}>
        <Button onClick={reload}>Try again</Button>
      </Empty>
    );
  return load.value ? (
    <Website key={publication.id} site={load.value} onUpdate={set} />
  ) : (
    <WebsiteSetup key={publication.id} onCreated={set} onExisting={reload} />
  );
}
