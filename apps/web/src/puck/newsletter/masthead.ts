import type { EmailHeaderImage, NewsletterData } from "./model";
import { localRasterImage, replaceImageSource } from "../shared/image-crop.ts";
import { literalColorHex, paletteHex, resolvePalettePaint, type ColorPalette } from "../shared/palette.ts";

export const MASTHEAD_HEIGHT = 152;
export const MASTHEAD_LOGO_SIZE = { min: 16, max: 96 };
export const MASTHEAD_WORDS = ["Powered by", "Together with", "Presented by"] as const;
export const MASTHEAD_PHOTOS = [
  { src: "/templates/logoipsum/newsletter/sample/outdoor-discoveries.png", alt: "Outdoor discoveries" },
  { src: "/templates/logoipsum/newsletter/sample/architecture-perspectives.png", alt: "Architecture in sunlight" },
  { src: "/templates/aera/ocean-view-room.png", alt: "An ocean-view room" },
  { src: "/templates/aera/quarry-landscape.png", alt: "Quarry landscape" },
  { src: "/templates/forma/culture.png", alt: "People talking by a window" },
  { src: "/templates/forma/hero.png", alt: "City architecture" },
  { src: "/templates/logoipsum/newsletter/sample/railway-at-sunrise.png", alt: "Railway at sunrise" },
  { src: "/templates/logoipsum/newsletter/sample/sunset-celebration.png", alt: "Sunset celebration" },
  { src: "/templates/aera/chrome-sculpture.png", alt: "Chrome sculpture" },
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
    logoSrc: localRasterImage(props.logoSrc) ? props.logoSrc : text(props.logoSrc, 2048),
    logoAlt: text(props.logoAlt, 1000),
    logoSize: bounded(props.logoSize, defaultEmailMasthead.logoSize, MASTHEAD_LOGO_SIZE.min, MASTHEAD_LOGO_SIZE.max),
    logoAlign: props.logoAlign === "left" || props.logoAlign === "right" ? props.logoAlign : "center",
    showLine: props.showLine === true,
    words: text(props.words, 80),
    lineLogoSrc: localRasterImage(props.lineLogoSrc) ? props.lineLogoSrc : text(props.lineLogoSrc, 2048),
    lineLogoAlt: text(props.lineLogoAlt, 1000),
  };
  return palette ? resolvePalettePaint(settings, palette, preserveLiteral) : settings;
}

type Block = NewsletterData["content"][number];
type Banner = Extract<Block, { type: "EmailImage" }>;
export function headerPhotoPatch(current: Pick<Banner["props"], "src" | "style">, photo: EmailHeaderImage) {
  return {
    ...(photo.src !== current.src && replaceImageSource(photo.src)),
    style: { ...current.style, alt: photo.alt },
  };
}
type Section = Extract<Block, { type: "EmailSection" }>;
const headerName = /^(masthead|(?:photo |color |email )?header)$/i;

export function postHeaderSection(data: NewsletterData): Section | undefined {
  const id = data.root.props?.headerSectionId;
  if (id) return data.content.find((item): item is Section => item.type === "EmailSection" && item.props.id === id);
  const parentId = emailHeaderBanner(data)?.parentId;
  for (const item of data.content) {
    if (item.type === "EmailArticleBody") break;
    if (item.type === "EmailSection" && (parentId ? item.props.id === parentId : headerName.test(item.props.name))) {
      return item;
    }
  }
}

export function visibleEmailBlocks(data: NewsletterData) {
  const root = data.root.props;
  return root?.showHeader === false && root.headerSectionId
    ? data.content.filter((item) => item.type !== "EmailSection" || item.props.id !== root.headerSectionId)
    : data.content;
}

export function emailHeaderBanner(data: NewsletterData): { banner: Banner; parentId?: string } | undefined {
  const { headerSectionId, headerImageId } = data.root.props ?? {};
  if (headerSectionId) {
    const section = postHeaderSection(data);
    const banner = section?.props.content.find((item): item is Banner =>
      item.type === "EmailImage" && (headerImageId ? item.props.id === headerImageId : !!item.props.masthead));
    return banner && { banner, parentId: headerSectionId };
  }
  const candidates: { banner: Banner; parentId?: string }[] = [];
  for (const block of data.content) {
    if (block.type === "EmailArticleBody") break;
    if (block.type === "EmailImage" && (block.props.masthead || /^(banner|(?:email )?header)$/i.test(block.props.name))) {
      candidates.push({ banner: block });
    } else if (block.type === "EmailSection" && Array.isArray(block.props.content)) {
      for (const item of block.props.content) {
        if (item.type === "EmailImage" && (item.props.masthead || headerName.test(block.props.name))) {
          candidates.push({ banner: item, parentId: block.props.id });
        }
      }
    }
  }
  return candidates.find(({ banner }) => banner.props.masthead) ?? candidates[0];
}

/** Whether the selected block is the email's header, or the banner inside it. */
export function selectsPostHeader(data: NewsletterData, selectedId?: string) {
  // Without a banner there is no banner ID, so "nothing selected" must not count as a match.
  return !!selectedId &&
    (selectedId === postHeaderSection(data)?.props.id || selectedId === emailHeaderBanner(data)?.banner.props.id);
}

export function isPlainMasthead(settings: EmailMasthead) {
  return settings.mode === "photo" && settings.strength === 0 && settings.logoSource === "none";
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
    plainPhoto: usesPhoto && isPlainMasthead(settings),
    ink: (red * 299 + green * 587 + blue * 114) / 1000 > 151 ? "#182027" : "#FFFFFF",
    backgroundImage: usesPhoto ? `linear-gradient(${overlay},${overlay}),url('${photoCss}')` : undefined,
  };
}
