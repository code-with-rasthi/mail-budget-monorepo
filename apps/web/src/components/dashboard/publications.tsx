"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { canEditPublication, toPublication, useAccount } from "@/dashboard/account";
import { DEFAULT_EMAIL_TEMPLATE_ID } from "@/dashboard/data";
import { makeId, type Publication } from "@/dashboard/model";
import { useDashboard } from "@/dashboard/store";
import { api, type ApiError } from "@/lib/api";
import { publicationPostsHref } from "@/lib/editor-routes";
import { replyDefaultNotice } from "@/lib/reply-address";
import { CATEGORIES, siteUrl, slugify, type ApiPublication } from "@/lib/publication";
import { Icon } from "./icon";
import { Badge, Button, Field, Modal, Panel, Search, Tabs } from "./ui";
import s from "./dashboard.module.css";

type PublicationOverview = {
  id: string;
  live: boolean;
  template: { catalogKey: string | null; thumbnailUrl: string | null } | null;
  posts: number;
  subscribers: number | null;
};

const filters = ["All", "Live", "Drafts"] as const;
const count = new Intl.NumberFormat("en-US");

export function PublicationsScreen() {
  const { state, setState } = useDashboard();
  const [filter, setFilter] = useState("All");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [overview, setOverview] = useState<PublicationOverview[]>();
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    api<{ items: PublicationOverview[] }>("/publications/overview")
      .then(({ items }) => {
        if (active) setOverview(items);
      })
      .catch((error: ApiError) => {
        if (active) setLoadError(error.message);
      });
    return () => { active = false; };
  }, [attempt]);

  const publications = state.publications;
  const byId = new Map(overview?.map((entry) => [entry.id, entry]));
  const liveCount = publications.filter(({ id }) => byId.get(id)?.live === true).length;
  const draftCount = publications.filter(({ id }) => byId.get(id)?.live === false).length;
  const counts = [publications.length, liveCount, draftCount];
  const loading = !overview && !loadError && publications.length > 0;
  const term = query.toLowerCase().trim();
  const visible = publications.filter((publication) => {
    const live = byId.get(publication.id)?.live;
    const matchesFilter = filter === "All" || live === (filter === "Live");
    return matchesFilter && [publication.name, publication.slug].some((value) =>
      value.toLowerCase().includes(term),
    );
  });

  function openPublication(id: string) {
    setState((current) => ({ ...current, selectedId: id }));
  }

  const newButton = (
    <Button variant="primary" onClick={() => setCreating(true)}>
      <Icon name="plus" size={15} /> New publication
    </Button>
  );

  return (
    <>
      {publications.length > 0 && (
        <div className={s.publicationsToolbar}>
          <Tabs
            value={filter}
            onChange={setFilter}
            items={(overview ? filters : filters.slice(0, 1)).map((label, index) => ({
              label,
              value: label,
              count: counts[index],
            }))}
          />
          <div className={s.publicationsTools}>
            <Search label="Search publications" value={query} onChange={setQuery} placeholder="Search publications" />
            {newButton}
          </div>
        </div>
      )}
      {loadError && (
        <Panel className={s.publicationsNotice}>
          <p role="alert">Publication status and counts are unavailable. {loadError}</p>
          <Button onClick={() => {
            setLoadError("");
            setAttempt((current) => current + 1);
          }}>Try again</Button>
        </Panel>
      )}
      {loading ? (
        <div className={s.publicationGrid} role="status" aria-label="Loading publications">
          {Array.from({ length: Math.min(publications.length, 3) }, (_, index) => (
            <Panel key={index} className={s.publicationCard}>
              <div className={s.publicationSkeletonCover} aria-hidden="true" />
              <div className={s.publicationSkeletonBody} aria-hidden="true">
                <div /><div /><div />
              </div>
            </Panel>
          ))}
        </div>
      ) : visible.length > 0 ? (
        <div className={s.publicationGrid}>
          {visible.map((publication) => (
            <PublicationCard
              key={publication.id}
              publication={publication}
              overview={byId.get(publication.id)}
              selected={publication.id === state.selectedId}
              onOpen={() => openPublication(publication.id)}
            />
          ))}
        </div>
      ) : (
        <Panel className={s.publicationsEmpty}>
          <span className={s.emptyIcon}><Icon name="publication" size={27} /></span>
          <h2>{publications.length ? "No matching publications" : "Create your first publication"}</h2>
          <p>{publications.length
            ? "Try a different search or filter."
            : "A publication is one newsletter with its own website and subscribers."}</p>
          {publications.length ? (
            <Button onClick={() => { setQuery(""); setFilter("All"); }}>Clear filters</Button>
          ) : newButton}
        </Panel>
      )}
      {publications.length > 0 && !loading && (
        <section className={s.publicationsCreate}>
          <span className={s.sitePageIcon}><Icon name="plus" size={18} /></span>
          <div>
            <h2>Start another publication</h2>
            <p>Each publication has its own website, subscribers and settings.</p>
          </div>
          <Button onClick={() => setCreating(true)}>Create</Button>
        </section>
      )}
      {creating && (
        <CreatePublication
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setOverview((current) => current && [
              ...current.filter((entry) => entry.id !== id),
              { id, live: false, template: null, posts: 0, subscribers: 0 },
            ]);
            setQuery("");
            setFilter("All");
            setLoadError("");
            setAttempt((current) => current + 1);
          }}
        />
      )}
    </>
  );
}

