"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useDashboard } from "@/dashboard/store";
import type { Publication } from "@/dashboard/model";
import { postEditorHref, usePosts } from "@/dashboard/posts-api";
import { accountInitials, useAccount } from "@/dashboard/account";
import { PostComposer } from "./posts";
import { newSegmentPath, segmentPath } from "./segment-shared";
import { Icon } from "./icon";
import { Button, Modal, Search } from "./ui";
import s from "./dashboard.module.css";

const subscribersPath = "/dashboard/subscribers";
const segmentsLink = { label: "Segments", href: segmentPath };

export const navigation = [
  {
    group: "Main",
    links: [
      { label: "Dashboard", href: "/dashboard", icon: "grid" },
      { label: "Posts", href: "/dashboard/posts", icon: "posts" },
      { label: "Subscribers", href: subscribersPath, icon: "users" },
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

function PublicationAvatar({ publication }: { publication: Publication }) {
  return (
    <span className={s.publicationAvatar} aria-hidden="true">
      {publication.logoUrl ? (
        // Cloudinary URLs; next/image would need the host configured.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={publication.logoUrl} alt="" />
      ) : (
        publication.name.charAt(0).toUpperCase()
      )}
    </span>
  );
}

function positionPublicationMenu(trigger: HTMLButtonElement, menu: HTMLDivElement) {
  const anchor = trigger.getBoundingClientRect();
  const { clientWidth, clientHeight } = document.documentElement;
  const gap = 8;
  const width = Math.min(Math.max(anchor.width, 216), clientWidth - gap * 2);
  const above = anchor.top - gap * 2;
  const below = clientHeight - anchor.bottom - gap * 2;
  const opensAbove = above >= 160 || above >= below;

  menu.style.width = `${width}px`;
  menu.style.left = `${Math.max(gap, Math.min(anchor.left, clientWidth - width - gap))}px`;
  menu.style.top = opensAbove ? "auto" : `${anchor.bottom + gap}px`;
  menu.style.bottom = opensAbove ? `${clientHeight - anchor.top + gap}px` : "auto";
  menu.style.maxHeight = `${Math.min(280, opensAbove ? above : below)}px`;
}

function PublicationSwitcher({
  publication,
  publications,
  onSelect,
}: {
  publication: Publication;
  publications: Publication[];
  onSelect: (id: string) => void;
}) {
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const initialFocus = useRef<"selected" | "first" | "last">("selected");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;

    function updatePosition() {
      if (!trigger.current || !menu.current) return;
      if (!trigger.current.getClientRects().length) {
        menu.current.hidePopover();
        return;
      }
      positionPublicationMenu(trigger.current, menu.current);
    }

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  return (
    <div className={s.publicationSwitch}>
      <button
        className={s.publicationTrigger}
        type="button"
        ref={trigger}
        popoverTarget={menuId}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Switch publication. Current publication: ${publication.name}`}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          if (menu.current?.matches(":popover-open")) return;
          initialFocus.current = event.key === "ArrowDown" ? "first" : "last";
          event.currentTarget.click();
        }}
      >
        <PublicationAvatar publication={publication} />
        <span className={s.publicationName} aria-hidden="true">
          <strong>{publication.name}</strong>
          <small>Switch Publications</small>
        </span>
        <Icon name="down" size={16} />
      </button>
      <div
        ref={menu}
        id={menuId}
        popover="auto"
        role="menu"
        aria-label="Publications"
        className={s.publicationMenu}
        onBeforeToggle={(event) => {
          if (event.newState === "open" && trigger.current) {
            positionPublicationMenu(trigger.current, event.currentTarget);
          }
        }}
        onToggle={(event) => {
          const opened = event.newState === "open";
          setOpen(opened);
          if (!opened) return;

          const items = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]');
          const selected = event.currentTarget.querySelector<HTMLButtonElement>('[aria-checked="true"]');
          if (initialFocus.current === "last") items[items.length - 1]?.focus();
          else if (initialFocus.current === "selected" && selected) selected.focus();
          else items[0]?.focus();
          initialFocus.current = "selected";
        }}
        onKeyDown={(event) => {
          const menu = event.currentTarget;
          if (event.key === "Escape") {
            event.preventDefault();
            menu.hidePopover();
            trigger.current?.focus();
          } else if (event.key === "Tab") {
            // Let the browser move focus in its normal order before closing the menu.
            requestAnimationFrame(() => menu.hidePopover());
          } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
            event.preventDefault();
            const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
            const index = items.findIndex((item) => item === document.activeElement);
            if (event.key === "Home") items[0]?.focus();
            else if (event.key === "End") items[items.length - 1]?.focus();
            else {
              const step = event.key === "ArrowDown" ? 1 : -1;
              items[(index + step + items.length) % items.length]?.focus();
            }
          }
        }}
      >
        {publications.map((item) => {
          const selected = publication.id === item.id;
          return (
            <button
              key={item.id}
              className={s.publicationOption}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              tabIndex={-1}
              onClick={() => {
                menu.current?.hidePopover();
                trigger.current?.focus();
                if (!selected) onSelect(item.id);
              }}
            >
              <PublicationAvatar publication={item} />
              <span>{item.name}</span>
              {selected && <Icon name="check" size={16} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { publication, state, setState, heading, notification, dismiss, templates } = useDashboard();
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
  const segmentsPage = pathname === segmentPath || pathname.startsWith(segmentPath + "/");
  const subscribersPage = pathname === subscribersPath;
  const canManageSegments = publication.role === "Owner" || publication.role === "Admin";
  const title = heading?.path === pathname ? heading.title : pathname === newSegmentPath ? "New Segment" : segmentsPage ? "Segments" : pathname === "/dashboard"
    ? "Good Morning!"
    : navigation.flatMap((g) => g.links).find((l) => l.href === pathname)?.label ??
      "Your workspace";
  const pageStyle: Record<string, string> = {
    "/dashboard": s.overviewMain,
    "/dashboard/posts": s.postsMain,
    [subscribersPath]: s.postsMain,
    "/dashboard/website": s.websiteMain,
    "/dashboard/web-templates": s.webTemplatesMain,
    "/dashboard/email": s.emailMain,
    "/dashboard/email-templates": s.emailLibraryMain,
    "/dashboard/domains": s.domainsMain,
    "/dashboard/publications": s.publicationsMain,
    "/dashboard/settings": s.settingsMain,
  };
  function renderSidebar({ mobileView = false }: { mobileView?: boolean }) {
    const compact = collapsed && !mobileView;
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
              {group.links.map((link) => link.href === subscribersPath ? (
                <div className={s.subscriberNav} key={link.href}>
                  <Link
                    href={subscribersPath}
                    title={link.label}
                    aria-current={compact && subscribersPage ? "page" : undefined}
                    className={s.navLink}
                    data-section-active={subscribersPage || segmentsPage}
                    onClick={() => mobile.current?.close()}
                  >
                    <Icon name={link.icon} size={17} />
                    <span>{link.label}</span>
                  </Link>
                  {(!compact || canManageSegments) && (
                    <ul className={s.subnav} aria-label="Subscribers pages">
                      {!compact && (
                        <li>
                          <Link
                            href={subscribersPath}
                            aria-current={subscribersPage ? "page" : undefined}
                            onClick={() => mobile.current?.close()}
                          >
                            <span>All subscribers</span>
                          </Link>
                        </li>
                      )}
                      {canManageSegments && (
                        <li>
                          <Link
                            href={segmentsLink.href}
                            title={segmentsLink.label}
                            aria-label={segmentsLink.label}
                            aria-current={segmentsPage ? "page" : undefined}
                            onClick={() => mobile.current?.close()}
                          >
                            {compact && <Icon name="list" size={17} />}
                            <span>{segmentsLink.label}</span>
                          </Link>
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              ) : (
                <Link
                  href={link.href}
                  key={link.href}
                  title={link.label}
                  className={s.navLink}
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
        <PublicationSwitcher
          publication={publication}
          publications={state.publications}
          onSelect={(id) => {
            setState((st) => ({ ...st, selectedId: id }));
            mobile.current?.close();
            setNewPost(false);
            setSearchOpen(false);
            setSearch("");
          }}
        />
      </>
    );
  }
  const matches = [
    ...[
      ...navigation.flatMap((g) => g.links),
      ...(canManageSegments ? [segmentsLink] : []),
    ].map(({ label, href }) => ({ label, type: "Page", href })),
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
      <div className={`${s.main} ${segmentsPage ? s.postsMain : pageStyle[pathname] ?? ""}`}>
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
      {notification && !notification.path && (
        <div className={s.toast} role="status">
          <span className={s.toastIcon}>
            <Icon name="check" size={17} />
          </span>
          <p>{notification.message}</p>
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
