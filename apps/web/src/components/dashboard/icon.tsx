import type { ReactNode } from "react";
const paths: Record<string, ReactNode> = {
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5m0-8h.01" />
    </>
  ),
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  posts: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 21v-3a6 6 0 0 1 12 0v3m1-16a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5v2" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <circle cx="8" cy="8" r="1.5" />
      <path d="m3 17 6-6 4 4 3-3 5 5" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <ellipse cx="12" cy="12" rx="4" ry="9" />
      <path d="M3 12h18" />
    </>
  ),
  template: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M9 3v18M9 10h12" />
    </>
  ),
  message: (
    <>
      <path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-5 4v-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z" />
      <path d="M8 9h8M8 13h5" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 6 9 7 9-7" />
    </>
  ),
  mailWarning: <path d="M21 12V7a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h9m-10-12 8 6 8-6m0 8v3m0 3h.01" />,
  cursorClick: <path d="m8 7 12 6-6 2-2.5 6L8 7Zm-4 5H2m5-7L5 3m6 1V2m4 4 2-2" />,
  openRate: <path d="M5 19V11m7 8V6m7 13v-5M3 21h18" />,
  userPlus: <path d="M15 21v-3a6 6 0 0 0-12 0v3m17-14v6m-3-3h6M12 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />,
  mailOpen: <path d="M3 11.5a3 3 0 0 1 1-2.2l6-5.3a3 3 0 0 1 4 0l6 5.3a3 3 0 0 1 1 2.2V18a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zm5 5.5h8" />,
  domain: (
    <>
      <path d="m9 15 6-6m-8 4-2 2a4 4 0 0 0 6 6l3-3m-4-12 3-3a4 4 0 0 1 6 6l-2 2" />
    </>
  ),
  publication: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18M7 13h4m-4 3h8" />
    </>
  ),
  settings: (
    <>
      <path d="M4 6h16M4 12h16M4 18h16" />
      <circle cx="9" cy="6" r="2" fill="white" />
      <circle cx="15" cy="12" r="2" fill="white" />
      <circle cx="9" cy="18" r="2" fill="white" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m16 16 5 5" />
    </>
  ),
  arrow: <path d="M4 12h16m-6-6 6 6-6 6" />,
  refresh: <path d="M20 7v5h-5M4 17v-5h5m-4.3-2.5a8 8 0 0 1 13.2-3L20 12M4 12l2.1 5.5a8 8 0 0 0 13.2-3" />,
  trendingDown: <path d="m3 6 6 6 4-4 8 8m-6 0h6v-6" />,
  moon: <path d="M20.8 14.2A8.8 8.8 0 0 1 9.8 3.2a9 9 0 1 0 11 11Z" />,
  chevron: <path d="m9 5 7 7-7 7" />,
  down: <path d="m6 9 6 6 6-6" />,
  close: <path d="m6 6 12 12M6 18 18 6" />,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  collapse: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16m7-12-4 4 4 4" />
    </>
  ),
  check: <path d="m5 12 4 4L19 6" />,
  checkbox: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="m8.5 12 2.5 2.5 4.5-5" />
    </>
  ),
  edit: <path d="M4 20h4L19 9l-4-4L4 16zm9-13 4 4" />,
  home: <path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z" />,
  eyeOff: (
    <>
      <path d="M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5.5 0 9 6 9 6a15 15 0 0 1-2.6 3.3M6.6 7.6C4.2 9.2 3 12 3 12s3.5 6 9 6a8.6 8.6 0 0 0 4.4-1.2" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </>
  ),
  logout: <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h10" />,
  updown: <path d="m8 9 4-4 4 4M8 15l4 4 4-4" />,
  sidebar: <path d="M5 4v16m14-8H9m4-4-4 4 4 4" />,
  upload: (
    <>
      <path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5" />
    </>
  ),
  download: <path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" />,
  bolt: <path d="M13 3 5 13.5h6L10 21l9-11h-6z" />,
  gift: <path d="M4 9h16v4H4zm1.5 4v8h13v-8M12 9v12M12 9C9 9 7 8 7 6.3 7 3.6 11 3.8 12 9Zm0 0c3 0 5-1 5-2.7C17 3.6 13 3.8 12 9Z" />,
  cake: <path d="M4 21v-7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7M3 21h18M4 16c2.7 2 5.3 2 8 0s5.3 2 8 0M8 12V9m4 3V9m4 3V9M8 6V5m4 1V5m4 1V5" />,
  form: <path d="M8 4H6a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-2M9 3h6v3H9zm0 8h6m-6 4h4" />,
  card: <path d="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM3 10h18M7 15h4" />,
  pause: <path d="M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Zm-2 6v6m4-6v6" />,
  branch: <path d="M12 3v5M6 21v-6a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v6M12 8v4m-9 6 3 3 3-3m6 0 3 3 3-3" />,
  send: <path d="M21 3 10 14M21 3l-7 18-4-7-7-4z" />,
  user: <path d="M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM5 21v-1a7 7 0 0 1 14 0v1" />,
  tag: <path d="M3 3h8l10 10-8 8L3 11V3Zm4.5 4.5h.01" />,
  wallet: <path d="M4 7h16v13H4V7Zm0 0 12-4v4m4 4h-5v5h5" />,
  lock: <path d="M5 10h14v11H5V10Zm3 0V7a4 4 0 1 1 8 0v3m-4 5v2" />,
  external: (
    <>
      <path d="M14 3h7v7m0-7L10 14M10 3H3v18h18v-7" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l4 2" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
  star: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z" />,
  copy: (
    <>
      <rect x="8" y="8" width="13" height="13" rx="2" />
      <path d="M16 8V3H3v13h5" />
    </>
  ),
  trash: (
    <>
      <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
    </>
  ),
  list: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  bell: (
    <>
      <path d="M4 17h16l-2-4V8a6 6 0 0 0-12 0v5zM9 21h6" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
};
export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name] ?? paths.grid}
    </svg>
  );
}
