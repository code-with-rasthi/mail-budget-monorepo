import type { ComponentData, Data } from "@puckeditor/core";
import type { Workspace } from "@/components/editor/workspace-model";

export const CLOUDLINE_LAYOUT_REVISION = 6;

function isCTA(block: ComponentData) {
  return (
    block.type === "Section" &&
    (block.props.id === "flywill-cta" ||
      (block.props.name === "Subscription CTA" &&
        String(block.props.anchor ?? "").startsWith("subscribe")))
  );
}
function findCTA(blocks: ComponentData[]): ComponentData | undefined {
  for (const block of blocks) {
    if (isCTA(block)) return block;
    if (Array.isArray(block.props.content)) {
      const found = findCTA(block.props.content);
      if (found) return found;
    }
  }
}
function withoutIdentity(block: ComponentData): unknown {
  const copy = structuredClone(block);
  const visit = (item: ComponentData) => {
    delete (item.props as Record<string, unknown>).id;
    delete item.props.anchor;
    if (Array.isArray(item.props.content)) item.props.content.forEach(visit);
  };
  visit(copy);
  return copy;
}

function migrateFooterAndColours(next: Workspace, defaultFooter: Data) {
  const home = next.pages.find((page) => page.path === "/");
  const hero = home?.data.content.find(
    (block) => block.type === "Section" && block.props.id === "flywill-hero",
  );
  if (hero && home) {
    hero.props.style = {
      ...hero.props.style,
      background: "#0082EA",
      backgroundType: "gradient",
      gradientTo: "#FFFFFF",
      gradientAngle: 180,
      backgroundOpacity: 100,
    };
    Object.assign((home.data.root.props ??= {}), { background: "#FFFFFF" });
  }
  const header = next.parts.header.content.find((block) => block.props.id === "flywill-header");
  if (header)
    header.props.style = {
      ...header.props.style,
      background: "#FFFFFF",
      backgroundType: "solid",
      backgroundOpacity: 80,
    };

  const hasFooter = home?.data.content.some(
    (block) => block.type === "SitePart" && block.props.part === "footer",
  );
  const homeCTA = hasFooter ? home?.data.content.find(isCTA) : undefined;
  const footer = next.parts.footer;
  const wrap = footer.content.find(
    (block) =>
      block.type === "Section" &&
      block.props.id === "footer-wrap" &&
      Array.isArray(block.props.content),
  );
  let sharedCTA = findCTA(footer.content);
  if (homeCTA && sharedCTA) sharedCTA.props = structuredClone(homeCTA.props);
  if (!sharedCTA) {
    const source = homeCTA ?? (wrap ? findCTA(defaultFooter.content) : undefined);
    if (source) {
      sharedCTA = structuredClone(source);
      if (wrap) wrap.props.content = [sharedCTA, ...wrap.props.content];
      else footer.content = [sharedCTA, ...footer.content];
    }
  }
  if (wrap) {
    wrap.props.name = "Footer with subscription CTA";
    wrap.props.style = {
      ...wrap.props.style,
      background: "#DDF0FF",
      backgroundType: "gradient",
      gradientTo: "#53A8ED",
      gradientAngle: 180,
      backgroundOpacity: 100,
      paddingTop: 0,
      paddingBottom: wrap.props.style.paddingBottom ?? 30,
      gap: 36,
    };
    if (sharedCTA)
      sharedCTA.props.style = {
        ...sharedCTA.props.style,
        background: "transparent",
        backgroundType: "solid",
      };
  }
  if (homeCTA && sharedCTA && home) {
    home.data.content = home.data.content.filter((block) => block !== homeCTA);
    // Remove identical cloned CTAs from other Cloudline pages, retaining custom page-specific sections.
    const original = JSON.stringify(withoutIdentity(homeCTA));
    for (const page of next.pages) {
      if (
        page === home ||
        !page.data.content.some(
          (block) => block.type === "SitePart" && block.props.part === "footer",
        )
      )
        continue;
      page.data.content = page.data.content.filter(
        (block) => !isCTA(block) || JSON.stringify(withoutIdentity(block)) !== original,
      );
    }
  }
}

