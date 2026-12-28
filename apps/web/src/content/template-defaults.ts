import type { NewsletterDesign } from "./model";
import { logoipsumNewsletterTemplate } from "./logoipsum-newsletter";
import { avenueNewsletterTemplate } from "./avenue-newsletter";
import { aeraNewsletterTemplate } from "./aera-newsletter";
import { formaNewsletterTemplate } from "./forma-newsletter";
import { journiaNewsletterTemplate } from "./journia-newsletter";

export const defaultNewsletterTemplates: (NewsletterDesign & {
  id: string;
  description: string;
})[] = [
  logoipsumNewsletterTemplate,
  avenueNewsletterTemplate,
  aeraNewsletterTemplate,
  formaNewsletterTemplate,
  journiaNewsletterTemplate,
];
