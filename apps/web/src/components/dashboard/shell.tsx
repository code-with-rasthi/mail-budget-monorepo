"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useDashboard } from "@/dashboard/store";
import { PostComposer } from "./posts";
import { Icon } from "./icon";
import { Button, Modal, Search } from "./ui";
import s from "./dashboard.module.css";
export const navigation = [
  {
    group: "Main",
    links: [
      { label: "Dashboards", href: "/dashboard", icon: "grid" },
      { label: "Posts", href: "/dashboard/posts", icon: "posts" },
      { label: "Subscribers", href: "/dashboard/subscribers", icon: "users" },
      { label: "Media", href: "/dashboard/media", icon: "image" },
    ],
  },
  {
    group: "Website",
    links: [
      { label: "Website", href: "/dashboard/website", icon: "globe" },
      { label: "Web Templates", href: "/dashboard/web-templates", icon: "template" },
    ],
  },
  {
    group: "Email",
    links: [
      { label: "Email", href: "/dashboard/email", icon: "mail" },
      { label: "Email Templates", href: "/dashboard/email-templates", icon: "template" },
    ],
  },
  {
    group: "Manage",
    links: [
      { label: "Domains", href: "/dashboard/domains", icon: "domain" },
      { label: "Publications", href: "/dashboard/publications", icon: "publication" },
      { label: "Settings", href: "/dashboard/settings", icon: "settings" },
    ],
  },
];
export function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { publication, state, setState, message, dismiss, posts, templates } = useDashboard();
  const [newPost, setNewPost] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [updates, setUpdates] = useState(false);
  const mobile = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);
  const title =
    pathname === "/dashboard"
      ? "Good Morning!"
      : (navigation.flatMap((g) => g.links).find((l) => l.href === pathname)?.label ??
        "Your workspace");
  function renderSidebar({ mobileView = false }: { mobileView?: boolean }) {
    return (
      <>
        <div className={s.brand}>
          <Link href="/dashboard" aria-label="Budgetly dashboard">
            <span className={s.brandMark}>b</span>
            <strong>Budgetly</strong>
          </Link>
          <Button
            variant="ghost"
            aria-label={
              mobileView ? "Close navigation" : collapsed ? "Expand sidebar" : "Collapse sidebar"
            }
            onClick={() => (mobileView ? mobile.current?.close() : setCollapsed(!collapsed))}
          >
            <Icon name={mobileView ? "close" : "collapse"} size={17} />
          </Button>
        </div>
        <button
          type="button"
          className={s.newPost}
          onClick={() => {
            mobile.current?.close();
            setNewPost(true);
          }}
        >
          <Icon name="plus" size={17} />
          <span>New Post</span>
        </button>
        <nav aria-label={mobileView ? "Mobile dashboard" : "Dashboard"}>
          {navigation.map((group) => (
            <div className={s.navGroup} key={group.group}>
              <p>{group.group}</p>
              {group.links.map((link) => (
                <Link
                  href={link.href}
                  key={link.href}
                  title={link.label}
                  aria-current={pathname === link.href ? "page" : undefined}
                  onClick={() => mobile.current?.close()}
                >
                  <Icon name={link.icon} size={17} />
                  <span>{link.label}</span>
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className={s.publicationSwitch}>
          <span className={s.publicationAvatar} style={{ background: publication.color }}>
            {publication.logo.slice(0, 2)}
          </span>
          <label>
            <span className={s.srOnly}>Selected publication</span>
            <select
              aria-label="Selected publication"
              value={state.selectedId}
              onChange={(e) => {
                setState((st) => ({ ...st, selectedId: e.target.value }));
                mobile.current?.close();
                setNewPost(false);
                setSearchOpen(false);
                setSearch("");
              }}
            >
              {state.publications.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <small>Publication workspace</small>
          </label>
        </div>
      </>
    );
  }
  const matches = [
    ...navigation
      .flatMap((g) => g.links)
      .map((l) => ({ label: l.label, type: "Page", href: l.href })),
    ...posts.map((p) => ({ label: p.title, type: "Post", href: "/dashboard/posts" })),
    ...templates.map((t) => ({
      label: t.name,
      type: "Template",
      href: t.kind === "Newsletter" ? "/dashboard/email-templates" : "/dashboard/web-templates",
    })),
  ]
    .filter((item) => item.label.toLowerCase().includes(search.toLowerCase()))
    .slice(0, 8);
  return (
    <div className={s.root + (collapsed ? " " + s.collapsed : "")}>
      <a className={s.skipLink} href="#dashboard-content">
        Skip to content
      </a>
      <aside className={s.sidebar}>{renderSidebar({})}</aside>
      <dialog className={s.mobileDrawer} ref={mobile} aria-label="Dashboard navigation">
        {renderSidebar({ mobileView: true })}
      </dialog>
      <div className={s.main}>
        <header className={s.header}>
          <div className={s.heading}>
            <Button
              variant="ghost"
              className={s.mobileToggle}
              aria-label="Open navigation"
              onClick={() => mobile.current?.showModal()}
            >
              <Icon name="menu" />
            </Button>
            <h1>{title}</h1>
          </div>
          <div className={s.headerActions}>
            <button className={s.headerSearch} type="button" onClick={() => setSearchOpen(true)}>
              <Icon name="search" size={17} />
              <span>Search projects, templates and more</span>
              <kbd>Ctrl K</kbd>
            </button>
            <Button
              variant="secondary"
              className={s.roundButton}
              aria-label="View workspace updates"
              onClick={() => setUpdates(true)}
            >
              <Icon name="bell" size={17} />
              <i />
            </Button>
            <Link
              className={s.profileAvatar}
              href="/dashboard/settings"
              aria-label="Your profile and publication settings"
            >
              AM
            </Link>
          </div>
        </header>
        <main id="dashboard-content" className={s.content} tabIndex={-1}>
          <div key={publication.id}>{children}</div>
        </main>
        <footer className={s.footer}>
          <span>Made for your next chapter.</span>
          <span>
            <i /> Demo workspace · No changes sent to a server
          </span>
        </footer>
      </div>
      {message && (
        <div className={s.toast} role="status">
          <span className={s.toastIcon}>
            <Icon name="check" size={17} />
          </span>
          <p>{message}</p>
          <Button variant="ghost" aria-label="Dismiss notification" onClick={dismiss}>
            <Icon name="close" size={16} />
          </Button>
        </div>
      )}
      {newPost && <PostComposer onClose={() => setNewPost(false)} />}{" "}
      {searchOpen && (
        <Modal title="Search your workspace" onClose={() => setSearchOpen(false)}>
          <Search value={search} onChange={setSearch} placeholder="Find a page, post or template" />
          <div className={s.searchResults}>
            {matches.length ? (
              matches.map((m, i) => (
                <Link href={m.href} key={i} onClick={() => setSearchOpen(false)}>
                  <span>
                    {m.label}
                    <small>{m.type}</small>
                  </span>
                  <Icon name="arrow" size={17} />
                </Link>
              ))
            ) : (
              <p>No matches. Try another search.</p>
            )}
          </div>
        </Modal>
      )}
      {updates && (
        <Modal title="Workspace updates" onClose={() => setUpdates(false)}>
          <div className={s.updateItem}>
            <span className={s.softIcon}>
              <Icon name="star" />
            </span>
            <div>
              <h3>A fresh space for your publication</h3>
              <p>Your overview, content, subscribers and design tools are now in one place.</p>
            </div>
          </div>
          <p className={s.muted}>
            You’re exploring sample data. All dashboard changes reset when you refresh.
          </p>
        </Modal>
      )}
    </div>
  );
}