function migrateHomeOverlap(next: Workspace) {
  const home = next.pages.find((page) => page.path === "/");
  const hero = home?.data.content.find(
    (block) => block.type === "Section" && block.props.id === "flywill-hero",
  );
  const panel = home?.data.content.find(
    (block) => block.type === "Section" && block.props.id === "flywill-white-panel",
  );
  if (!hero || !panel) return;
  hero.props.style = {
    ...hero.props.style,
    paddingBottom: Math.max(220, hero.props.style.paddingBottom ?? hero.props.style.padding ?? 0),
    paddingBottomMobile: Math.max(128, hero.props.style.paddingBottomMobile ?? 128),
    zIndex: 0,
  };
  panel.props.style = {
    ...panel.props.style,
    position: "relative",
    outerGutter: true,
    marginTop: -192,
    marginTopMobile: -72,
    zIndex: 2,
  };
  const decorations = Array.isArray(hero.props.content)
    ? (hero.props.content as ComponentData[])
    : [];
  for (const block of decorations) {
    if (block.props.id === "hero-cloud-left")
      block.props.style = { ...block.props.style, bottom: "35%" };
    if (block.props.id === "hero-paper-plane")
      block.props.style = { ...block.props.style, bottom: "12%" };
  }
}

function migrateFooterOverlap(next: Workspace) {
  const home = next.pages.find((page) => page.path === "/");
  const panelIndex =
    home?.data.content.findIndex(
      (block) => block.type === "Section" && block.props.id === "flywill-white-panel",
    ) ?? -1;
  if (!home || panelIndex < 0) return;
  const panel = home.data.content[panelIndex];
  const footer = home.data.content[panelIndex + 1];
  if (footer?.type !== "SitePart" || footer.props.part !== "footer") return;
  const panelZIndex = Math.max(2, panel.props.style.zIndex ?? 2);
  panel.props.style = { ...panel.props.style, position: "relative", zIndex: panelZIndex };
  footer.props.style = {
    ...footer.props.style,
    position: "relative",
    marginTop: -192,
    marginTopMobile: -72,
    zIndex: panelZIndex - 1,
  };
}

function migrateFooterGradient(next: Workspace) {
  const footer = next.parts.footer.content.find(
    (block) => block.type === "Section" && block.props.id === "footer-wrap",
  );
  if (footer)
    footer.props.style = {
      ...footer.props.style,
      background: "#FFFFFF",
      backgroundType: "gradient",
      gradientTo: "#45A4F0",
      gradientAngle: 180,
      backgroundOpacity: 100,
    };
}

function sortedJSON(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedJSON);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, sortedJSON(item)]),
    );
  return value;
}
function comparableArchive(data: Data) {
  const copy = structuredClone(data);
  // Puck adds these defaults when a starter is opened, even without authored edits.
  const rootProps = copy.root.props as Record<string, unknown> | undefined;
  if (rootProps?.partOnly === false) delete rootProps.partOnly;
  if (rootProps?.id === "root") delete rootProps.id;
  if (copy.zones && Object.values(copy.zones).every((items) => items.length === 0))
    delete copy.zones;
  const stripEmptyReadOnly = (item: { readOnly?: object }) => {
    if (item.readOnly && Object.keys(item.readOnly).length === 0) delete item.readOnly;
  };
  const visit = (items: ComponentData[]) =>
    items.forEach((item) => {
      stripEmptyReadOnly(item);
      if (Array.isArray(item.props.content)) visit(item.props.content);
    });
  stripEmptyReadOnly(copy.root);
  visit(copy.content);
  return JSON.stringify(sortedJSON(copy));
}
function migrateArchive(next: Workspace, upgrade?: { previous: Data; next: Data }) {
  if (!upgrade) return;
  const page = next.pages.find((page) => page.id === "newsletter");
  // Only replace the untouched starter. Renamed pages retain their name/URL; authored pages stay intact.
  if (page && comparableArchive(page.data) === comparableArchive(upgrade.previous))
    page.data = structuredClone(upgrade.next);
}
/** Apply each requested layout revision once; preserve subsequent customer edits. */
export function migrateCloudlineWorkspace(
  workspace: Workspace,
  defaultFooter: Data,
  archiveUpgrade?: { previous: Data; next: Data },
): Workspace {
  const revision = workspace.templateRevision ?? 0;
  if (revision >= CLOUDLINE_LAYOUT_REVISION) return workspace;
  const next = structuredClone(workspace);
  if (revision < 1) migrateFooterAndColours(next, defaultFooter);
  if (revision < 2) migrateHomeOverlap(next);
  if (revision < 3) migrateFooterOverlap(next);
  if (revision < 4) migrateFooterGradient(next);
  if (revision < 6) migrateArchive(next, archiveUpgrade);
  next.templateRevision = CLOUDLINE_LAYOUT_REVISION;
  return next;
}
