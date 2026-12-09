import type { ComponentData, Data } from "@puckeditor/core";
import type { Workspace } from "../../../../components/editor/workspace-model";
import { availablePath, clonePageData } from "../../../../components/editor/workspace-model.ts";
import { PROCESS_TEST_HTML, PROCESS_TEST_CSS } from "./process-html.ts";
import { normalizeProcess } from "../../builder-model.ts";

/** Update only the removed process settings and the shipped wide card's stacked body. */
function refineServicesWorkspace(workspace: Workspace): Workspace {
  const visit = (items: ComponentData[], fixWideCard: boolean) => {
    for (const item of items) {
      if (item.type === "ProcessSteps") {
        const options = { ...item.props.options };
        delete options.showNumbers;
        item.props.options = { ...options, variant: normalizeProcess(options).variant };
      }
      if (
        fixWideCard &&
        item.type === "Container" &&
        item.props.name === "Service 4 content" &&
        Array.isArray(item.props.content) &&
        item.props.content.length === 2 &&
        item.props.content[0].type === "Heading" &&
        item.props.content[1].type === "Text" &&
        (!item.props.style?.direction || item.props.style.direction === "Vertical")
      ) {
        item.props.style = {
          ...item.props.style,
          direction: "Grid",
          columns: 2,
          columnsTablet: 2,
          columnsMobile: 1,
          gap: 24,
        };
      }
      if (Array.isArray(item.props.content)) visit(item.props.content, fixWideCard);
    }
  };
  const document = (data: Data, fixWideCard = false) => {
    visit(data.content, fixWideCard);
    Object.values(data.zones ?? {}).forEach((items) => visit(items, fixWideCard));
  };
  workspace.pages.forEach((page) =>
    document(page.data, ["services", "services-html-test"].includes(page.id)),
  );
  document(workspace.parts.header);
  document(workspace.parts.footer);
  if (workspace.articleTemplate) document(workspace.articleTemplate);
  workspace.servicesRevision = 2;
  return workspace;
}

export function createServicesHtmlDraft(source: Data): Data {
  const data = clonePageData(source, "services-html-test");
  const visit = (items: ComponentData[]) =>
    items.forEach((item) => {
      if (item.type === "ProcessSteps") {
        item.type = "CustomHtml";
        item.props = {
          id: item.props.id,
          name: "Process steps — Custom HTML test",
          style: item.props.style,
          html: PROCESS_TEST_HTML,
          css: PROCESS_TEST_CSS,
          frameHeight: 360,
          mobileHeight: 720,
        };
      }
      if (Array.isArray(item.props.content)) visit(item.props.content);
    });
  visit(data.content);
  data.root.props = { ...data.root.props, title: "Services HTML test" };
  return data;
}
/** Prototype-only test page is an owned working draft, never a catalogue template page. */
export function upgradeServicesWorkspace(workspace: Workspace, services: Data): Workspace {
  if (workspace.servicesRevision === 2) return workspace;
  const next = structuredClone(workspace);
  // A previously deleted page stays deleted when upgrading the existing Services draft.
  if (workspace.servicesRevision === 1) return refineServicesWorkspace(next);
  if (!next.pages.some((page) => page.id === "services") && next.pages.length < 200)
    next.pages.push({
      id: "services",
      name: "Services",
      path: availablePath(next.pages, "/services"),
      data: clonePageData(services, "services"),
    });
  if (!next.pages.some((page) => page.id === "services-html-test") && next.pages.length < 200)
    next.pages.push({
      id: "services-html-test",
      name: "Services HTML test",
      path: availablePath(next.pages, "/services-html-test"),
      data: createServicesHtmlDraft(services),
    });
  const links = (items: ComponentData[]) =>
    items.forEach((item) => {
      if (item.type === "Menu" && Array.isArray(item.props.items))
        item.props.items = item.props.items.map(
          (link: { label: string; href: string; pageId?: string }) =>
            /^services$/i.test(link.label) &&
            ["#footer", "#subscribe"].includes(link.href) &&
            (!link.pageId || link.pageId === "home")
              ? { ...link, pageId: "services", href: "" }
              : link,
        );
      if (Array.isArray(item.props.content)) links(item.props.content);
    });
  links(next.parts.header.content);
  links(next.parts.footer.content);
  return refineServicesWorkspace(next);
}
