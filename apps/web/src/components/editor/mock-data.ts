export type EditorMode = "website" | "newsletter";
export type EditorTab = "pages" | "templates" | "elements" | "texts" | "uploads";
export type BlockKind =
  "section" | "text" | "form" | "image" | "button" | "columns" | "posts" | "footer" | "divider";
// Divider is an email-specific block; shared presentation types stay independent of Puck.

export type MockLayer = {
  id: string;
  name: string;
  kind: BlockKind;
  slotLabel?: string;
  children?: MockLayer[];
};

export type MockPage = {
  id: string;
  name: string;
  path: string;
  layers: MockLayer[];
};

export const DEMO_PAGES: Record<EditorMode, MockPage[]> = {
  website: [
    {
      id: "home",
      name: "Home page",
      path: "/",
      layers: [
        {
          id: "hero",
          name: "Hero Section",
          kind: "section",
          children: [
            { id: "hero-text", name: "Text", kind: "text" },
            { id: "hero-form", name: "Forms", kind: "form" },
          ],
        },
        {
          id: "articles",
          name: "Section 2",
          kind: "section",
          children: [
            { id: "articles-title", name: "Latest Articles", kind: "text" },
            { id: "articles-list", name: "Article list", kind: "posts" },
          ],
        },
        {
          id: "about",
          name: "Section 3",
          kind: "section",
          children: [
            { id: "about-image", name: "Image", kind: "image" },
            { id: "about-copy", name: "Text", kind: "text" },
          ],
        },
        {
          id: "cta",
          name: "Final CTA",
          kind: "section",
          children: [
            { id: "cta-text", name: "Heading", kind: "text" },
            { id: "cta-button", name: "Subscribe button", kind: "button" },
          ],
        },
      ],
    },
    {
      id: "about-page",
      name: "About us page",
      path: "/about",
      layers: [
        {
          id: "about-header",
          name: "Page header",
          kind: "section",
          children: [{ id: "about-title", name: "About us", kind: "text" }],
        },
        {
          id: "about-story",
          name: "Our story",
          kind: "columns",
          children: [
            { id: "story-image", name: "Portrait", kind: "image" },
            { id: "story-text", name: "Our story", kind: "text" },
          ],
        },
        { id: "about-footer", name: "Footer", kind: "footer" },
      ],
    },
    {
      id: "newsletter-page",
      name: "Newsletter",
      path: "/newsletter",
      layers: [
        {
          id: "newsletter-header",
          name: "Newsletter header",
          kind: "section",
          children: [{ id: "newsletter-title", name: "The newsletter", kind: "text" }],
        },
        { id: "newsletter-posts", name: "Recent issues", kind: "posts" },
        { id: "newsletter-signup", name: "Subscribe form", kind: "form" },
      ],
    },
    {
      id: "privacy",
      name: "Privacy Policy",
      path: "/privacy",
      layers: [
        {
          id: "privacy-section",
          name: "Privacy policy",
          kind: "section",
          children: [
            { id: "privacy-title", name: "Heading", kind: "text" },
            { id: "privacy-body", name: "Policy text", kind: "text" },
          ],
        },
        { id: "privacy-footer", name: "Footer", kind: "footer" },
      ],
    },
  ],
  newsletter: [
    {
      id: "email-template",
      name: "Newsletter template",
      path: "Default newsletter",
      layers: [
        {
          id: "email-header",
          name: "Email header",
          kind: "section",
          children: [{ id: "email-brand", name: "Publication name", kind: "text" }],
        },
        { id: "email-article", name: "Article content", kind: "text" },
        {
          id: "email-columns",
          name: "Two columns",
          kind: "columns",
          children: [
            { id: "email-image", name: "Image", kind: "image" },
            { id: "email-text", name: "Text", kind: "text" },
          ],
        },
        { id: "email-footer", name: "Email footer", kind: "footer" },
      ],
    },
    {
      id: "welcome-email",
      name: "Welcome email",
      path: "Welcome template",
      layers: [
        { id: "welcome-header", name: "Welcome", kind: "text" },
        { id: "welcome-body", name: "Introduction", kind: "text" },
        { id: "welcome-button", name: "Read the latest", kind: "button" },
        { id: "welcome-footer", name: "Email footer", kind: "footer" },
      ],
    },
  ],
};

export const TEMPLATE_OPTIONS: Record<
  EditorMode,
  { id: string; name: string; tone: string; description: string }[]
> = {
  website: [
    {
      id: "default",
      name: "Website Template Name",
      tone: "blue",
      description: "A clean home for your publication",
    },
    {
      id: "editorial",
      name: "Editorial",
      tone: "sand",
      description: "Thoughtful type and generous space",
    },
    {
      id: "studio",
      name: "Studio",
      tone: "lavender",
      description: "A little more color and character",
    },
  ],
  newsletter: [
    {
      id: "minimal",
      name: "Minimal Newsletter",
      tone: "blue",
      description: "Let your words lead the way",
    },
    {
      id: "letter",
      name: "The Letter",
      tone: "sand",
      description: "A personal note to your readers",
    },
    {
      id: "branded",
      name: "Branded",
      tone: "lavender",
      description: "An unmistakably yours newsletter",
    },
  ],
};

