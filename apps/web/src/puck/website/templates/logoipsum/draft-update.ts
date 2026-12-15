import type { ComponentData, Data } from "@puckeditor/core";
import {
  addPage,
  clonePageData,
  MAX_WEBSITE_PAGES,
  pageView,
  updateDocument,
  type WebsitePage,
  type Workspace,
} from "../../../../components/editor/workspace-model.ts";
import { cloneWebsiteBlocks } from "../../document-utils.ts";
import type { BlockStyle } from "../../../../components/editor/mock-data";
import type { WebsiteRoot } from "../../model";
import { rebindTemplatePageLinks } from "../template-model.ts";
import { logoipsumAboutPage } from "./document.ts";
import { logoipsumAboutSections } from "./about.ts";
import { logoipsumAssets } from "./assets.ts";
import { logoipsumTeam, logoipsumTeamMembers, logoipsumTeamPortraits } from "./team.ts";
import {
  logoipsumBeliefImages,
  logoipsumBeliefs,
  logoipsumBeliefsCss,
  logoipsumBeliefsCssLabel,
} from "./beliefs.ts";
import { pageCssError } from "../../page-custom-css.ts";
import { logoipsumCuriosity } from "./curiosity.ts";
import { logoipsumGoodReads } from "./good-reads.ts";
import { logoipsumFeaturedNews } from "./featured-news.ts";
import { logoipsumNewsletterPage } from "./newsletter-archive.ts";
import { logoipsumContactPage } from "./contact.ts";
import { logoipsumPrivacyPage } from "./privacy.ts";
import { logoipsumAdvertisePage } from "./advertise.ts";
import { legacyLogoipsumArticle, logoipsumArticle } from "./article.ts";
import {
  highlightCardClass,
  highlightCardStyle,
  highlightDividerGridStyle,
  highlightDividerStyle,
  highlightGridStyle,
  logoipsumHighlights,
  logoipsumHighlightsVersion,
} from "./highlights.ts";

const logoipsumGoodReadsVersion = 5;
const logoipsumCuriosityVersion = 6;
const logoipsumFeaturedNewsVersion = 7;
const logoipsumNewsletterVersion = 8;
const logoipsumArticleVersion = 9;
const logoipsumContactVersion = 10;
const logoipsumPrivacyVersion = 11;
const logoipsumAdvertiseVersion = 12;
export const logoipsumTemplateVersion = logoipsumAdvertiseVersion;
const logoipsumBeliefsRevision = 2;
const logoipsumBeliefPhotosRevision = 3;
const logoipsumTeamRevision = 4;
const logoipsumInfiniteTeamRevision = 5;
export const logoipsumAboutRevision = 7;

export function needsLogoipsumHomeUpdate(workspace: Workspace, view: string) {
  return (
    workspace.templateId === "logoipsum" &&
    (workspace.templateVersion ?? 0) < logoipsumTemplateVersion &&
    workspace.pages.some((page) => page.path === "/" && pageView(page.id) === view)
  );
}

const previousHighlightsCss =
  "/* Logoipsum highlight cards */\n" +
  "." +
  highlightCardClass +
  " { border-block: 1px solid #CBD1D4 !important; }";

function mergeStyle(current: BlockStyle, patch: Partial<BlockStyle>): BlockStyle {
  return {
    ...current,
    ...patch,
    responsive: {
      ...current.responsive,
      ...patch.responsive,
      tablet: { ...current.responsive?.tablet, ...patch.responsive?.tablet },
      mobile: { ...current.responsive?.mobile, ...patch.responsive?.mobile },
    },
  };
}

