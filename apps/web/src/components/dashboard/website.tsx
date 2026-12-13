"use client";
import Link from "next/link";
import { useState } from "react";
import { useDashboard } from "@/dashboard/store";
import { createWebsiteSettings } from "@/dashboard/data";
import { makeId, type NavLink, type WebsiteSettings } from "@/dashboard/model";
import { Icon } from "./icon";
import { Badge, Button, Field, Modal, Panel } from "./ui";
import { TemplateVisual } from "./templates";
import s from "./dashboard.module.css";

const sitePages = ["Home", "Newsletters", "About", "Subscribe"];
type Place = "header" | "footer";

function useWebsite() {
  const { state, setState, publication } = useDashboard();
  const site =
    state.websites[publication.id] ??
    createWebsiteSettings(publication.id, publication.name, publication.description);
  // Every edit counts as one change waiting to be published.
  function update(change: (site: WebsiteSettings) => Partial<WebsiteSettings>) {
    setState((st) => {
      const current =
        st.websites[publication.id] ??
        createWebsiteSettings(publication.id, publication.name, publication.description);
      return {
        ...st,
        websites: {
          ...st.websites,
          [publication.id]: {
            ...current,
            ...change(current),
            unpublishedChanges: current.unpublishedChanges + 1,
          },
        },
      };
    });
  }
  return { site, update };
}

