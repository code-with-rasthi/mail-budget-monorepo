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
  { id: "download", label: "Download", paths: ["M12 3v12m-5-5 5 5 5-5", "M5 16v5h14v-5"] },
] as const;
export type ButtonIconName = "none" | (typeof BUTTON_ICONS)[number]["id"];
export function normalizeButtonIcon(value: unknown): ButtonIconName {
  return BUTTON_ICONS.some((icon) => icon.id === value) ? (value as ButtonIconName) : "none";
}
