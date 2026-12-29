import type { NewsletterDesign } from "./model";
import { logoipsumNewsletterTemplate } from "./logoipsum-newsletter.ts";
import { avenueNewsletterTemplate } from "./avenue-newsletter.ts";
import { aeraNewsletterTemplate } from "./aera-newsletter.ts";
import { formaNewsletterTemplate } from "./forma-newsletter.ts";

export const defaultNewsletterTemplates: (NewsletterDesign & {
  id: string;
  description: string;
})[] = [
  logoipsumNewsletterTemplate,
  avenueNewsletterTemplate,
  aeraNewsletterTemplate,
  formaNewsletterTemplate,
];
