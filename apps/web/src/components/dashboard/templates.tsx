"use client";
import Link from "next/link";
import Image from "next/image";
import { useState } from "react";
import { useDashboard } from "@/dashboard/store";
import {
  applyWebsiteTemplate,
  canEditWebsite,
  catalogCard,
  createBlankWebsite,
  useWebCatalog,
  useWebsiteOverview,
} from "@/dashboard/website-api";
import type { ApiError } from "@/lib/api";
import type { DashboardTemplate } from "@/dashboard/model";
import { publicationEditorHref, publicationWebsiteHref } from "@/lib/editor-routes";
import { Icon } from "./icon";
import { Button, Badge, Modal, Tabs, Empty, DemoNote } from "./ui";
import s from "./dashboard.module.css";
export function TemplateVisual({
  template,
  large = false,
}: {
  template: DashboardTemplate;
  large?: boolean;
}) {
  return (
    <div
      className={
        s.templateVisual +
        (template.style === "studio"
          ? " " + s.studioVisual
          : template.style === "letter" || template.kind === "Newsletter"
            ? " " + s.letterVisual
            : "")
      }
      data-large={large}
      data-preview-path={template.preview?.href}
    >
      {template.preview ? (
        <Image
          width={1200}
          height={800}
          src={template.preview.image}
          alt={template.name + " website preview"}
          sizes={large ? "(max-width: 720px) 100vw, 720px" : "(max-width: 720px) 100vw, 400px"}
          unoptimized={template.preview.image.endsWith(".svg")}
        />
      ) : template.style === "letter" || template.kind === "Newsletter" ? (
        <div className={s.letterPaper}>
          <small>Your Publication</small>
          <h3>
            A little perspective.
            <br />A few good reads.
          </h3>
          <p>A NOTE FROM THE EDITOR</p>
          <hr />
          <p>
            Hello, curious minds. Welcome to your weekly pause. Here are the stories and ideas we
            couldn’t stop thinking about.
          </p>
          <i />
          <p>The best stories begin with a little curiosity.</p>
        </div>
      ) : (
        <>
          <div className={s.mockSiteHeader}>
            <strong>YOUR PUBLICATION</strong>
            <span>Stories &nbsp; About &nbsp; Subscribe</span>
          </div>
          <div className={s.mockHero}>
            <div>
              <h3>
                {template.style === "studio" ? (
                  <>
                    Better ideas.
                    <br />
                    Meaningful
                    <br />
                    experiences.
                  </>
                ) : (
                  <>
                    Beyond the
                    <br />
                    ordinary.
                  </>
                )}
              </h3>
              <p>
                Stories for a different perspective.
                <br />A publication for curious minds.
              </p>
              <i />
            </div>
            <div className={s.mockArt} />
          </div>
          <div className={s.mockCards}>
            <i />
            <i />
            <i />
          </div>
        </>
      )}
    </div>
  );
}
export function TemplateCard({
  template,
  onPreview,
  selected = false,
  onSelect,
  onDuplicate,
  selectDisabled = false,
}: {
  template: DashboardTemplate;
  onPreview: () => void;
  selected?: boolean;
  onSelect?: () => void;
  onDuplicate?: () => void;
  selectDisabled?: boolean;
}) {
  return (
    <article className={s.templateCard + (selected ? " " + s.templateSelection : "")}>
      <button
        type="button"
        className={s.templatePreviewButton}
        aria-label={"Preview " + template.name}
        onClick={onPreview}
      >
        <TemplateVisual template={template} />
      </button>
      <div className={s.templateCardInfo}>
        <div className={s.inlineTitle}>
          <h3>{template.name}</h3>
          {template.publicationId && <Badge status="Owned">Yours</Badge>}
        </div>
        <p>{template.description}</p>
        <div>
          {selected ? (
            <span className={s.selectedLabel}>
              <Icon name="check" size={14} />
              Selected
            </span>
          ) : (
            <Button onClick={onSelect ?? onPreview} disabled={!!onSelect && selectDisabled}>
              {onSelect ? "Use template" : "Explore template"}
              <Icon name="arrow" size={13} />
            </Button>
          )}
          <Button
            variant="ghost"
            aria-label={onDuplicate ? "Duplicate " + template.name : "Preview " + template.name}
            onClick={onDuplicate ?? onPreview}
          >
            <Icon name={onDuplicate ? "copy" : "eye"} size={15} />
          </Button>
        </div>
      </div>
    </article>
  );
}
export function TemplatePreview({
  template,
  onClose,
  onSelect,
  live = false,
}: {
  template: DashboardTemplate;
  onClose: () => void;
  onSelect?: () => void;
  /** A real catalog design (applied through the API) rather than a demo preference. */
  live?: boolean;
}) {
  const website = template.kind !== "Newsletter";
  const supported = !!template.preview;
  return (
    <Modal title={template.name + " preview"} onClose={onClose} wide>
      <TemplateVisual template={template} large />
      <p className={s.muted} style={{ marginTop: 18 }}>
        {template.description}
      </p>
      <div className={s.info} style={{ marginTop: 16 }}>
        {live
          ? "Using this design creates your website's pages, header and footer from it."
          : website && supported
            ? template.name +
              " has a full website preview. The editor opens its existing independent workspace."
            : "This is a dashboard concept preview. Selecting it updates your demo preference; an editable version is not connected yet."}
      </div>
      <div className={s.previewActions}>
        {supported && (
          <Link
            href={template.preview!.href}
            target="_blank"
            className={s.button + " " + s.secondary}
          >
            Full website preview
            <Icon name="external" size={13} />
          </Link>
        )}
        {!website && (
          <Link href="/content" className={s.button + " " + s.secondary}>
            Open newsletter workspace
            <Icon name="external" size={13} />
          </Link>
        )}
        {onSelect && (
          <Button variant="primary" onClick={onSelect}>
            {live ? "Use this design" : "Select for demo"}
          </Button>
        )}
      </div>
      {!live && <DemoNote />}
    </Modal>
  );
}
const COLLECTIONS = ["Editorial", "Loud & Clear", "Personal"] as const;
const TEMPLATE_TAGS = ["All", "Newsletter", "Personal", "Blog"] as const;
type TemplateTag = (typeof TEMPLATE_TAGS)[number];

