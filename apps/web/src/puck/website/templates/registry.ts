import { createTemplateRegistry } from "./template-model";
import { cloudlineTemplate } from "./cloudline/template";
import { logoipsumTemplate } from "./logoipsum/template";
import { aeraTemplate } from "./aera/template";
import { formaTemplate } from "./forma/template";
import { avenueTemplate } from "./avenue/template";

// Register each future website design here. The editor never imports its files.
export const websiteTemplates = createTemplateRegistry([
  cloudlineTemplate,
  logoipsumTemplate,
  aeraTemplate,
  formaTemplate,
  avenueTemplate,
]);
export const DEFAULT_WEBSITE_TEMPLATE = "cloudline";
