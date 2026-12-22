"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useDashboard } from "@/dashboard/store";
import { postEditorHref, usePosts } from "@/dashboard/posts-api";
import { accountInitials, useAccount } from "@/dashboard/account";
import { PostComposer } from "./posts";
import { Icon } from "./icon";
import { Button, Modal, Search } from "./ui";
import s from "./dashboard.module.css";
export const navigation = [
  {
    group: "Main",
    links: [
      { label: "Dashboard", href: "/dashboard", icon: "grid" },
      { label: "Posts", href: "/dashboard/posts", icon: "posts" },
      { label: "Subscribers", href: "/dashboard/subscribers", icon: "users" },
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
  const searchParams = useSearchParams();
  const engagement = pathname === "/dashboard/subscribers" && searchParams.get("view") === "engagement";
  const { publication, state, setState, message, dismiss, templates } = useDashboard();
  const [newPost, setNewPost] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const { load: postSearch } = usePosts(publication.id, searchOpen);
  const posts = postSearch.state === "ready" ? postSearch.rows : [];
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
  const title = engagement
    ? "Engagement segments"
    : pathname === "/dashboard"
      ? "Good Morning!"
      : (navigation.flatMap((g) => g.links).find((l) => l.href === pathname)?.label ??
        "Your workspace");
  const pageStyle: Record<string, string> = {
    "/dashboard": s.overviewMain,
    "/dashboard/posts": s.postsMain,
    "/dashboard/subscribers": s.postsMain,
    "/dashboard/website": s.websiteMain,
    "/dashboard/web-templates": s.webTemplatesMain,
    "/dashboard/email": s.emailMain,
    "/dashboard/email-templates": s.emailLibraryMain,
    "/dashboard/domains": s.domainsMain,
    "/dashboard/publications": s.publicationsMain,
    "/dashboard/settings": s.settingsMain,
  };
  function renderSidebar({ mobileView = false }: { mobileView?: boolean }) {
    return (
      <>
        <div className={s.brand}>
          <Link href="/dashboard" aria-label="Mail Budget dashboard">
            <svg className={s.brandMark} viewBox="0 0 26 22" aria-hidden="true">
              <path d="M1.2 19.6 8.4 2.2A2.4 2.4 0 0 1 12.8 4l-7.2 17.4a2.4 2.4 0 0 1-4.4-1.8Z" />
              <path d="M24.8 19.6 17.6 2.2A2.4 2.4 0 0 0 13.2 4l7.2 17.4a2.4 2.4 0 0 0 4.4-1.8Z" />
            </svg>
            <strong>Mail Budget</strong>
          </Link>
          <Button
            variant="ghost"
            aria-label={
              mobileView ? "Close navigation" : collapsed ? "Expand sidebar" : "Collapse sidebar"
            }
            onClick={() => (mobileView ? mobile.current?.close() : setCollapsed(!collapsed))}
          >
            <Icon name={mobileView ? "close" : "sidebar"} size={17} />
          </Button>
        </div>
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
        <div className={s.publicationSwitch}>
          <span className={s.publicationAvatar} aria-hidden="true">
            {publication.logoUrl ? (
              // Cloudinary URLs; next/image would need the host configured.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={publication.logoUrl} alt="" />
            ) : (
              publication.name.charAt(0).toUpperCase()
            )}
          </span>
          <span className={s.publicationName} aria-hidden="true">
            <strong>{publication.name}</strong>
            <small>Switch Publications</small>
          </span>
          <Icon name="updown" size={16} />
          {/* The native select covers the whole card, so it stays keyboard and screen-reader friendly. */}
          <label>
            <span className={s.srOnly}>Switch publication</span>
            <select
              data-select-overlay
              aria-label="Switch publication"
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
          </label>
        </div>
      </>
    );
  }
  const matches = [
    ...navigation
      .flatMap((g) => g.links)
      .map((l) => ({ label: l.label, type: "Page", href: l.href })),
    ...posts.map((post) => ({
      label: post.title,
      type: "Post",
      href: postEditorHref(publication.id, post.id),
    })),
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
      <div className={`${s.main} ${pageStyle[pathname] ?? ""}`}>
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
            {engagement && (
              <Link
                href="/dashboard/subscribers"
                className={s.headerBack}
                aria-label="Back to subscribers"
                title="Back to subscribers"
              >
                <Icon name="arrow" size={18} />
              </Link>
            )}
            <h1>{title}</h1>
          </div>
          <div className={s.headerActions}>
            <button className={s.headerSearch} type="button" onClick={() => setSearchOpen(true)}>
              <Icon name="search" size={17} />
              <span>Search projects, templates and more</span>
            </button>
            <Button
              variant="secondary"
              className={s.roundButton}
              aria-label="View workspace updates"
              onClick={() => setUpdates(true)}
            >
              <Icon name="bell" size={20} />
            </Button>
            <AccountMenu />
          </div>
        </header>
        <main id="dashboard-content" className={s.content} tabIndex={-1}>
          <div key={publication.id}>{children}</div>
        </main>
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
            {postSearch.state === "loading" && <p role="status">Loading posts…</p>}
            {postSearch.state === "error" && <p role="status">Posts couldn’t be loaded.</p>}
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
            ) : postSearch.state === "ready" ? (
              <p>No matches. Try another search.</p>
            ) : null}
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

function AccountMenu() {
  const { me, logout } = useAccount();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function close(event: MouseEvent | KeyboardEvent) {
      if (
        event instanceof KeyboardEvent
          ? event.key === "Escape"
          : !box.current?.contains(event.target as Node)
      )
        setOpen(false);
    }
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div className={s.accountMenu} ref={box}>
      <button
        type="button"
        className={s.profileAvatar}
        aria-label={"Account menu for " + (me.name ?? me.email)}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        {me.avatarUrl ? (
          // Profile pictures come from the sign-in provider's own host.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={me.avatarUrl} alt="" referrerPolicy="no-referrer" />
        ) : (
          accountInitials(me)
        )}
      </button>
      {open && (
        <div className={s.accountPopover} role="menu">
          <div className={s.accountWho}>
            <strong>{me.name ?? "Your account"}</strong>
            <small>{me.email}</small>
          </div>
          <Link href="/dashboard/settings" role="menuitem" onClick={() => setOpen(false)}>
            <Icon name="settings" size={16} />
            Settings
          </Link>
          <button
            type="button"
            role="menuitem"
            disabled={leaving}
            onClick={() => {
              setLeaving(true);
              void logout();
            }}
          >
            <Icon name="logout" size={16} />
            {leaving ? "Logging out…" : "Log out"}
          </button>
        </div>
      )}
    </div>
  );
}
