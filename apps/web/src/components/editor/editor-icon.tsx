import type { CSSProperties, ReactNode } from "react";

export type IconName =
  | "home"
  | "pages"
  | "templates"
  | "elements"
  | "text"
  | "upload"
  | "settings"
  | "panel"
  | "chevron"
  | "plus"
  | "play"
  | "eye"
  | "section"
  | "form"
  | "image"
  | "button"
  | "columns"
  | "posts"
  | "footer"
  | "globe"
  | "mail"
  | "person"
  | "desktop"
  | "tablet"
  | "phone"
  | "sun"
  | "moon"
  | "send"
  | "calendar"
  | "clock"
  | "lock"
  | "alert"
  | "close"
  | "check"
  | "arrow"
  | "move-up"
  | "move-down"
  | "help"
  | "search"
  | "undo"
  | "redo"
  | "cloud-check"
  | "align-left"
  | "align-center"
  | "align-right"
  | "align-top"
  | "align-middle"
  | "align-bottom"
  | "arrange-vertical"
  | "arrange-horizontal"
  | "arrange-grid"
  | "minus"
  | "link"
  | "unlink"
  | "replace-image"
  | "crop"
  | "duplicate"
  | "delete"
  | "divider";

const paths: Record<IconName, ReactNode> = {
  person: <><circle cx="12" cy="7.5" r="3.5" /><path d="M5 21v-2a7 7 0 0 1 14 0v2" /></>,
  "replace-image": <path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4" />,
  crop: <path d="M7 3v14h14M3 7h14v14" />,
  duplicate: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>,
  delete: <><path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5m4-5v5" /></>,
  "arrange-vertical": <><rect x="5" y="3" width="14" height="18" rx="1.5" /><path d="M5 12h14" /></>,
  "arrange-horizontal": <><rect x="3" y="5" width="18" height="14" rx="1.5" /><path d="M12 5v14" /></>,
  "arrange-grid": <><rect x="4" y="4" width="16" height="16" rx="1.5" /><path d="M4 12h16M12 4v16" /></>,
  send: <path d="M22 2 9.7 14.3M22 2l-7.8 20-4.5-7.7L2 9.8 22 2Z" />,
  calendar: <path d="M7 3v4m10-4v4M4 10h16M4 5h16v16H4z" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v6l4 2" /></>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
  alert: <><circle cx="12" cy="12" r="9" /><path d="M12 8v5m0 3h.01" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" /></>,
  moon: <path d="M20.8 14.3A9 9 0 0 1 9.7 3.2a9 9 0 1 0 11.1 11.1Z" />,
  eye: <><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.5" /></>,
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="5.5" />
      <path d="m15 15 4 4" />
    </>
  ),
  undo: <path d="m8 5-4 4 4 4M4 9h10a5 5 0 0 1 0 10h-1" />,
  redo: <path d="m16 5 4 4-4 4m4-4H10a5 5 0 0 0 0 10h1" />,
  "cloud-check": <path d="M7 18H6a4 4 0 0 1 0-8 6 6 0 0 1 11-2 5 5 0 0 1 2 9m-9-3 2 2 4-4" />,
  tablet: (
    <>
      <rect x="5" y="2" width="14" height="20" rx="2" />
      <path d="M10 19h4" />
    </>
  ),
  link: (
    <>
      <path d="m10 13 4-4m-6 6-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m2 2 1-1a3.5 3.5 0 0 1 5 5l-4 4a3.5 3.5 0 0 1-5 0" />
    </>
  ),
  unlink: (
    <>
      <path d="m8 15-1 1a3.5 3.5 0 0 1-5-5l3-3m11 1 1-1a3.5 3.5 0 0 1 5 5l-3 3M3 3l18 18" />
    </>
  ),
  settings: (
    <>
      <path d="M4 6h16M4 12h16M4 18h16" />
      <circle cx="9" cy="6" r="2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12" r="2" fill="currentColor" stroke="none" />
      <circle cx="10" cy="18" r="2" fill="currentColor" stroke="none" />
    </>
  ),
  divider: (
    <>
      <path d="M3 12h18M6 6h12M6 18h12" />
    </>
  ),
  home: (
    <>
      <path d="m4 10 8-6 8 6v9a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z" />
    </>
  ),
  pages: (
    <>
      <rect x="6" y="6" width="13" height="15" rx="3" />
      <path d="M15 6V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h1M14 6v5h5" />
    </>
  ),
  templates: (
    <>
      <rect x="4" y="4" width="6" height="16" rx="1.5" />
      <rect x="14" y="4" width="6" height="6" rx="1.5" />
      <rect x="14" y="14" width="6" height="6" rx="1.5" />
    </>
  ),
  elements: (
    <>
      <rect x="4" y="4" width="5" height="5" rx="1" />
      <rect x="15" y="4" width="5" height="5" rx="1" />
      <rect x="4" y="15" width="5" height="5" rx="1" />
      <rect x="15" y="15" width="5" height="5" rx="1" />
      <path d="M11 6h2M6 11v2m12-2v2m-7 5h2" />
    </>
  ),
  text: (
    <>
      <rect x="3.5" y="4" width="17" height="16" rx="2.5" />
      <path d="M8 8h8m-4 0v8m-2 0h4" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V4m-4 4 4-4 4 4M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5" />
    </>
  ),
  panel: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M10 4v16" />
    </>
  ),
  chevron: <path d="m8 10 4 4 4-4" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  play: <path d="m8 4 12 8-12 8z" />,
  section: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M3 9h18" />
    </>
  ),
  form: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="3" />
      <path d="M8 8h8m-8 4h8m-8 4h4" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <circle cx="8" cy="9" r="1.5" />
      <path d="m4 17 5-5 4 4 3-3 5 5" />
    </>
  ),
  button: (
    <>
      <rect x="3" y="7" width="18" height="10" rx="4" />
      <path d="M8 12h7m-2-2 2 2-2 2" />
    </>
  ),
  columns: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M12 4v16" />
    </>
  ),
  posts: (
    <>
      <rect x="3" y="4" width="7" height="7" rx="1" />
      <path d="M14 5h7m-7 4h5M3 16h18M3 20h14" />
    </>
  ),
  footer: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M3 15h18" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <ellipse cx="12" cy="12" rx="4" ry="9" />
      <path d="M3 12h18" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <path d="m4 7 8 6 8-6" />
    </>
  ),
  desktop: (
    <>
      <rect x="3" y="4" width="18" height="13" rx="2" />
      <path d="M8 21h8m-4-4v4" />
    </>
  ),
  phone: (
    <>
      <rect x="7" y="2" width="10" height="20" rx="2.5" />
      <path d="M11 18h2" />
    </>
  ),
  check: <path d="m5 12 4 4L19 6" />,
  arrow: <path d="M5 12h14m-5-5 5 5-5 5" />,
  "move-up": <path d="M12 19V5m-5 5 5-5 5 5" />,
  "move-down": <path d="M12 5v14m-5-5 5 5 5-5" />,
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1 .7-1.5 1-1.5 2.5M12 17h.01" />
    </>
  ),
  "align-left": (
    <>
      <path d="M4 3v18M8 7h11M8 12h7M8 17h11" />
    </>
  ),
  "align-center": (
    <>
      <path d="M12 3v18M5 7h14M8 12h8M5 17h14" />
    </>
  ),
  "align-right": (
    <>
      <path d="M20 3v18M5 7h11M9 12h7M5 17h11" />
    </>
  ),
  "align-top": (
    <>
      <path d="M3 4h18M7 8v11m5-11v7m5-7v11" />
    </>
  ),
  "align-middle": (
    <>
      <path d="M3 12h18M7 5v14m5-11v8m5-11v14" />
    </>
  ),
  "align-bottom": (
    <>
      <path d="M3 20h18M7 5v11m5-7v7m5-11v11" />
    </>
  ),
};

export function EditorIcon({
  name,
  size = 18,
  className,
  style,
}: {
  name: IconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={style}
    >
      {paths[name]}
    </svg>
  );
}