function matchesTemplateTag(template: DashboardTemplate, tag: TemplateTag) {
  return tag === "All" || !!template.tags?.includes(tag);
}

function WebTemplatesLoading() {
  return (
    <div role="status">
      <span className={s.srOnly}>Loading designs…</span>
      <div className={s.webTemplateLoading} aria-hidden="true">
        <div className={s.featuredTemplate}>
          <div className={s.templateSkeletonVisual} />
          <div className={s.featuredInfo}>
            <i /><i /><i />
          </div>
        </div>
        <div className={s.galleryGrid}>
          {Array.from({ length: 3 }, (_, index) => (
            <div className={s.galleryCard} key={index}>
              <div className={s.templateSkeletonVisual} />
              <div className={s.galleryCardBody}><i /><i /></div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function GalleryCard({
  template,
  inUse,
  canUse,
  busy,
  disabled,
  editorHref,
  onPreview,
  onUse,
}: {
  template: DashboardTemplate;
  inUse: boolean;
  canUse: boolean;
  busy: boolean;
  disabled: boolean;
  editorHref: string;
  onPreview: () => void;
  onUse: () => void;
}) {
  return (
    <article className={s.galleryCard} aria-label={template.name} data-in-use={inUse || undefined}>
      <button type="button" className={s.templatePreviewButton} onClick={onPreview} aria-label={"Preview " + template.name}>
        <TemplateVisual template={template} />
      </button>
      <div className={s.galleryCardBody}>
        <div className={s.galleryLabel}>
          <h3>{template.name}</h3>
          {!!template.tags?.length && <p>{template.tags.join(" · ")}</p>}
        </div>
        <div className={s.galleryActions}>
          {inUse ? (
            <>
              <Badge status="Published">In use</Badge>
              {canUse && <a href={editorHref} className={`${s.button} ${s.secondary}`}>Customise</a>}
            </>
          ) : canUse && (
            <Button variant="soft" onClick={onUse} disabled={disabled}>
              {busy ? "Applying…" : "Use template"}
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}
export function WebTemplatesScreen() {
  const { publication, templates, notify, record } = useDashboard();
  const catalog = useWebCatalog();
  const { load: site, set: setSite, reload: reloadSite } = useWebsiteOverview(publication.id);
  const canUse = canEditWebsite(publication);
  const [tag, setTag] = useState<TemplateTag>("All");
  const [sort, setSort] = useState("name-asc");
  const [explore, setExplore] = useState<string | null>(null);
  const [preview, setPreview] = useState<DashboardTemplate | null>(null);
  const [replacing, setReplacing] = useState<DashboardTemplate | null>(null);
  const [applying, setApplying] = useState<string | null>(null);
  const [startingBlank, setStartingBlank] = useState(false);
  const [error, setError] = useState("");

  if (catalog.state === "error" || site.state === "error")
    return (
      <Empty
        title="Designs couldn't be loaded"
        description={
          catalog.state === "error" ? catalog.message : (site as { message: string }).message
        }
      >
        <Button onClick={() => window.location.reload()}>Try again</Button>
      </Empty>
    );

  const loading = catalog.state === "loading" || site.state === "loading";
  const website = site.state === "ready" ? site.value : null;
  const samples = templates.filter((t) => t.kind !== "Newsletter" && t.publicationId === null);
  const entries = catalog.state === "ready" ? [...catalog.value] : [];
  entries.sort((a, b) => {
    if (sort === "name-desc") return b.name.localeCompare(a.name);
    if (sort === "recent") return (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");
    return a.name.localeCompare(b.name);
  });
  const real = entries.map((template) => catalogCard(template, samples));
  const activeTemplate = website?.template;
  const current = activeTemplate
    ? (real.find((t) => t.id === activeTemplate.id) ??
      catalogCard({ ...activeTemplate, description: null }, samples))
    : null;
  const shown = real.filter((template) => matchesTemplateTag(template, tag));
  const editorHref = publicationEditorHref(publication.id);
  const latestPageEdit = website?.pages.reduce((latest, page) =>
    Math.max(latest, Date.parse(page.updatedAt) || 0), 0) ?? 0;

  async function apply(t: DashboardTemplate, replace: boolean) {
    if (!canUse || applying || startingBlank) return;
    setApplying(t.id);
    setError("");
    try {
      const next = await applyWebsiteTemplate(publication.id, t.id, replace);
      setSite(next);
      notify(
        replace
          ? t.name + " applied. Your live site changes when you publish."
          : t.name + " is now your website design.",
      );
      record("Applied the " + t.name + " website design.");
      setReplacing(null);
      setPreview(null);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setApplying(null);
    }
  }
  async function startBlank() {
    if (!canUse || website || applying || startingBlank) return;
    setStartingBlank(true);
    setError("");
    try {
      setSite(await createBlankWebsite(publication.id));
      notify("Your website draft is ready.");
      record("Created a website draft.");
    } catch (err) {
      const problem = err as ApiError;
      if (problem.code === "website_exists") reloadSite();
      else setError(problem.message);
    } finally {
      setStartingBlank(false);
    }
  }
  function use(t: DashboardTemplate) {
    if (!canUse || applying || startingBlank || t.id === current?.id) return;
    // Replacing a website's pages needs a clear yes first.
    if (website?.pages.length) {
      setPreview(null);
      setReplacing(t);
    }
    else void apply(t, false);
  }
  function openPreview(t: DashboardTemplate) {
    if (t.preview) window.open(t.preview.href, "_blank", "noopener");
    else setPreview(t);
  }
  const rows = COLLECTIONS.map((name) => ({
    name,
    items: shown.filter((t) => (t.collection ?? "Editorial") === name),
  })).filter((row) => row.items.length && (!explore || row.name === explore));
  return (
    <>
      <div className={`${s.toolbar} ${s.webTemplatesToolbar}`}>
        <Tabs
          items={TEMPLATE_TAGS.map((value) => ({
            value, label: value,
            count: loading ? undefined : real.filter((template) => matchesTemplateTag(template, value)).length,
          }))}
          value={tag}
          onChange={(v) => {
            setTag(v as TemplateTag);
            setExplore(null);
          }}
        />
        <label className={s.webTemplateSort}>
          Sort by
          <select value={sort} onChange={(event) => setSort(event.target.value)} disabled={loading}>
            <option value="name-asc">Name A–Z</option>
            <option value="name-desc">Name Z–A</option>
            <option value="recent">Recently updated</option>
          </select>
        </label>
      </div>
      {loading ? (
        <WebTemplatesLoading />
      ) : (
        <>
          {error && !replacing && (
            <p className={s.error} role="alert">
              {error}
            </p>
          )}
          {!canUse && (
            <p className={s.info}>Only Members, Admins and the Owner can change the website design.</p>
          )}
          {current && !explore && (
            <div className={s.featuredTemplate}>
              <button
                type="button"
                className={s.featuredVisual}
                aria-label={"Preview current template " + current.name}
                onClick={() => openPreview(current)}
              >
                <TemplateVisual template={current} large />
              </button>
              <section className={s.featuredInfo}>
                <Badge status="Published">In use</Badge>
                <h2>{current.name}</h2>
                {current.description && <p>{current.description}</p>}
                <dl className={s.featuredStats}>
                  <div><dt>Website pages</dt><dd>{website?.pages.length ?? 0}</dd></div>
                  <div><dt>Last page edit</dt><dd>{latestPageEdit ? new Date(latestPageEdit).toLocaleDateString() : "—"}</dd></div>
                  <div><dt>Unpublished changes</dt><dd>{website?.hasUnpublishedChanges ? "Yes" : "None"}</dd></div>
                </dl>
                <div className={s.featuredActions}>
                  {canUse && (
                    <a
                      href={editorHref}
                      className={s.button + " " + s.primary}
                    >
                      Customise
                    </a>
                  )}
                  <Button onClick={() => openPreview(current)}>Preview</Button>
                </div>
              </section>
            </div>
          )}
          {!current && !explore && (
            <section className={s.templateSetup}>
              <span className={s.websiteSetupIcon} aria-hidden="true"><Icon name="template" size={38} /></span>
              <div>
                <h2>{website ? "Pick a template for your website" : "Pick your first template"}</h2>
                <p>Preview the designs below to see how each one presents your posts.</p>
              </div>
              {canUse && (website ? (
                <Link href={publicationWebsiteHref(publication.id)} className={`${s.button} ${s.secondary}`}>
                  Manage website draft
                </Link>
              ) : (
                <Button onClick={startBlank} disabled={startingBlank || !!applying}>
                  {startingBlank ? "Creating draft…" : "Start from blank"}
                </Button>
              ))}
            </section>
          )}
          {explore && (
            <button className={s.textLink} onClick={() => setExplore(null)}>
              <Icon name="arrow" size={13} />
              Back to all templates
            </button>
          )}
          {rows.map((row) => {
            const limit = explore ? row.items.length : 6;
            return (
              <section className={s.galleryRow} key={row.name}>
                <div className={s.sectionHeader}>
                  <h2>{row.name}</h2>
                  {!explore && row.items.length > limit && (
                    <button className={s.textLink} onClick={() => setExplore(row.name)}>
                      Explore all
                      <Icon name="arrow" size={13} />
                    </button>
                  )}
                </div>
                <div className={s.galleryGrid}>
                  {row.items.slice(0, limit).map((t) => (
                    <GalleryCard
                      key={t.id}
                      template={t}
                      inUse={t.id === current?.id}
                      canUse={canUse}
                      busy={applying === t.id}
                      disabled={!!applying || startingBlank}
                      editorHref={editorHref}
                      onPreview={() => openPreview(t)}
                      onUse={() => use(t)}
                    />
                  ))}
                </div>
              </section>
            );
          })}
          {!rows.length && (
            <Empty
              title={"No " + tag.toLowerCase() + " templates yet"}
              description="More designs are on the way. Browse all templates in the meantime."
            >
              <Button onClick={() => setTag("All")}>Show all templates</Button>
            </Empty>
          )}
          {preview && (
            <TemplatePreview
              template={preview}
              onClose={() => setPreview(null)}
              onSelect={canUse && preview.id !== current?.id ? () => use(preview) : undefined}
              live
            />
          )}
          {replacing && (
            <Modal title={"Switch to " + replacing.name + "?"} onClose={() => {
              if (!applying) setReplacing(null);
            }}>
              <p className={s.muted}>
                Your website’s pages, header and footer will be replaced with {replacing.name}’s. Edits
                you made to those pages are lost. Your posts and subscribers stay in your publication.
              </p>
              <p className={s.templateSwitchNote}>
                <Icon name="clock" size={16} />
                Your live site keeps showing the current design until you publish.
              </p>
              {error && <p className={s.error} role="alert">{error}</p>}
              <div className={s.formActions}>
                <Button onClick={() => setReplacing(null)} disabled={!!applying}>
                  {current ? "Keep " + current.name : "Keep current draft"}
                </Button>
                <Button variant="danger" onClick={() => apply(replacing, true)} disabled={!!applying}>
                  {applying ? "Applying…" : "Switch template"}
                </Button>
              </div>
            </Modal>
          )}
        </>
      )}
    </>
  );
}
