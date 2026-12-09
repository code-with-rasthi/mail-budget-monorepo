import type { ComponentData, Data } from "@puckeditor/core";
import type { Workspace } from "../../../../components/editor/workspace-model";
import { availablePath, clonePageData } from "../../../../components/editor/workspace-model.ts";
import { PROCESS_TEST_HTML, PROCESS_TEST_CSS } from "./process-html.ts";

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
  if (workspace.servicesRevision === 1) return workspace;
  const next = structuredClone(workspace);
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
  next.servicesRevision = 1;
  return next;
}
