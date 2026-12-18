import { initialNewsletter } from "../puck/newsletter/document";
import { newsletterBody } from "./templates";
import { articleEmailTemplate } from "./email-template";
import type { NewsletterDesign } from "./model";
import { logoipsumNewsletterTemplate } from "./logoipsum-newsletter";
import { avenueNewsletterTemplate } from "./avenue-newsletter";
import { aeraNewsletterTemplate } from "./aera-newsletter";

export const defaultNewsletterTemplates: (NewsletterDesign & {
  id: string;
  description: string;
})[] = [
  {
    id: "weekly-letter",
    name: "The Weekly Letter",
    description: "A warm editorial newsletter with a lead story, image and two columns.",
    body: newsletterBody(initialNewsletter),
    email: articleEmailTemplate(initialNewsletter),
  },
  logoipsumNewsletterTemplate,
  avenueNewsletterTemplate,
  aeraNewsletterTemplate,
];
