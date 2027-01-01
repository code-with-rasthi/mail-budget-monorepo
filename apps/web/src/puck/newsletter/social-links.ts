import { contentUrl } from "../../content/safe-url.ts";

export const SOCIAL_PLATFORMS = [
  { id: "instagram", label: "Instagram" },
  { id: "linkedin", label: "LinkedIn" },
  { id: "facebook", label: "Facebook" },
  { id: "tiktok", label: "TikTok" },
  { id: "x", label: "X" },
] as const;

export const SOCIAL_DISPLAYS = ["Icons only", "Text only", "Icon + text"] as const;
export const SOCIAL_ICON_TONES = ["Dark", "Light"] as const;
export type SocialDisplay = (typeof SOCIAL_DISPLAYS)[number];
export type SocialIconTone = (typeof SOCIAL_ICON_TONES)[number];
type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number]["id"];
export type SocialProfiles = Partial<Record<SocialPlatform, string>>;

export function socialProfileUrl(value: unknown) {
  if (typeof value !== "string") return "";
  const input = value.trim();
  return /^https?:\/\/[^\s]+$/i.test(input) && contentUrl(input) ? input : "";
}

export function socialLinks(profiles: SocialProfiles = {}, showEmpty = false) {
  const links = SOCIAL_PLATFORMS.map((platform) => ({
    ...platform,
    href: socialProfileUrl(profiles?.[platform.id]),
  }));
  const configured = links.filter(({ href }) => href);
  return configured.length || !showEmpty ? configured : links;
}

export function socialIconPath(platform: SocialPlatform, tone: SocialIconTone) {
  return `/templates/email/social/${platform}-${tone === "Light" ? "light" : "dark"}.png`;
}

export function socialIconSize(size: unknown) {
  return typeof size === "number" && Number.isFinite(size) ? Math.min(40, Math.max(12, size)) : 16;
}

