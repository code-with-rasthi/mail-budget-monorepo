import type { NewsletterDesign } from "./model";
import { logoipsumNewsletterTemplate } from "./logoipsum-newsletter.ts";
import { avenueNewsletterTemplate } from "./avenue-newsletter.ts";
import { aeraNewsletterTemplate } from "./aera-newsletter.ts";
import { formaNewsletterTemplate } from "./forma-newsletter.ts";
import { dailyEditNewsletterTemplate } from "./daily-edit-newsletter.ts";
import { veeeraNewsletterTemplate } from "./veeera-newsletter.ts";
import { journiaNewsletterTemplate } from "./journia-newsletter.ts";

export const defaultNewsletterTemplates: (NewsletterDesign & {
  id: string;
  description: string;
})[] = [
  logoipsumNewsletterTemplate,
  avenueNewsletterTemplate,
  aeraNewsletterTemplate,
  formaNewsletterTemplate,
  dailyEditNewsletterTemplate,
  veeeraNewsletterTemplate,
  journiaNewsletterTemplate,
];