export const ELEMENT_OPTIONS: {
  kind: BlockKind;
  name: string;
  description: string;
}[] = [
  { kind: "section", name: "Section", description: "Give your content a home" },
  { kind: "columns", name: "Columns", description: "A side-by-side layout" },
  { kind: "text", name: "Text", description: "Say something worth reading" },
  {
    kind: "image",
    name: "Image",
    description: "Make a little room for a visual",
  },
  { kind: "button", name: "Button", description: "A clear next step" },
  { kind: "form", name: "Subscribe form", description: "Welcome a new reader" },
  {
    kind: "posts",
    name: "Article list",
    description: "The latest from your publication",
  },
  { kind: "footer", name: "Footer", description: "The details at the end" },
];

export type BlockStyle = import("@/puck/shared/responsive-style").ResponsiveStyle &
  import("@/puck/shared/responsive-layout").ResponsiveLayout &
  import("@/puck/shared/padding").PaddingStyle &
  import("@/puck/shared/margin").MarginStyle & {
    width: number;
    height: number;
    widthMode: string;
    heightMode: string;
    align: string;
    verticalAlign: string;
    direction: string;
    gap: number;
    padding: number;
    font: string;
    weight: string;
    color: string;
    fontSize: number;
    fontUnit: string;
    letterSpacing: number;
    lineHeight: number;
    background: string;
    borderColor: string;
    borderWidth: number;
    borderTopWidth?: number;
    borderRightWidth?: number;
    borderBottomWidth?: number;
    borderLeftWidth?: number;
    radius: number;
    opacity: number;
    shadow: string;
    overlay: string;
    overlayOpacity: number;
    label: string;
    url: string;
    fit: string;
    alt: string;
    columns: number;
    columnsTablet?: number;
    columnsMobile?: number;
    columnSpan?: number;
    rowSpan?: number;
    // Website layout options are optional so the email document stays independent.
    contentWidth?: boolean;
    outerGutter?: boolean;
    maxWidth?: number;
    minHeight?: number;
    position?: "static" | "relative" | "absolute" | "sticky";
    top?: string;
    right?: string;
    bottom?: string;
    left?: string;
    zIndex?: number;
    backgroundOpacity?: number;
    backgroundType?: "solid" | "gradient" | "image";
    backgroundImage?: string;
    backgroundImageMobile?: string;
    backgroundMobileMode?: "inherit" | "custom" | "none";
    backgroundSize?: "cover" | "contain" | "auto";
    backgroundPosition?: string;
    backgroundRepeat?: "no-repeat" | "repeat" | "repeat-x" | "repeat-y";
    backgroundSizeMobile?: "cover" | "contain" | "auto";
    backgroundPositionMobile?: string;
    backgroundRepeatMobile?: "no-repeat" | "repeat" | "repeat-x" | "repeat-y";
    gradientTo?: string;
    gradientAngle?: number;
    blur?: number;
    radiusTopLeft?: number;
    radiusTopRight?: number;
    radiusBottomLeft?: number;
    radiusBottomRight?: number;
    animation?: "none" | "fade-left" | "fade-right";
    animationDuration?: number;
    animationDelay?: number;
    hideMobile?: boolean;
    clip?: boolean;
    fluidText?: boolean;
    minFontSize?: number;
  };

export function defaultBlockStyle(block: MockLayer): BlockStyle {
  const container = ["section", "columns", "footer", "posts"].includes(block.kind);
  return {
    width: container ? 1200 : block.kind === "image" ? 480 : block.kind === "text" ? 87 : 320,
    height: container ? 420 : block.kind === "image" ? 320 : block.kind === "text" ? 24 : 48,
    widthMode: container ? "Fill" : "Fixed",
    heightMode: container ? "Hug" : "Fixed",
    align: "left",
    verticalAlign: "top",
    direction: "Vertical",
    gap: 16,
    padding: container ? 32 : 0,
    font: "Inter",
    weight: "Regular",
    color: "#2C75CA",
    fontSize: block.name === "Heading" ? 32 : 24,
    fontUnit: "Px",
    letterSpacing: 0,
    lineHeight: 1.2,
    background: "#FFFFFF",
    borderColor: "#E8E8E8",
    borderWidth: 0,
    radius: 0,
    opacity: 100,
    shadow: "None",
    overlay: "#000000",
    overlayOpacity: 0,
    label: block.kind === "form" ? "Subscribe" : "Read more",
    url: "",
    fit: "Cover",
    alt: "",
    columns: 2,
  };
}

export function findLayer(layers: MockLayer[], id: string): MockLayer | undefined {
  for (const layer of layers) {
    if (layer.id === id) return layer;
    const found = layer.children && findLayer(layer.children, id);
    if (found) return found;
  }
}