function staticHighlights(block: ComponentData): ComponentData {
  const content = block.props.content as ComponentData[] | undefined;
  if (!Array.isArray(content)) return block;

  const items = content.map((item) => {
    const numbered = item.props.name === "Numbered highlights";
    if (
      item.type === "Container" &&
      (numbered || item.props.name === "Highlights grid") &&
      Array.isArray(item.props.content)
    ) {
      if (
        !numbered &&
        item.props.content.every(
          (card: ComponentData) =>
            card.props.style.borderRightWidth !== undefined &&
            card.props.style.borderBottomWidth !== undefined,
        )
      )
        return item;
      const style = mergeStyle(
        item.props.style,
        numbered ? highlightGridStyle : highlightDividerGridStyle,
      );
      delete (style as BlockStyle & { interaction?: unknown }).interaction;
      const cards = item.props.content.map(
        (card: ComponentData, index: number, rows: ComponentData[]) => {
          const cardStyle = mergeStyle(
            card.props.style,
            numbered
              ? highlightCardStyle(index, rows.length)
              : highlightDividerStyle(index, rows.length),
          );
          const classes = (card.props.style.cssClass || "").split(/\s+/).filter(Boolean);
          cardStyle.cssClass = [...new Set([...classes, highlightCardClass])].join(" ");
          // The preset's dividers supersede the v3 cards' uniform border widths.
          delete cardStyle.responsive?.tablet?.borderWidth;
          delete cardStyle.responsive?.mobile?.borderWidth;
          return {
            ...card,
            props: { ...card.props, style: cardStyle },
          };
        },
      );
      return {
        ...item,
        props: { ...item.props, name: "Highlights grid", style, content: cards },
      };
    }
    return staticHighlights(item);
  });
  return items.some((item, index) => item !== content[index])
    ? { ...block, props: { ...block.props, content: items } }
    : block;
}

/** Bring the numbered highlights into the saved home page without replacing its other blocks. */
export function updateLogoipsumHighlights(data: Data, makeId?: () => string): Data {
  let content = data.content;
  const highlights = content.find(
    (item) =>
      item.type === "Section" &&
      (item.props.name === logoipsumHighlights.props.name ||
        item.props.id === logoipsumHighlights.props.id),
  );
  if (highlights) {
    const next = staticHighlights(highlights);
    if (next !== highlights) content = content.map((item) => (item === highlights ? next : item));
  } else {
    const hero = content.findIndex(
      (item) =>
        item.type === "Section" &&
        (item.props.name === "Logoipsum hero" ||
          item.props.style.backgroundImage === "/templates/logoipsum/hero/architecture.png"),
    );
    const footer = content.findIndex(
      (item) => item.type === "SitePart" && item.props.part === "footer",
    );
    const position = hero >= 0 ? hero + 1 : footer >= 0 ? footer : content.length;
    content = [
      ...content.slice(0, position),
      ...cloneWebsiteBlocks([logoipsumHighlights], makeId),
      ...content.slice(position),
    ];
  }

  const savedCss = (data.root.props as Partial<WebsiteRoot> | undefined)?.customCss;
  const prefill = typeof savedCss === "string" && savedCss.includes(previousHighlightsCss);
  const root = prefill
    ? {
        ...data.root,
        props: {
          ...data.root.props,
          customCss: savedCss.replace(previousHighlightsCss, "").trim() || undefined,
        },
      }
    : data.root;
  return content === data.content && root === data.root ? data : { ...data, root, content };
}

function sectionIndex(content: ComponentData[], section: ComponentData) {
  return content.findIndex(
    (block) =>
      block.type === "Section" &&
      (block.props.id === section.props.id || block.props.name === section.props.name),
  );
}

function insertMissingSection(
  data: Data,
  section: ComponentData,
  anchors: ComponentData[],
  makeId?: () => string,
): Data {
  const { content } = data;
  if (sectionIndex(content, section) >= 0) return data;

  const preceding = anchors.map((anchor) => sectionIndex(content, anchor)).find((index) => index >= 0);
  const footer = content.findIndex(
    (block) => block.type === "SitePart" && block.props.part === "footer",
  );
  const position = preceding !== undefined ? preceding + 1 : footer >= 0 ? footer : content.length;
  return {
    ...data,
    content: [
      ...content.slice(0, position),
      ...cloneWebsiteBlocks([section], makeId),
      ...content.slice(position),
    ],
  };
}

