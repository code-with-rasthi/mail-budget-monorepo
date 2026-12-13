"use client";
import Link from "next/link";
import Image from "next/image";
import { useState } from "react";
import { useDashboard } from "@/dashboard/store";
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
}: {
  template: DashboardTemplate;
  onClose: () => void;
  onSelect?: () => void;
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
        {website && supported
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
            Select for demo
          </Button>
        )}
      </div>
      <DemoNote />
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
  onPreview,
  onUse,
}: {
  template: DashboardTemplate;
  inUse: boolean;
  onPreview: () => void;
  onUse: () => void;
}) {
  return (
    <article className={s.galleryCard} aria-label={template.name}>
      <TemplateVisual template={template} />
      {inUse && <Badge status="Published">In Use</Badge>}
      <div className={s.galleryActions}>
        <Button variant="primary" onClick={onUse} disabled={inUse}>
          {inUse ? "In Use" : "Use Template"}
        </Button>
        <Button onClick={onPreview}>Preview</Button>
      </div>
    </article>
  );
}
export function WebTemplatesScreen() {
  const { publication, state, setState, templates, notify, record } = useDashboard();
  const [tag, setTag] = useState("All");
  const [explore, setExplore] = useState<string | null>(null);
  const [preview, setPreview] = useState<DashboardTemplate | null>(null);
  const web = templates.filter((t) => t.kind !== "Newsletter");
  const current = web.find((t) => t.id === state.selectedWeb[publication.id]) ?? web[0];
  const shown = web.filter(
    (t) => tag === "All" || t.tags?.includes(tag as NonNullable<DashboardTemplate["tags"]>[number]),
  );
  function use(t: DashboardTemplate) {
    setState((st) => ({ ...st, selectedWeb: { ...st.selectedWeb, [publication.id]: t.id } }));
    notify(t.name + " is now your website template in this demo.");
    record("Selected " + t.name + " as the demo website design.");
    setPreview(null);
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
      {current && !explore && (
        <div className={s.featuredTemplate}>
          <button
            type="button"
            className={s.featuredVisual}
            aria-label={"Preview " + current.name}
            onClick={() => openPreview(current)}
          >
            <TemplateVisual template={current} large />
          </button>
          <section className={s.featuredInfo}>
            <Badge status="Published">In Use</Badge>
            <h2>{current.name}</h2>
            <p>{current.description}</p>
            <div className={s.featuredActions}>
              <Link href="/editor" className={s.button + " " + s.primary}>
                Customise
              </Link>
              <Button onClick={() => openPreview(current)}>Preview</Button>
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
          onSelect={() => use(preview)}
        />
      )}
    </>
  );
}