function PublicationCard({ publication, overview, selected, onOpen }: {
  publication: Publication;
  overview?: PublicationOverview;
  selected: boolean;
  onOpen: () => void;
}) {
  const { templates } = useDashboard();
  const [failedCover, setFailedCover] = useState<string>();
  const template = overview?.template;
  const preview = template && (
    templates.find((item) => item.id === template.catalogKey)?.preview?.image ?? template.thumbnailUrl
  );
  const address = new URL(siteUrl(publication.slug));
  const settingsHref = "/dashboard/settings?publication=" + encodeURIComponent(publication.id);

  return (
    <Panel className={s.publicationCard + (selected ? " " + s.publicationSelected : "")}>
      <div className={s.publicationCover}>
        {preview && preview !== failedCover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="" loading="lazy" onError={() => setFailedCover(preview)} />
        ) : (
          <span className={s.publicationCoverMark} aria-hidden="true">
            {publication.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={publication.logoUrl} alt="" loading="lazy" />
            ) : publication.logo}
          </span>
        )}
      </div>
      <div className={s.publicationBody}>
        <div className={s.publicationIdentity}>
          <div>
            <h2>{publication.name}</h2>
            {overview?.live ? (
              <a href={address.href} target="_blank" rel="noreferrer">{address.host}</a>
            ) : <p>{overview ? "Not published yet" : address.host}</p>}
          </div>
          {overview && <Badge status={overview.live ? "Live" : "Draft"} />}
        </div>
        <dl className={s.publicationStats}>
          <div>
            <dt>Subscribers</dt>
            <dd>{overview?.subscribers != null ? count.format(overview.subscribers) : "—"}</dd>
          </div>
          <div>
            <dt>Posts</dt>
            <dd><a href={publicationPostsHref(publication.id)} aria-label={`View posts for ${publication.name}`}>
              {overview ? count.format(overview.posts) : "—"}
            </a></dd>
          </div>
          <div><dt>Open rate</dt><dd aria-label="Open rate unavailable">—</dd></div>
        </dl>
        <div className={s.publicationActions}>
          <Link href="/dashboard" className={s.button + " " + (selected ? s.secondary : s.soft)} onClick={onOpen}>
            {selected ? "Currently open" : "Open"}
          </Link>
          {canEditPublication(publication) && (
            <Link href={settingsHref} className={s.button + " " + s.secondary} onClick={onOpen}>Settings</Link>
          )}
        </div>
      </div>
    </Panel>
  );
}

