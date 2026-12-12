import type { WebsiteTemplate } from "../template-model";
import { cloudlineHeader, cloudlineFooter, cloudlinePresets } from "./document";
import { cloudlineArticle } from "./article";
import { cloudlineBlockDefaults } from "./block-defaults";
import { cloudlineAssets } from "./assets";
import { cloudlineSectionCatalog } from "./section-catalog";
import {
  cloudlinePageLayouts,
  createLegacyCloudlineWorkspace,
  upgradeCloudlineWorkspace,
} from "./workspace-upgrade";
import { bindDefaultNavigation } from "./navigation";
import { CLOUDLINE_LAYOUT_REVISION } from "./migrations";

const layouts = cloudlinePageLayouts().map((layout) => {
  const data = structuredClone(layout.data);
  bindDefaultNavigation(data.content);
  return { ...layout, data };
});
const parts = structuredClone({ header: cloudlineHeader, footer: cloudlineFooter });
bindDefaultNavigation(parts.header.content);
bindDefaultNavigation(parts.footer.content);
export const cloudlineTemplate: WebsiteTemplate = {
  id: "cloudline",
  aliases: ["flywill"],
  version: 1,
  name: "Cloudline",
  tone: "blue",
  description: "A bright publication website with clouds, articles and reusable sections.",
  previewHref: "/templates/cloudline",
  pages: [
    "home",
    "about",
    "newsletter",
    "services",
    "advertise",
    "sponsor",
    "contact",
    "privacy",
  ].map((id) => {
    const layout = layouts.find((layout) => layout.id === id)!;
    const data = structuredClone(layout.data);
    bindDefaultNavigation(data.content);
    return { id, name: layout.name, path: id === "home" ? "/" : `/${id}`, data };
  }),
  layouts,
  parts,
  articleTemplate: cloudlineArticle,
  presets: cloudlinePresets,
  sections: cloudlineSectionCatalog.map((section) => ({
    ...section,
    blocks: cloudlinePresets.find((preset) => preset.id === section.id)!.blocks,
  })),
  assets: Object.entries(cloudlineAssets).map(([id, src]) => ({
    id,
    name: id.replace(/([A-Z])/g, " $1").replace(/^./, (letter) => letter.toUpperCase()),
    src,
  })),
  blockDefaults: (() => {
    const defaults = structuredClone(cloudlineBlockDefaults);
    const menu = { type: "Menu", props: { id: "menu-default", items: defaults.Menu.items } };
    bindDefaultNavigation([menu]);
    defaults.Menu.items = menu.props.items;
    return defaults;
  })(),
  workspaceDefaults: {
    templateRevision: CLOUDLINE_LAYOUT_REVISION,
    brandingRevision: 1,
    servicesRevision: 2,
    advertiseRevision: 1,
  },
  upgrade: upgradeCloudlineWorkspace,
  importLegacy: createLegacyCloudlineWorkspace,
};