export function updateLogoipsumHome(
  data: Data,
  version = 0,
  makeId?: () => string,
  aboutId = logoipsumAboutPage.id,
): Data {
  let home = version < logoipsumHighlightsVersion ? updateLogoipsumHighlights(data, makeId) : data;
  if (version < logoipsumGoodReadsVersion)
    home = insertMissingSection(home, logoipsumGoodReads, [logoipsumHighlights], makeId);
  if (version < logoipsumCuriosityVersion)
    home = insertMissingSection(
      home,
      rebindTemplatePageLinks(logoipsumCuriosity, { [logoipsumAboutPage.id]: aboutId }),
      [logoipsumGoodReads, logoipsumHighlights],
      makeId,
    );
  if (version < logoipsumFeaturedNewsVersion)
    home = insertMissingSection(
      home,
      logoipsumFeaturedNews,
      [logoipsumCuriosity, logoipsumGoodReads, logoipsumHighlights],
      makeId,
    );
  return home;
}

// Template copies have unique block IDs. Compare everything the user can edit.
const articleLayoutSignature = (layout: Data) =>
  JSON.stringify(layout, (key, value) => key === "id" ? undefined : value);

export function updateLogoipsumDraft(
  workspace: Workspace,
  view: string,
  home: Data,
  makeId: () => string = () => crypto.randomUUID(),
): Workspace {
  if (!needsLogoipsumHomeUpdate(workspace, view)) return workspace;

  const version = workspace.templateVersion ?? 0;
  let updated = workspace;
  let aboutId: string | undefined;
  if (version < logoipsumCuriosityVersion) {
    const { id: templatePageId, path, name, data } = logoipsumAboutPage;
    const about = logoipsumDraftAbout(workspace);
    if (!about && workspace.pages.length >= MAX_WEBSITE_PAGES) return workspace;
    aboutId = about?.id ?? makeId();
    if (!about)
      updated = addPage(workspace, {
        id: aboutId,
        templatePageId,
        path,
        name,
        data: clonePageData(data, aboutId),
      });
  }

  const pageReleases = [
    { page: logoipsumNewsletterPage, introducedIn: logoipsumNewsletterVersion },
    { page: logoipsumContactPage, introducedIn: logoipsumContactVersion },
    { page: logoipsumPrivacyPage, introducedIn: logoipsumPrivacyVersion },
    { page: logoipsumAdvertisePage, introducedIn: logoipsumAdvertiseVersion },
  ];
  for (const { page: { id: templatePageId, path, name, data }, introducedIn } of pageReleases) {
    if (updated.pages.length >= MAX_WEBSITE_PAGES) break;
    if (version >= introducedIn) continue;
    if (updated.pages.some((page) => page.templatePageId === templatePageId || page.path === path)) continue;
    const id = makeId();
    updated = addPage(updated, { id, templatePageId, name, path, data: clonePageData(data, id) });
  }

  if (version < logoipsumArticleVersion && (!updated.articleTemplate ||
    articleLayoutSignature(updated.articleTemplate) === articleLayoutSignature(legacyLogoipsumArticle))) {
    updated = { ...updated, articleTemplate: clonePageData(logoipsumArticle, makeId()) };
  }

  return {
    ...updateDocument(updated, view, updateLogoipsumHome(home, version, makeId, aboutId)),
    activeView: workspace.activeView,
    templateVersion: logoipsumTemplateVersion,
  };
}

function logoipsumDraftAbout(workspace: Workspace): WebsitePage | undefined {
  return (
    workspace.pages.find((page) => page.templatePageId === logoipsumAboutPage.id) ??
    workspace.pages.find((page) => page.path === logoipsumAboutPage.path)
  );
}

export function needsLogoipsumAboutUpdate(workspace: Workspace, view: string) {
  if (
    workspace.templateId !== "logoipsum" ||
    (workspace.logoipsumAboutRevision ?? 0) >= logoipsumAboutRevision
  ) return false;
  const page = logoipsumDraftAbout(workspace);
  return Boolean(page && pageView(page.id) === view);
}

function bindAboutMenuLinks(document: Data, pageId: string, bindAbout: boolean, teamAnchor?: string): Data {
  const update = (blocks: ComponentData[]): ComponentData[] => {
    const result = blocks.map((block) => {
      const { items, content } = block.props;
      if (block.type === "Menu" && Array.isArray(items)) {
        const links = items.map((item: { href: string; pageId?: string }) => {
          if (item.pageId) return item;
          if (bindAbout && item.href === logoipsumAboutPage.path) return { ...item, pageId };
          if (teamAnchor && item.href === `${logoipsumAboutPage.path}#team`)
            return { ...item, pageId, href: `#${teamAnchor}` };
          return item;
        });
        return links.some((item, index) => item !== items[index])
          ? { ...block, props: { ...block.props, items: links } }
          : block;
      }
      if (!Array.isArray(content)) return block;
      const children = update(content);
      return children === content ? block : { ...block, props: { ...block.props, content: children } };
    });
    return result.some((block, index) => block !== blocks[index]) ? result : blocks;
  };
  const content = update(document.content);
  return content === document.content ? document : { ...document, content };
}

