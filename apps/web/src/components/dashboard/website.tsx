"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { SampleItem } from "@/content/sample-content";
import { can } from "@/dashboard/access";
import { useDashboard } from "@/dashboard/store";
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
  canEditWebsite,
  catalogCard,
  createBlankWebsite,
  templatePagePaths,
  useWebsiteOverview,
  websiteSampleContent,
  type WebsiteOverview,
  type WebsitePageSummary,
  type WebsitePart,
} from "@/dashboard/website-api";
import { api, ApiError } from "@/lib/api";
import { publicationEditorHref } from "@/lib/editor-routes";
import { siteUrl } from "@/lib/publication";
import { Icon } from "./icon";
import { Badge, Button, Empty, Field, Modal, Panel } from "./ui";
import { TemplateVisual } from "./templates";
import s from "./dashboard.module.css";

// The editor's pop-up brings the editor's styles with it. Without a loading state the whole page would wait for it.
const SampleContentDialog = dynamic(
  () => import("@/content/sample-content-dialog").then((module) => module.SampleContentDialog),
  { loading: () => null },
);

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

function navigationPreview(destination: string, liveSite: string | undefined) {
  try {
    const url = new URL(destination, liveSite);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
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
        <fieldset className={s.plainFieldset + " " + s.fieldStack} disabled={saving}>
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
  liveSite,
  canEdit,
  onChanged,
}: {
  place: Place;
  publicationId: string;
  pagePaths: Record<string, string>;
  liveSite?: string;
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
            ...menu.items.map((link, i) => {
              const destination = linkDestination(link, pagePaths);
              const preview = navigationPreview(destination, liveSite);
              return (
              <tr key={menu.index + "-" + i}>
                <td>{link.label}</td>
                <td>{destination}</td>
                <td>
                  <div className={s.navActions}>
                    {preview && (
                      <a
                        className={s.editButton}
                        href={preview}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={"Preview " + link.label}
                      >
                        <Icon name="eye" size={16} />
                      </a>
                    )}
                    {canEdit && (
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
                    )}
                  </div>
                </td>
              </tr>
              );
            }),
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
  const [sampleWarning, setSampleWarning] = useState<SampleItem[]>([]);
  const publishButton = useRef<HTMLButtonElement>(null);
  const templateId = site.template?.id;
  const samples = templates.filter((t) => t.kind !== "Newsletter" && t.publicationId === null);
  const design = site.template
    ? catalogCard({ ...site.template, description: null }, samples)
    : null;
  // The free subdomain; once the writer's own domain is live, it forwards readers there.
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

  /** Publishing with leftover template content is allowed, but only on purpose. */
  async function publish(anyway = false) {
    setPublishing(true);
    setSampleWarning([]);
    try {
      const left = anyway ? [] : await websiteSampleContent(publication.id, site);
      if (left.length) return setSampleWarning(left);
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
                  aria-label={(canEdit ? "Edit the " : "View the ") + page.title + " page"}
                  title={canEdit ? "Edit in the website editor" : "View in the website editor"}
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
                ref={publishButton}
                variant="primary"
                onClick={() => void publish()}
                disabled={publishing || (!!site.published && !site.hasUnpublishedChanges)}
              >
                {publishing
                  ? "Publishing…"
                  : !site.published
                    ? "Publish website"
                    : site.hasUnpublishedChanges ? "Publish changes" : "Up to date"}
              </Button>
            )}
            {site.published && (
              <Link href={siteHref} target="_blank" rel="noopener noreferrer" className={s.button + " " + s.secondary}>
                View live site
              </Link>
            )}
            {can(publication, "domains.manage") && (
              <Link href="/dashboard/domains" className={s.button + " " + s.secondary}>
                {site.published ? "Domain settings" : "Connect domain"}
              </Link>
            )}
          </div>
        </Panel>
      </div>
      {sampleWarning.length > 0 && (
        <SampleContentDialog
          website
          items={sampleWarning}
          onGoTo={(target) => window.location.assign(publicationEditorHref(publication.id, undefined, target))}
          onContinue={() => void publish(true)}
          onClose={() => {
            setSampleWarning([]);
            // The button lost focus while it was disabled for the check.
            requestAnimationFrame(() => publishButton.current?.focus());
          }}
        />
      )}
      {!canEdit && (
        <p className={s.info}>
          Only Members, Admins and the Owner can change and publish the website.
        </p>
      )}
      <div className={s.navGrid}>
        {(["header", "footer"] as const).map((place) => (
          <Navigation
            key={place + "-" + site.template?.id}
            place={place}
            publicationId={publication.id}
            pagePaths={linkPaths}
            liveSite={site.published ? siteHref : undefined}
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
  const { publication, notify, record } = useDashboard();
  const canEdit = canEditWebsite(publication);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");

  async function startBlank() {
    if (!canEdit || applying) return;
    setApplying(true);
    setError("");
    try {
      const site = await createBlankWebsite(publication.id);
      onCreated(site);
      record("Created a website draft.");
      notify("Your website draft is ready.");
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
      <Panel className={s.websiteSetup}>
        <span className={s.websiteSetupIcon} aria-hidden="true">
          <Icon name="template" size={44} />
        </span>
        <h2>Set up your website</h2>
        <p>Give readers a place to find your posts and sign up.</p>
        {canEdit ? (
          <div className={s.postsEmptyActions}>
            <Link href="/dashboard/web-templates" className={`${s.button} ${s.primary}`}>
              Choose a template
            </Link>
            <Button onClick={startBlank} disabled={applying}>
              {applying ? "Creating draft…" : "Start from blank"}
            </Button>
          </div>
        ) : (
          <p>Members, Admins and the Owner can create the website.</p>
        )}
        {error && <p role="alert" className={s.error}>{error}</p>}
      </Panel>
      {canEdit && (
        <ol className={s.websiteSteps} aria-label="Website setup steps">
          {[
            { title: "Pick a template", text: "Choose a design or start from blank.", icon: "template" },
            { title: "Make it yours", text: "Add your logo, colors and text.", icon: "edit" },
            { title: "Publish", text: "Go live on your publication’s address.", icon: "globe" },
          ].map(({ title, text, icon }, index) => (
            <li key={title}>
              <span className={s.sitePageIcon}><Icon name={icon} size={18} /></span>
              <div><strong>{index + 1}. {title}</strong><p>{text}</p></div>
            </li>
          ))}
        </ol>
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