function LinkForm({ place, link, onClose }: { place: Place; link?: NavLink; onClose: () => void }) {
  const { update } = useWebsite();
  const { notify } = useDashboard();
  const [error, setError] = useState("");
  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const label = String(data.get("label")).trim();
    const raw = String(data.get("href")).trim();
    if (!label) return setError("Give this link a name.");
    if (!raw) return setError("Add a destination, such as /about or https://example.com.");
    const href = /^(https?:\/\/|mailto:|\/)/.test(raw) ? raw : "/" + raw;
    update((site) => ({
      [place]: link
        ? site[place].map((l) => (l.id === link.id ? { ...l, label, href } : l))
        : [...site[place], { id: makeId("link"), label, href, visible: true }],
    }));
    notify("Link saved. Publish your changes to update the demo website.");
    onClose();
  }
  function remove() {
    if (!link) return;
    update((site) => ({ [place]: site[place].filter((l) => l.id !== link.id) }));
    notify("Link removed. Publish your changes to update the demo website.");
    onClose();
  }
  return (
    <Modal
      title={(link ? "Edit " : "Add ") + (place === "header" ? "header" : "footer") + " link"}
      onClose={onClose}
    >
      <form onSubmit={save}>
        <Field label="Link name">
          <input name="label" defaultValue={link?.label} maxLength={40} placeholder="About" />
        </Field>
        <Field label="Destination">
          <input name="href" defaultValue={link?.href} maxLength={300} placeholder="/about" />
        </Field>
        {error && (
          <p role="alert" className={s.error}>
            {error}
          </p>
        )}
        <div className={s.formActions}>
          {link && (
            <Button variant="danger" onClick={remove}>
              Remove link
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Save link
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Navigation({ place, links }: { place: Place; links: NavLink[] }) {
  const { update } = useWebsite();
  const [editing, setEditing] = useState<NavLink | "new" | null>(null);
  const title = place === "header" ? "Header Navigation" : "Footer Navigation";
  return (
    <Panel className={s.navPanel}>
      <table className={s.navTable}>
        <thead>
          <tr>
            <th scope="col">{title}</th>
            <th scope="col">Destination</th>
            <th scope="col">
              <button className={s.addLink} onClick={() => setEditing("new")}>
                <Icon name="plus" size={14} />
                Add Link
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {links.map((link) => (
            <tr key={link.id} data-hidden={!link.visible}>
              <td>{link.label}</td>
              <td>{link.href}</td>
              <td>
                <div className={s.navActions}>
                  <button
                    className={s.editButton}
                    aria-pressed={link.visible}
                    aria-label={(link.visible ? "Hide " : "Show ") + link.label + " in " + place}
                    title={link.visible ? "Shown in menu. Click to hide" : "Hidden. Click to show"}
                    onClick={() =>
                      update((site) => ({
                        [place]: site[place].map((l) =>
                          l.id === link.id ? { ...l, visible: !l.visible } : l,
                        ),
                      }))
                    }
                  >
                    <Icon name={link.visible ? "eye" : "eyeOff"} size={16} />
                  </button>
                  <button
                    className={s.editButton}
                    aria-label={"Edit " + link.label}
                    title="Edit link"
                    onClick={() => setEditing(link)}
                  >
                    <Icon name="edit" size={16} />
                  </button>
                </div>
              </td>
            </tr>
          ))}
          {!links.length && (
            <tr>
              <td colSpan={3} className={s.muted}>
                No links yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {editing && (
        <LinkForm
          place={place}
          link={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Panel>
  );
}

export function WebsiteScreen() {
  const { state, setState, publication, templates, domains, notify, record } = useDashboard();
  const { site, update } = useWebsite();
  const selected =
    templates.find((t) => t.id === state.selectedWeb[publication.id]) ??
    templates.find((t) => t.id === "cloudline")!;
  const address = domains[0]?.name ?? publication.slug + ".mailbudget.example";
  function publish() {
    const time = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    setState((st) => ({
      ...st,
      websites: {
        ...st.websites,
        [publication.id]: { ...site, lastPublished: "Today, " + time, unpublishedChanges: 0 },
      },
    }));
    record("Published website changes in the demo.");
    notify("Changes marked as published in this demo. Website hosting is not connected yet.");
  }
  function saveField(field: "siteTitle" | "metaDescription", value: string) {
    const v = value.trim();
    if (v === site[field]) return;
    update(() => ({ [field]: v }));
  }
  return (
    <>
      <div className={s.websiteTop}>
        <Panel className={s.sitePreview}>
          <Link
            href={selected.id === "cloudline" ? "/templates/cloudline" : "/dashboard/web-templates"}
            target={selected.id === "cloudline" ? "_blank" : undefined}
            aria-label={"Preview the " + selected.name + " website"}
          >
            <TemplateVisual template={selected} />
          </Link>
        </Panel>
        <Panel className={s.sitePages}>
          <h2>Your Pages</h2>
          <ul>
            {sitePages.map((page) => (
              <li key={page}>
                <span className={s.sitePageIcon}>
                  <Icon name={page === "Home" ? "home" : "posts"} size={18} />
                </span>
                <strong>{page}</strong>
                <Link
                  href="/editor"
                  className={s.editButton}
                  aria-label={"Edit the " + page + " page"}
                  title="Edit in the website editor"
                >
                  <Icon name="edit" size={16} />
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel className={s.publishCard}>
          {site.lastPublished ? (
            <Badge status="Published" />
          ) : (
            <Badge status="Draft">Not published</Badge>
          )}
          <h2>{address}</h2>
          <dl>
            <div>
              <dt>Template</dt>
              <dd>{selected.name}</dd>
            </div>
            <div>
              <dt>Last Published</dt>
              <dd>{site.lastPublished ?? "Never"}</dd>
            </div>
            <div>
              <dt>Unpublished Changes</dt>
              <dd>{String(site.unpublishedChanges).padStart(2, "0")}</dd>
            </div>
          </dl>
          <div className={s.publishActions}>
            <Button
              variant="primary"
              onClick={publish}
              disabled={!!site.lastPublished && !site.unpublishedChanges}
            >
              Publish Changes
            </Button>
            <Link href="/dashboard/domains" className={s.button + " " + s.secondary}>
              Domain Settings
            </Link>
          </div>
        </Panel>
      </div>
      <div className={s.navGrid}>
        <Navigation place="header" links={site.header} />
        <Navigation place="footer" links={site.footer} />
      </div>
      <Panel className={s.seoPanel}>
        <h2>Search &amp; Sharing</h2>
        <p>Control how your website appears in search results and social media.</p>
        <div className={s.seoFields}>
          <Field label="Site Title">
            <input
              key={publication.id + "-title"}
              defaultValue={site.siteTitle}
              maxLength={70}
              onBlur={(e) => saveField("siteTitle", e.target.value)}
            />
          </Field>
          <Field label="Meta Description">
            <input
              key={publication.id + "-description"}
              defaultValue={site.metaDescription}
              maxLength={160}
              onBlur={(e) => saveField("metaDescription", e.target.value)}
            />
          </Field>
        </div>
      </Panel>
    </>
  );
}