function replaceBeliefPlaceholder(block: ComponentData): ComponentData {
  const { content, style } = block.props;
  if (
    block.type === "Container" &&
    typeof style?.cssClass === "string" &&
    style.cssClass.split(/\s+/).includes("logoipsum-belief-card")
  ) {
    const asset = logoipsumBeliefImages.get(style.backgroundImage);
    if (asset) {
      const backgroundPosition =
        style.backgroundPosition && style.backgroundPosition !== "center center"
          ? style.backgroundPosition
          : asset.backgroundPosition;
      return {
        ...block,
        props: {
          ...block.props,
          style: { ...style, backgroundImage: asset.backgroundImage, backgroundPosition },
        },
      };
    }
  }
  if (!Array.isArray(content)) return block;
  const updated = content.map(replaceBeliefPlaceholder);
  return updated.some((child, index) => child !== content[index])
    ? { ...block, props: { ...block.props, content: updated } }
    : block;
}

function replaceTeamPortrait(card: ComponentData): ComponentData {
  if (!Array.isArray(card.props.content)) return card;
  const content = card.props.content.map((block: ComponentData) => {
    if (block.type !== "Image" || block.props.src !== logoipsumAssets.teamPortrait) return block;
    const member = logoipsumTeamMembers.find(([name]) => block.props.name === `${name} portrait`);
    if (!member) return block;

    const [name, , src] = member;
    const style = block.props.style?.alt === "Team portrait placeholder"
      ? { ...block.props.style, alt: name }
      : block.props.style;
    return { ...block, props: { ...block.props, src, style } };
  });
  return content.some((block: ComponentData, index: number) => block !== card.props.content[index])
    ? { ...card, props: { ...card.props, content } }
    : card;
}

function isTeamCarousel(block: ComponentData) {
  return block.type === "Carousel" && block.props.name === "Team carousel" &&
    block.props.source === "custom";
}

function updateTeamCarousel(carousel: ComponentData, revision: number): ComponentData {
  if (!isTeamCarousel(carousel)) return carousel;

  const { content, settings } = carousel.props;
  const nextSettings = revision < logoipsumInfiniteTeamRevision &&
    settings?.layout === "center" && settings.infinite === undefined
      ? { ...settings, infinite: true }
      : settings;
  const cards = Array.isArray(content) ? content.map(replaceTeamPortrait) : content;
  const changed = Array.isArray(cards) &&
    cards.some((card: ComponentData, index: number) => card !== content[index]);
  if (!changed && nextSettings === settings) return carousel;
  return {
    ...carousel,
    props: { ...carousel.props, settings: nextSettings, content: changed ? cards : content },
  };
}

