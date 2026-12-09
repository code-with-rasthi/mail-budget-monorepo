"use client";
import Link from "next/link";
import { useDashboard } from "@/dashboard/store";
import { Icon } from "./icon";
import { Badge, DemoNote, PageIntro, Panel } from "./ui";
import { TemplateVisual } from "./templates";
import s from "./dashboard.module.css";
const previewPages = [
  { name: "Home", path: "/", href: "/templates/cloudline" },
  { name: "About", path: "/about", href: "/templates/cloudline/about" },
  { name: "Services", path: "/services", href: "/templates/cloudline/services" },
  { name: "Newsletter archive", path: "/newsletter", href: "/templates/cloudline/newsletter" },
  {
    name: "Article layout",
    path: "/articles/:slug",
    href: "/templates/cloudline/articles/dummy-article-1",
  },
];
export function WebsiteScreen() {
  const { state, publication, templates, posts, domains } = useDashboard();
  const selected =
    templates.find((t) => t.id === state.selectedWeb[publication.id]) ??
    templates.find((t) => t.id === "cloudline")!;
  return (
    <>
      <PageIntro description="Your publication’s home on the web. Make every first impression count.">
        <Link href="/editor" className={s.button + " " + s.primary}>
          Open website editor
          <Icon name="external" size={14} />
        </Link>
      </PageIntro>
      <div className={s.twoColumns}>
        <Panel className={s.websitePreview}>
          <div className={s.sectionHeader}>
            <h2>Your website design</h2>
            <Badge status="Draft">Demo selection</Badge>
          </div>
          <TemplateVisual template={selected} />
          <div className={s.templateCardInfo}>
            <h3>{selected.name}</h3>
            <p>{selected.description}</p>
            <div>
              <Link href="/dashboard/web-templates" className={s.textLink}>
                Change template
                <Icon name="arrow" size={13} />
              </Link>
              {selected.id === "cloudline" && (
                <Link
                  href="/templates/cloudline"
                  target="_blank"
                  className={s.button + " " + s.secondary}
                >
                  Preview default website
                  <Icon name="external" size={13} />
                </Link>
              )}
            </div>
          </div>
        </Panel>
        <div className={s.stack}>
          <Panel className={s.panelPadded}>
            <div className={s.sectionHeader}>
              <h2>{publication.name}</h2>
              <Icon name="globe" size={18} />
            </div>
            <p className={s.muted}>{publication.description}</p>
            <div className={s.websiteStats}>
              <div>
                <strong>4</strong>
                <small>Starter pages</small>
              </div>
              <div>
                <strong>{posts.filter((p) => p.status === "Published").length}</strong>
                <small>Demo posts</small>
              </div>
              <div>
                <strong>{domains.length}</strong>
                <small>Demo domains</small>
              </div>
            </div>
            <div className={s.info}>
              Your dashboard template preference is in memory. The website editor opens its existing
              saved workspace, with its own pages and content.
            </div>
          </Panel>
          <Panel className={s.panelPadded}>
            <h2>Your website address</h2>
            <p className={s.muted} style={{ marginTop: 10, overflowWrap: "anywhere" }}>
              {publication.slug}.budgetly.example
            </p>
            <p className={s.demoNote}>Sample address · Website hosting is not connected.</p>
            <Link href="/dashboard/domains" className={s.textLink} style={{ marginTop: 15 }}>
              Manage domains
              <Icon name="arrow" size={13} />
            </Link>
          </Panel>
        </div>
      </div>
      <div style={{ marginTop: 22 }}>
        <Panel className={s.panelPadded}>
          <div className={s.sectionHeader}>
            <h2>Available Cloudline previews</h2>
            <span className={s.muted}>Source templates</span>
          </div>
          <div className={s.pageList}>
            {previewPages.map((page) => (
              <Link href={page.href} target="_blank" key={page.href}>
                <span className={s.softIcon}>
                  <Icon name="posts" size={17} />
                </span>
                <div>
                  <strong>{page.name}</strong>
                  <small>{page.path}</small>
                </div>
                <Badge status="Preview">Default preview</Badge>
                <Icon name="external" size={15} />
              </Link>
            ))}
          </div>
        </Panel>
      </div>
      <DemoNote>
        Preview links display immutable Cloudline defaults. Dashboard posts and template selections
        are not connected to these pages.
      </DemoNote>
    </>
  );
}
