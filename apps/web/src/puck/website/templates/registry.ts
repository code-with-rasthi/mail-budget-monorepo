import { createTemplateRegistry } from "./template-model";
import { cloudlineTemplate } from "./cloudline/template";
import { logoipsumTemplate } from "./logoipsum/template";
import { aeraTemplate } from "./aera/template";
import { formaTemplate } from "./forma/template";
import { avenueTemplate } from "./avenue/template";
import { dailyEditTemplate } from "./daily-edit/template";
import { veeeraTemplate } from "./veeera/template";
import { journiaTemplate } from "./journia/template";

// Register each future website design here. The editor never imports its files.
export const websiteTemplates = createTemplateRegistry([
  cloudlineTemplate,
  logoipsumTemplate,
  aeraTemplate,
  formaTemplate,
  avenueTemplate,
  dailyEditTemplate,
  veeeraTemplate,
  journiaTemplate,
]);
export const DEFAULT_WEBSITE_TEMPLATE = "cloudline";
