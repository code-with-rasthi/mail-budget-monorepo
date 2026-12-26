/** Built-in, monochrome website icons. IDs are stored in page JSON; SVG paths are code-owned. */
export const BUTTON_ICONS = [
  { id: "arrow-left", label: "Arrow left", paths: ["M19 12H5m7-7-7 7 7 7"] },
  { id: "arrow-right", label: "Arrow right", paths: ["M5 12h14m-7-7 7 7-7 7"] },
  { id: "arrow-up", label: "Arrow up", paths: ["M12 19V5m-7 7 7-7 7 7"] },
  { id: "arrow-down", label: "Arrow down", paths: ["M12 5v14m-7-7 7 7 7-7"] },
  { id: "arrow-up-right", label: "Arrow up right", paths: ["M5 19 19 5M5 5h14v14"] },
  { id: "chevron-right", label: "Chevron right", paths: ["m9 5 7 7-7 7"] },
  { id: "plus", label: "Plus", paths: ["M12 5v14M5 12h14"] },
  { id: "check", label: "Check", paths: ["m5 12 4 4L19 6"] },
  { id: "mail", label: "Mail", paths: ["M4 5h16v14H4z", "m4 6 8 7 8-7"] },
  { id: "person", label: "Person", paths: ["M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-1a8 8 0 0 1 16 0v1"] },
  { id: "download", label: "Download", paths: ["M12 3v12m-5-5 5 5 5-5", "M5 16v5h14v-5"] },
  { id: "pencil", label: "Pencil", paths: ["M4 16 16 4l4 4L8 20H4z", "m13 7 4 4"] },
  {
    id: "briefcase",
    label: "Briefcase",
    paths: ["M3 8h18v12H3z", "M8 8V4h8v4", "M3 13h18m-11 0v2h4v-2"],
  },
  { id: "laptop", label: "Laptop", paths: ["M5 5h14v11H5z", "M5 16l-2 3h18l-2-3"] },
  { id: "book-open", label: "Open book", paths: ["M12 6 4 4v14l8 2 8-2V4z", "M12 6v14"] },
  {
    id: "heart",
    label: "Heart",
    paths: [
      "M20.8 8.6c0-5-6.4-6.1-8.8-1.9C9.6 2.5 3.2 3.6 3.2 8.6c0 4.3 8.8 10.4 8.8 10.4s8.8-6.1 8.8-10.4z",
    ],
  },
  { id: "lightbulb", label: "Lightbulb", paths: ["M9 18h6m-5 3h4", "M9 16v-2a6 6 0 1 1 6 0v2z"] },
  { id: "trending-up", label: "Trending up", paths: ["m3 17 6-6 4 4 7-8m-5 0h5v5"] },
  {
    id: "sparkles",
    label: "Sparkles",
    paths: ["m11 4 2 5 5 2-5 2-2 5-2-5-5-2 5-2z", "M19 14v5m-2.5-2.5h5"],
  },
] as const;
export type ButtonIconName = "none" | (typeof BUTTON_ICONS)[number]["id"];
export function normalizeButtonIcon(value: unknown): ButtonIconName {
  return BUTTON_ICONS.some((icon) => icon.id === value) ? (value as ButtonIconName) : "none";
}
