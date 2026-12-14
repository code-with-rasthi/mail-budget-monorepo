"use client";
import Link from "next/link";
import Image from "next/image";
import { useState } from "react";
import { useDashboard } from "@/dashboard/store";
import {
  canEditWebsite,
  catalogCard,
  useWebCatalog,
  useWebsiteOverview,
  type WebsiteOverview,
} from "@/dashboard/website-api";
import { api, type ApiError } from "@/lib/api";
import { makeId, type DashboardTemplate } from "@/dashboard/model";
import { Icon } from "./icon";
import { Button, Badge, Modal, Search, Tabs, Empty, PageIntro, DemoNote } from "./ui";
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
    >
      {template.preview ? (
        <Image
          width={1200}
          height={800}
          src={template.preview.image}
          alt={template.name + " website preview"}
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
}: {
  template: DashboardTemplate;
  onPreview: () => void;
  selected?: boolean;
  onSelect?: () => void;
  onDuplicate?: () => void;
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
            <Button onClick={onSelect ?? onPreview}>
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
export function TemplatesScreen({ kind }: { kind: "Web" | "Newsletter" }) {
  const { publication, state, setState, templates, notify, record } = useDashboard();
  const [tab, setTab] = useState("default");
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<DashboardTemplate | null>(null);
  const items = templates.filter(
    (t) =>
      (kind === "Web" ? t.kind !== "Newsletter" : t.kind === "Newsletter") &&
      (tab === "default" ? t.publicationId === null : t.publicationId === publication.id) &&
      t.name.toLowerCase().includes(search.toLowerCase()),
  );
  const selectedId = (kind === "Web" ? state.selectedWeb : state.selectedEmail)[publication.id];
  function select(t: DashboardTemplate) {
    setState((st) => ({
      ...st,
      [kind === "Web" ? "selectedWeb" : "selectedEmail"]: {
        ...(kind === "Web" ? st.selectedWeb : st.selectedEmail),
        [publication.id]: t.id,
      },
    }));
    notify(t.name + " selected in this demo. Your editor workspace is independent.");
    record(
      "Selected " + t.name + " as the demo " + (kind === "Web" ? "website" : "email") + " design.",
    );
    setPreview(null);
  }
  function duplicate(t: DashboardTemplate) {
    const copy = {
      ...t,
      id: makeId("template"),
      publicationId: publication.id,
      name: t.name + " copy",
    };
    setState((st) => ({ ...st, templates: [...st.templates, copy] }));
    setTab("mine");
    notify("Template copied to this publication’s demo collection.");
  }
  return (
    <>
      <PageIntro
        description={
          kind === "Web"
            ? "A beautiful home for your stories. Find a look that feels like you."
            : "Give every edition a familiar feel. Start with a design, make it yours."
        }
      >
        <Link href={kind === "Web" ? "/editor" : "/content"} className={s.button + " " + s.primary}>
          Open {kind === "Web" ? "website" : "newsletter"} editor
          <Icon name="external" size={14} />
        </Link>
      </PageIntro>
      <div className={s.toolbar}>
        <Tabs
          items={[
            { value: "default", label: "Default templates" },
            { value: "mine", label: "My templates" },
          ]}
          value={tab}
          onChange={setTab}
        />
        <Search value={search} onChange={setSearch} placeholder="Search templates" />
      </div>
      {items.length ? (
        <div className={s.templateGrid}>
          {items.map((t) => (
            <TemplateCard
              key={t.id}
              template={t}
              selected={selectedId === t.id}
              onPreview={() => setPreview(t)}
              onSelect={() => select(t)}
              onDuplicate={() => duplicate(t)}
            />
          ))}
        </div>
      ) : (
        <Empty
          title={search ? "No matching templates" : "Your collection starts here"}
          description={
            search
              ? "Try a different name or switch collections."
              : "Duplicate a default template to add an independent demo copy to your collection."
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
      <DemoNote>
        Template selections and copies stay in this dashboard. Existing editor templates and saved
        documents remain separate.
      </DemoNote>
      {preview && (
        <TemplatePreview
          template={preview}
          onClose={() => setPreview(null)}
          onSelect={() => select(preview)}
        />
      )}
    </>
  );
}

const COLLECTIONS = ["Editorial", "Loud & Clear", "Personal"] as const;
function GalleryCard({
  template,
  inUse,
  available,
  canUse,
  busy,
  onPreview,
  onUse,
}: {
  template: DashboardTemplate;
  inUse: boolean;
  available: boolean;
  canUse: boolean;
  busy: boolean;
  onPreview: () => void;
  onUse: () => void;
}) {
  return (
    <article className={s.galleryCard} aria-label={template.name}>
      <TemplateVisual template={template} />
      {inUse ? (
        <Badge status="Published">In Use</Badge>
      ) : (
        !available && <Badge status="Draft">Coming soon</Badge>
      )}
      <div className={s.galleryActions}>
        <Button
          variant="primary"
          onClick={onUse}
          disabled={inUse || !available || !canUse || busy}
          title={!available ? "This design isn't ready yet" : undefined}
        >
          {inUse ? "In Use" : busy ? "Applying…" : available ? "Use Template" : "Coming soon"}
        </Button>
        <Button onClick={onPreview}>Preview</Button>
      </div>
    </article>
  );
}
export function WebTemplatesScreen() {
  const { publication, templates, notify, record } = useDashboard();
  const catalog = useWebCatalog();
  const { load: site, set: setSite } = useWebsiteOverview(publication.id);
  const canUse = canEditWebsite(publication);
  const [tag, setTag] = useState("All");
  const [explore, setExplore] = useState<string | null>(null);
  const [preview, setPreview] = useState<DashboardTemplate | null>(null);
  const [replacing, setReplacing] = useState<DashboardTemplate | null>(null);
  const [applying, setApplying] = useState<string | null>(null);
  const [error, setError] = useState("");

  if (catalog.state === "loading" || site.state === "loading")
    return <p className={s.pageStatus}>Loading designs…</p>;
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

  const website = site.value;
  const samples = templates.filter((t) => t.kind !== "Newsletter" && t.publicationId === null);
  const real = catalog.value.map((t) => catalogCard(t, samples));
  const realKeys = new Set(catalog.value.map((t) => t.catalogKey));
  // Designs shown in the dashboard that the server can't apply yet.
  const upcoming = samples.filter((t) => !realKeys.has(t.id));
  const available = new Set(real.map((t) => t.id));
  const web = [...real, ...upcoming];
  const current = website?.template
    ? (real.find((t) => t.id === website.template!.id) ??
      catalogCard({ ...website.template, description: null }, samples))
    : null;
  const featured = current ?? real[0];
  const shown = web.filter(
    (t) => tag === "All" || t.tags?.includes(tag as NonNullable<DashboardTemplate["tags"]>[number]),
  );

  async function apply(t: DashboardTemplate, replace: boolean) {
    setApplying(t.id);
    setError("");
    try {
      const next = await api<WebsiteOverview>(
        "/publications/" + publication.id + "/website/apply-template",
        { method: "POST", body: { templateId: t.id, replace } },
      );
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
  function use(t: DashboardTemplate) {
    // Replacing a website's pages needs a clear yes first.
    if (website?.pages.length) setReplacing(t);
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
      <div className={s.toolbar + " " + s.largeTabs}>
        <Tabs
          items={["All", "Newsletter", "Personal", "Blog"].map((v) => ({ value: v, label: v }))}
          value={tag}
          onChange={(v) => {
            setTag(v);
            setExplore(null);
          }}
        />
      </div>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      {!canUse && (
        <p className={s.info}>Only owners, admins and editors can change the website design.</p>
      )}
      {featured && !explore && (
        <div className={s.featuredTemplate}>
          <button
            type="button"
            className={s.featuredVisual}
            aria-label={"Preview " + featured.name}
            onClick={() => openPreview(featured)}
          >
            <TemplateVisual template={featured} large />
          </button>
          <section className={s.featuredInfo}>
            {current ? (
              <Badge status="Published">In Use</Badge>
            ) : (
              <Badge status="Draft">No design yet</Badge>
            )}
            <h2>{featured.name}</h2>
            <p>
              {current
                ? featured.description
                : "Your website starts from a design. Pick one to create its pages, header and footer. You can change everything afterwards."}
            </p>
            <div className={s.featuredActions}>
              {current ? (
                <a
                  href={"/editor?publication=" + publication.id}
                  className={s.button + " " + s.primary}
                >
                  Customise
                </a>
              ) : (
                <Button
                  variant="primary"
                  onClick={() => use(featured)}
                  disabled={!canUse || !!applying}
                >
                  {applying === featured.id ? "Applying…" : "Use " + featured.name}
                </Button>
              )}
              <Button onClick={() => openPreview(featured)}>Preview</Button>
            </div>
          </section>
        </div>
      )}
      {explore && (
        <button className={s.textLink} onClick={() => setExplore(null)}>
          <Icon name="arrow" size={13} />
          Back to all templates
        </button>
      )}
      {rows.map((row) => {
        const limit = explore ? row.items.length : 3;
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
                  available={available.has(t.id)}
                  canUse={canUse}
                  busy={applying === t.id}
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
          onSelect={available.has(preview.id) && canUse ? () => use(preview) : undefined}
          live={available.has(preview.id)}
        />
      )}
      {replacing && (
        <Modal title={"Switch to " + replacing.name + "?"} onClose={() => setReplacing(null)}>
          <p className={s.muted}>
            Your website’s pages, header and footer will be replaced with {replacing.name}’s. Edits
            you made to them are lost. Your live site keeps showing the current design until you
            publish.
          </p>
          <div className={s.formActions}>
            <Button onClick={() => setReplacing(null)} disabled={!!applying}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => apply(replacing, true)} disabled={!!applying}>
              {applying ? "Applying…" : "Replace pages"}
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
