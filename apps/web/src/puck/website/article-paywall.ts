import { paddingStyles, type PaddingStyle } from "../shared/padding.ts";

export type PaywallVariant = "signIn" | "paid";

export type PaywallCopy = {
  heading: string;
  description: string;
  action: string;
  note: string;
  signIn: string;
  emailPlaceholder: string;
  dismiss: string;
};

export type PaywallDesign = PaddingStyle & {
  background: string;
  headingColor: string;
  headingSize: number;
  descriptionColor: string;
  descriptionSize: number;
  buttonBackground: string;
  buttonColor: string;
  buttonSize: number;
  buttonRadius?: number;
  linkColor: string;
  showLock: boolean;
  lockColor: string;
  fade: boolean;
  blur: number;
  fadeHeight: number;
  padding: number;
  gap: number;
};

export type ArticlePaywall = {
  signIn: PaywallCopy;
  paid: PaywallCopy;
  design: PaywallDesign;
};

/** Sample texts we shipped before. The editor saves samples into the website, so they still turn up. */
const EARLIER_SAMPLES: { [K in keyof PaywallCopy]?: string[] } = {
  note: ["Then $8 a month. Cancel any time."],
};

/** Whether a text of the paid paywall is still our sample, so not something the owner wrote. */
export function isPaidSample(field: keyof PaywallCopy, text: string) {
  const samples = [articlePaywall().paid[field], ...(EARLIER_SAMPLES[field] ?? [])];
  return samples.includes(text.trim());
}

/** On a narrow screen the sides shrink, so the text keeps its room. */
export function paywallPadding(design: PaddingStyle) {
  const { paddingTop, paddingRight, paddingBottom, paddingLeft } = paddingStyles(design);
  return `${paddingTop} min(${paddingRight}, 8cqi) ${paddingBottom} min(${paddingLeft}, 8cqi)`;
}

export type PaywallPreview = { variant: PaywallVariant; settings: ArticlePaywall };

export function articlePaywall(saved?: { [K in keyof ArticlePaywall]?: Partial<ArticlePaywall[K]> }): ArticlePaywall {
  return {
    signIn: {
      heading: "Keep reading for free",
      description: "Add your email to read the rest of this story. You’ll also get our next ones in your inbox.",
      action: "Subscribe",
      emailPlaceholder: "Your email address",
      note: "Already subscribed?",
      signIn: "Sign in",
      dismiss: "Not now",
      ...saved?.signIn,
    },
    paid: {
      heading: "Keep reading with Plus",
      description: "Get the rest of this story, plus every paid story we send. Try it free for 7 days.",
      action: "Unlock now",
      note: "Then $8 a month.",
      signIn: "Sign in",
      emailPlaceholder: "",
      dismiss: "",
      ...saved?.paid,
    },
    design: {
      background: "#FFFFFF",
      headingColor: "#111111",
      headingSize: 32,
      descriptionColor: "#525866",
      descriptionSize: 16,
      buttonBackground: "#2D7FF9",
      buttonColor: "#FFFFFF",
      buttonSize: 15,
      linkColor: "#1757B6",
      showLock: true,
      lockColor: "#2D7FF9",
      fade: true,
      blur: 2,
      fadeHeight: 150,
      padding: 24,
      gap: 16,
      ...saved?.design,
    },
  };
}
