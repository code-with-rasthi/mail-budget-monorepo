import { createTemplateRegistry } from "./template-model";
import { cloudlineTemplate } from "./cloudline/template";
import { logoipsumTemplate } from "./logoipsum/template";

// Register each future website design here. The editor never imports its files.
export const websiteTemplates = createTemplateRegistry([cloudlineTemplate, logoipsumTemplate]);
export const DEFAULT_WEBSITE_TEMPLATE = "cloudline";
