export const HEADING_LEVELS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;
export type HeadingLevel = (typeof HEADING_LEVELS)[number];

export const HEADING_LEVEL_OPTIONS = HEADING_LEVELS.map((value, index) => ({
  value,
  label: `Heading ${index + 1}`,
}));

export function isHeadingLevel(value: unknown): value is HeadingLevel {
  return HEADING_LEVELS.some((level) => level === value);
}
