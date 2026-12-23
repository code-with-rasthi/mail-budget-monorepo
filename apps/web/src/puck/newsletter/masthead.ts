import type { NewsletterData } from "./model";
import { literalColorHex, paletteHex, resolvePalettePaint, type ColorPalette } from "../shared/palette.ts";

export const MASTHEAD_HEIGHT = 152;
export const MASTHEAD_LOGO_SIZE = { min: 16, max: 96 };
export const MASTHEAD_WORDS = ["Powered by", "Together with", "Presented by"] as const;
export const MASTHEAD_PHOTOS = [
  { src: "/templates/logoipsum/newsletter/sample/outdoor-discoveries.png", alt: "Outdoor discoveries" },
  { src: "/templates/logoipsum/newsletter/sample/architecture-perspectives.png", alt: "Architecture in sunlight" },
  { src: "/templates/aera/ocean-view-room.png", alt: "An ocean-view room" },
] as const;

export type EmailMasthead = {
  mode: "photo" | "color";
  backgroundColor: string;
  tintColor: string;
  strength: number;
  logoSource: "publication" | "custom" | "none";
  logoSrc: string;
  logoAlt: string;
  logoSize: number;
  logoAlign: "left" | "center" | "right";
  showLine: boolean;
  words: string;
  lineLogoSrc: string;
  lineLogoAlt: string;
};

export const defaultEmailMasthead: EmailMasthead = {
  mode: "photo",
  backgroundColor: "#29382F",
  tintColor: "#152315",
  strength: 50,
  logoSource: "publication",
  logoSrc: "",
  logoAlt: "",
  logoSize: 48,
  logoAlign: "center",
  showLine: true,
  words: "Powered by",
  lineLogoSrc: "",
  lineLogoAlt: "",
};

/** Old photo banners initially keep their aspect ratio, artwork and attribution as authored. */
export const existingEmailMasthead: EmailMasthead = {
  ...defaultEmailMasthead,
  strength: 0,
  logoSource: "none",
  showLine: false,
};

function bounded(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : fallback;
}

export function readEmailMasthead(value: unknown, palette?: ColorPalette, preserveLiteral = false): EmailMasthead | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const props = value as Partial<EmailMasthead>;
  const text = (value: unknown, max: number) => typeof value === "string" ? value.slice(0, max) : "";
  const authoredHex = (value: unknown) => literalColorHex(value) ? value as string : paletteHex(value);
  const settings: EmailMasthead = {
    mode: props.mode === "color" ? "color" : "photo",
    backgroundColor: authoredHex(props.backgroundColor) ?? defaultEmailMasthead.backgroundColor,
    tintColor: authoredHex(props.tintColor) ?? defaultEmailMasthead.tintColor,
    strength: bounded(props.strength, 0, 0, 100),
    logoSource: props.logoSource === "custom" || props.logoSource === "publication" ? props.logoSource : "none",
    logoSrc: text(props.logoSrc, 2048),
    logoAlt: text(props.logoAlt, 1000),
    logoSize: bounded(props.logoSize, defaultEmailMasthead.logoSize, MASTHEAD_LOGO_SIZE.min, MASTHEAD_LOGO_SIZE.max),
    logoAlign: props.logoAlign === "left" || props.logoAlign === "right" ? props.logoAlign : "center",
    showLine: props.showLine === true,
    words: text(props.words, 80),
    lineLogoSrc: text(props.lineLogoSrc, 2048),
    lineLogoAlt: text(props.lineLogoAlt, 1000),
  };
  return palette ? resolvePalettePaint(settings, palette, preserveLiteral) : settings;
}

type Banner = Extract<NewsletterData["content"][number], { type: "EmailImage" }>;
export function emailHeaderBanner(data: NewsletterData): { banner: Banner; parentId?: string } | undefined {
  const candidates: { banner: Banner; parentId?: string }[] = [];
  for (const block of data.content) {
    if (block.type === "EmailArticleBody") break;
    if (block.type === "EmailImage" && (block.props.masthead || /^(banner|(?:email )?header)$/i.test(block.props.name))) {
      candidates.push({ banner: block });
    } else if (block.type === "EmailSection" && Array.isArray(block.props.content)) {
      for (const item of block.props.content) {
        if (item.type === "EmailImage" && (item.props.masthead || /^(masthead|(?:photo |color |email )?header)$/i.test(block.props.name))) {
          candidates.push({ banner: item, parentId: block.props.id });
        }
      }
    }
  }
  return candidates.find(({ banner }) => banner.props.masthead) ?? candidates[0];
}

export function mastheadVisual(settings: EmailMasthead, photo: string | null) {
  const usesPhoto = settings.mode === "photo" && !!photo;
  const tint = settings.tintColor.slice(1, 7).match(/../g)?.map((part) => Number.parseInt(part, 16)).join(",");
  // contentUrl validates the URL first. Escape delimiters used in the generated CSS.
  const photoCss = usesPhoto ? photo.replace(/['"()]/g, (char) => `%${char.charCodeAt(0).toString(16)}`) : "";
  const overlay = `rgba(${tint},${settings.strength / 100})`;
  const visibleColor = usesPhoto && settings.strength >= 60 ? settings.tintColor : settings.backgroundColor;
  const [red, green, blue] = visibleColor.slice(1).match(/../g)!.map((part) => Number.parseInt(part, 16));
  return {
    usesPhoto,
    plainPhoto: usesPhoto && settings.strength === 0 && settings.logoSource === "none",
    ink: (red * 299 + green * 587 + blue * 114) / 1000 > 151 ? "#182027" : "#FFFFFF",
    backgroundImage: usesPhoto ? `linear-gradient(${overlay},${overlay}),url('${photoCss}')` : undefined,
  };
}