function CreatePublication({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { state, setState, notify } = useDashboard();
  const { me } = useAccount();
  const [name, setName] = useState("");
  const [customAddress, setCustomAddress] = useState<string>();
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [availability, setAvailability] = useState<{ slug: string; available: boolean }>();
  const [error, setError] = useState<ApiError>();
  const [busy, setBusy] = useState(false);
  const address = customAddress ?? slugify(name);
  const validAddress = address.length >= 3 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(address);
  const checked = availability?.slug === address ? availability : undefined;

  useEffect(() => {
    if (!validAddress) return;
    let active = true;
    const timer = setTimeout(() => {
      api<{ slug: string; available: boolean }>("/publications/slug-availability?slug=" + encodeURIComponent(address))
        .then((result) => { if (active) setAvailability(result); })
        .catch(() => { if (active) setAvailability(undefined); });
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [address, validAddress]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const source = state.publications.find(({ id }) => id === sourceId);
    setBusy(true);
    setError(undefined);
    try {
      const created = await api<ApiPublication>("/publications", {
        method: "POST",
        body: {
          name: name.trim(),
          slug: address,
          description: description.trim() || null,
          category: category || null,
          brandColor: source?.color,
          onboardingCompleted: true,
        },
      });
      const publication = toPublication(created, me);
      setState((current) => ({
        ...current,
        selectedId: publication.id,
        publications: [...current.publications, publication],
        members: [...current.members, {
          id: makeId("member"),
          publicationId: publication.id,
          name: me.name ?? me.email,
          email: me.email,
          role: "Owner",
        }],
        selectedWeb: { ...current.selectedWeb, [publication.id]: "cloudline" },
        selectedEmail: { ...current.selectedEmail, [publication.id]: DEFAULT_EMAIL_TEMPLATE_ID },
      }));
      onCreated(publication.id);
      notify(publication.name + " created and selected.");
      onClose();
    } catch (failure) {
      setError(failure as ApiError);
      setBusy(false);
    }
  }

  const slugError = error?.field("slug");
  const nameError = error?.field("name");
  const addressHint = checked?.available
    ? new URL(siteUrl(address)).host + " is available."
    : new URL(siteUrl(address || "your-publication")).host;

  return (
    <Modal title="New publication" onClose={() => { if (!busy) onClose(); }}>
      <p className={s.publicationDialogIntro}>It gets its own website, subscribers and settings.</p>
      <form onSubmit={create}>
        <Field label="Publication name" error={nameError}>
          <input required maxLength={100} placeholder="Weekend Reads" value={name} onChange={(event) => {
            setName(event.target.value);
            setError(undefined);
          }} disabled={busy} aria-invalid={!!nameError || undefined} />
        </Field>
        <Field label="Web address" hint={addressHint} error={slugError ?? (checked?.available === false ? "This web address is unavailable." : undefined)}>
          <input name="slug" required minLength={3} maxLength={40} pattern="[a-z0-9]+(-[a-z0-9]+)*" spellCheck={false} autoCapitalize="none"
            value={address} placeholder="weekend-reads" disabled={busy} aria-invalid={!!slugError || checked?.available === false || undefined}
            onChange={(event) => { setCustomAddress(event.target.value.toLowerCase()); setError(undefined); }} />
        </Field>
        <Field label="Copy settings from" hint="Copies the description, category and brand color.">
          <select value={sourceId} disabled={busy} onChange={(event) => {
            const source = state.publications.find(({ id }) => id === event.target.value);
            setSourceId(event.target.value);
            setDescription(source?.description ?? "");
            setCategory(source?.category ?? "");
          }}>
            <option value="">Start fresh</option>
            {state.publications.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
          </select>
        </Field>
        <details className={s.publicationOptional}>
          <summary>Optional details</summary>
          <div className={s.fieldStack}>
            <Field label="Description">
              <textarea maxLength={500} value={description} disabled={busy} onChange={(event) => setDescription(event.target.value)} />
            </Field>
            <Field label="Category">
              <select value={category} disabled={busy} onChange={(event) => setCategory(event.target.value)}>
                <option value="">Choose a category</option>
                {CATEGORIES.map((item) => <option key={item}>{item}</option>)}
                {category && !CATEGORIES.includes(category) && <option>{category}</option>}
              </select>
            </Field>
          </div>
        </details>
        {error && !slugError && !nameError && <p className={s.error} role="alert">{error.message}</p>}
        <p className={s.publicationDialogIntro}>{replyDefaultNotice(me.email)}</p>
        <div className={s.formActions}>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || !name.trim() || !validAddress || checked?.available === false}>
            {busy ? "Creating…" : "Create publication"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