function splitTeamSection(data: Data, revision: number, canUpdate: boolean, makeId?: () => string): Data {
  const teamIndex = sectionIndex(data.content, logoipsumTeam);
  const portraitsIndex = sectionIndex(data.content, logoipsumTeamPortraits);
  if (teamIndex === -1 && portraitsIndex === -1 && revision < logoipsumTeamRevision && canUpdate) {
    const withIntro = insertMissingSection(data, logoipsumTeam, [logoipsumBeliefs], makeId);
    return insertMissingSection(withIntro, logoipsumTeamPortraits, [logoipsumTeam], makeId);
  }

  const updateSection = (section: ComponentData): ComponentData => {
    const prior: ComponentData[] = section.props.content;
    if (!Array.isArray(prior)) return section;
    const content = prior.map((block) => updateTeamCarousel(block, revision));
    return content.some((block, index) => block !== prior[index])
      ? { ...section, props: { ...section.props, content } }
      : section;
  };
  const sections = data.content.map((block, index) =>
    index === teamIndex || index === portraitsIndex ? updateSection(block) : block,
  );
  const team = sections[teamIndex];
  const blocks: ComponentData[] | undefined = team?.props.content;
  const carousel = Array.isArray(blocks) ? blocks.at(-1) : undefined;
  if (portraitsIndex >= 0 || !blocks || !carousel || !isTeamCarousel(carousel)) {
    return sections.some((block, index) => block !== data.content[index])
      ? { ...data, content: sections }
      : data;
  }

  // Keep the existing intro and carousel blocks, adding only the full-width wrapper.
  const [portraits] = cloneWebsiteBlocks(
    [{ ...logoipsumTeamPortraits, props: { ...logoipsumTeamPortraits.props, content: [] } }],
    makeId,
  );
  const { style } = team.props;
  // Keep authored spacing and move the old preset's bottom padding to the portraits section.
  const before = mergeStyle(style, {
    paddingBottom: style.paddingBottom === 64 ? 12 : style.paddingBottom,
  });
  if (before.responsive?.tablet?.paddingBottom === 56) delete before.responsive.tablet.paddingBottom;
  if (before.responsive?.mobile?.paddingBottom === 40) delete before.responsive.mobile.paddingBottom;
  const intro = { ...team, props: { ...team.props, style: before, content: blocks.slice(0, -1) } };
  portraits.props.content = [carousel];

  return {
    ...data,
    content: [...sections.slice(0, teamIndex), intro, portraits, ...sections.slice(teamIndex + 1)],
  };
}

export function updateLogoipsumAboutDraft(
  workspace: Workspace,
  view: string,
  data: Data,
  makeId?: () => string,
): Workspace {
  if (!needsLogoipsumAboutUpdate(workspace, view)) return workspace;
  const page = logoipsumDraftAbout(workspace)!;
  const [header, empty, footer] = data.content;
  const blank =
    data.content.length === 3 &&
    header?.type === "SitePart" && header.props.part === "header" &&
    empty?.type === "Section" && empty.props.name === "Your content" &&
    Array.isArray(empty.props.content) && empty.props.content.length === 0 &&
    footer?.type === "SitePart" && footer.props.part === "footer";
  const revision = workspace.logoipsumAboutRevision ?? 0;
  const firstUpdate = revision === 0;
  // Older authored About pages keep their layout. A blank starter is only filled once.
  let about = firstUpdate && blank
    ? { ...data, content: [header, ...cloneWebsiteBlocks(logoipsumAboutSections, makeId), footer] }
    : data;
  const canUpdate = !firstUpdate ||
    blank ||
    logoipsumAboutSections.some((section) => sectionIndex(about.content, section) >= 0);
  if (revision < logoipsumBeliefsRevision && canUpdate) {
    about = insertMissingSection(about, logoipsumBeliefs, logoipsumAboutSections.slice(-1), makeId);
    const rootProps: Partial<WebsiteRoot> = about.root.props ?? {};
    const css = rootProps.customCss ?? "";
    if (!css.includes(logoipsumBeliefsCssLabel)) {
      const customCss = [css, logoipsumBeliefsCss].filter(Boolean).join("\n\n");
      // The cards still display as a grid if a draft has used its page CSS capacity.
      if (!pageCssError(customCss)) {
        const props: Partial<WebsiteRoot> = { ...rootProps, customCss };
        about = { ...about, root: { ...about.root, props } };
      }
    }
  }
  if (revision < logoipsumBeliefPhotosRevision) {
    const content = about.content.map(replaceBeliefPlaceholder);
    if (content.some((block, index) => block !== about.content[index])) about = { ...about, content };
  }
  about = splitTeamSection(about, revision, canUpdate, makeId);
  const anchor = about.content[sectionIndex(about.content, logoipsumTeam)]?.props.anchor;
  const sharedHeader = bindAboutMenuLinks(workspace.parts.header, page.id, firstUpdate);
  const sharedFooter = bindAboutMenuLinks(workspace.parts.footer, page.id, firstUpdate, anchor);

  return {
    ...updateDocument(workspace, view, about),
    parts: sharedHeader === workspace.parts.header && sharedFooter === workspace.parts.footer
      ? workspace.parts
      : { header: sharedHeader, footer: sharedFooter },
    logoipsumAboutRevision,
  };
}
