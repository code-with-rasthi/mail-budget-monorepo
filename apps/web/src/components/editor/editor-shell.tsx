"use client";

import Link from "next/link";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  Puck,
  createUsePuck,
  type ComponentData,
  type Config,
} from "@puckeditor/core";
import {
  websiteConfigWithDefaults,
  WEBSITE_BLOCKS,
} from "@/puck/website/config";
import { websiteTemplates } from "@/puck/website/templates/registry";
import {
  needsLogoipsumAboutUpdate,
  needsLogoipsumHomeUpdate,
  updateLogoipsumAboutDraft,
  updateLogoipsumDraft,
} from "@/puck/website/templates/logoipsum/draft-update";
import {
  rebindTemplatePageLinks,
  templatePageTargets,
} from "@/puck/website/templates/template-model";
import { WebsiteTemplateContext } from "./website-template-context";
import type { WebsiteCopySummary } from "./website-copies";
import {
  insertSections,
  sectionLocations,
  type SectionTarget,
} from "@/puck/website/section-library";
import {
  SectionInsertionContext,
  SectionInsertionControl,
  sectionEditorOverrides,
} from "./section-inserter";
import { SectionLibrary } from "./section-library";
import {
  WebsiteEnvironmentContext,
  type SiteParts,
} from "@/puck/website/environment";
import { cloneWebsiteBlocks } from "@/puck/website/document-utils";
import { WebsitePreview } from "./website-preview";
import { newsletterConfig, NEWSLETTER_BLOCKS } from "@/puck/newsletter/config";
import { EMAIL_COLUMN_TYPES, renderNewsletter } from "@/puck/newsletter/render";
import type { NewsletterData } from "@/puck/newsletter/model";
import { EditorIcon } from "./editor-icon";
import { EditorSidebar, NavigationRail } from "./editor-sidebar";
import { EditorDragProvider } from "./editor-drag";
import { planElementDrop } from "./layer-drop";
import {
  WEBSITE_WIDTHS,
  type WebsiteDevice,
} from "@/puck/shared/responsive-style";
import {
  deviceIcon,
  deviceLabel,
  type InspectorTab,
} from "./responsive-inspector";
import { StyleInspector } from "./style-inspector";
import { PageSettingsInspector } from "./page-settings-inspector";
import {
  pageShowsSitePart,
  setPageSitePartVisibility,
} from "@/puck/website/page-site-parts";
import type { WebsiteRoot } from "@/puck/website/model";
import { EmailPreview, downloadEmailHtml } from "./email-preview";
import {
  captureEditorSession,
  editorLayers,
  editorSlotContent,
} from "./editor-document";
import type {
  EditorBlockOption,
  EditorSession,
  EditorTemplate,
} from "./editor-model";
import type {
  BlockStyle,
  EditorMode,
  EditorTab,
  MockLayer,
  MockPage,
} from "./mock-data";
import { EditorLoading } from "./editor-loading";
import { PageDialog, type PageAction, type PageValues } from "./page-dialog";
import { defaultPageLayouts } from "./workspace-defaults";
import {
  addPage,
  renamePage,
  deletePage,
  clonePageData,
  documentFor,
  updateDocument,
  pageView,
  type Workspace,
} from "./workspace-model";
import {
  useWorkspace,
  changeWorkspace,
  flushWorkspace,
  downloadDraft,
  restartWorkspace,
  selectWebsiteCopy,
  publishRemote,
  leaveEditor,
  type RemoteInfo,
} from "./workspace-store";
import { EditorMediaContext, type EditorMedia } from "./editor-media";
import { uploadImage, MAX_IMAGE_BYTES } from "@/lib/upload";
import styles from "./editor-shell.module.css";
import { useContentLibrary } from "@/content/store";
import { articlePreviewRecord, emptyContentLibrary } from "@/content/fixtures";
import { usePosts, websiteArticles } from "@/dashboard/posts-api";
import { publishedArticles } from "@/content/library";
import { articleEmailTemplate } from "@/content/email-template";
import { EmailArticleContext } from "@/content/email-context";
import { ContentEditor } from "@/content/editor";
import { localDraftsHref, localNewsletterHref, publicationPostsHref, publicationWebsiteHref } from "@/lib/editor-routes";

const useEditorPuck = createUsePuck();
const websiteBlocks: EditorBlockOption[] = WEBSITE_BLOCKS.map((block) => ({
  ...block,
  slots: block.slots ?? [],
}));
const templates: Record<EditorMode, EditorTemplate> = {
  website: {
    id: "saved-website",
    name: "Saved website",
    tone: "blue",
    description: "A home for your publication",
  },
  newsletter: {
    id: "newsletter-starter",
    name: "The Weekly Letter",
    tone: "sand",
    description: "A thoughtful newsletter, ready to make yours",
  },
};

export function EditorShell() {
  const state = useWorkspace();
  const [sessions, setSessions] = useState<Record<string, EditorSession>>({});
  const lastWebsite = useRef("page:home");
  if (!state || state.blocked === "loading") return <EditorLoading />;
  if (state.blocked)
    return (
      <main className={styles.recoveryScreen}>
        <h1>The website couldn’t be opened</h1>
        <p>{state.error ?? "Please try again."}</p>
        <button type="button" onClick={() => window.location.reload()}>
          Try again
        </button>
        <Link href="/dashboard/website">Back to the dashboard</Link>
        <a href={localDraftsHref}>Local drafts</a>
      </main>
    );
  if (!state.workspace)
    return (
      <main className={styles.recoveryScreen}>
        <h1>Your saved draft needs recovery</h1>
        <p>
          The local draft could not be read. Download the saved data before
          starting a new draft. The original will also be kept as a recovery
          copy in this browser.
        </p>
        <button type="button" onClick={() => downloadDraft(state.recoveryRaw)}>
          Download saved data
        </button>
        <button type="button" onClick={restartWorkspace}>
          Start a new local draft
        </button>
      </main>
    );
  const workspace = state.workspace;
  const view = workspace.activeView;
  if (view === "newsletter")
    return (
      <ContentEditor
        onWebsite={() => {
          const target = lastWebsite.current;
          changeWorkspace(
            (current) => ({
              ...current,
              activeView:
                target.startsWith("part:") ||
                target === "article-template" ||
                current.pages.some((page) => pageView(page.id) === target)
                  ? target
                  : pageView(
                      current.pages.find((page) => page.path === "/")!.id,
                    ),
            }),
            true,
          );
        }}
      />
    );
  const remote = state.remote;
  const documentKey = `${workspace.instanceId ?? "legacy"}:${workspace.templateRevision ?? 0}:${view}`;
  const mode = view === "newsletter" ? "newsletter" : "website";
  const transition = (next: string, session: EditorSession) => {
    setSessions((previous) => ({ ...previous, [documentKey]: session }));
    if (mode === "website") lastWebsite.current = view;
    changeWorkspace(
      (current) => ({
        ...updateDocument(current, view, session.data),
        activeView: next,
      }),
      true,
    );
  };
  const editor = (
    <DocumentEditor
      key={documentKey}
      remote={remote}
      session={
        sessions[documentKey] ?? {
          data: documentFor(workspace, view),
          ui: { itemSelector: null, itemExpanded: {} },
        }
      }
      mode={mode}
      websiteTarget={view}
      workspace={workspace}
      savedCopies={state.copies}
      onWebsiteChoice={(selection, session) => {
        changeWorkspace(
          (current) => updateDocument(current, view, session.data),
          true,
        );
        selectWebsiteCopy(selection);
        setSessions({});
        lastWebsite.current = "page:home";
      }}
      saveLabel={state.status}
      saveError={state.error}
      recoveryRaw={state.recoveryRaw}
      onTarget={transition}
      onMode={(next, session) => {
        if (next === mode) return;
        if (next === "newsletter" && remote) {
          changeWorkspace((current) => updateDocument(current, view, session.data), true);
          void leaveEditor(publicationPostsHref(remote.publicationId));
          return;
        }
        const target = lastWebsite.current;
        const validTarget =
          target.startsWith("part:") ||
          target === "article-template" ||
          workspace.pages.some((page) => pageView(page.id) === target);
        transition(
          next === "newsletter"
            ? "newsletter"
            : validTarget
              ? target
              : pageView(workspace.pages.find((page) => page.path === "/")!.id),
          session,
        );
      }}
      onPageCommit={(action, id, values, session) => {
        setSessions((previous) => ({ ...previous, [documentKey]: session }));
        changeWorkspace((current) => {
          const saved = updateDocument(current, view, session.data);
          if (action === "rename")
            return renamePage(saved, id!, values.name, values.path);
          if (action === "delete") {
            const next = deletePage(saved, id!);
            return next;
          }
          const newId = crypto.randomUUID();
          const source =
            action === "duplicate"
              ? saved.pages.find((page) => page.id === id)?.data
              : defaultPageLayouts(saved.templateId, saved.pages).find(
                  (layout) => layout.id === values.layout,
                )?.data;
          if (!source) throw new Error("Choose a starting layout.");
          const data = clonePageData(source, newId);
          data.root.props = { ...data.root.props, title: values.name.trim() };
          return addPage(saved, {
            id: newId,
            name: values.name,
            path: values.path,
            data,
          });
        }, true);
      }}
    />
  );
  return remote ? <RemoteMedia remote={remote}>{editor}</RemoteMedia> : editor;
}

/** In API mode, images uploaded in the editor are stored in Cloudinary with the publication. */
function RemoteMedia({ remote, children }: { remote: RemoteInfo; children: React.ReactNode }) {
  const media = useMemo<EditorMedia>(
    () => ({
      maxBytes: MAX_IMAGE_BYTES,
      upload: async (file) => {
        const asset = await uploadImage(remote.publicationId, file);
        if (!asset.url) throw new Error("Image uploads aren't available right now.");
        return asset.url;
      },
    }),
    [remote.publicationId],
  );
  return <EditorMediaContext.Provider value={media}>{children}</EditorMediaContext.Provider>;
}

function DocumentEditor({
  session,
  ...props
}: React.ComponentProps<typeof EditorInterface> & { session: EditorSession }) {
  // Keep the Puck seed stable while autosaving. Switching pages restores that page's UI/history.
  const [seed] = useState(session);
  const design = websiteTemplates.get(props.workspace.templateId);
  const pageReferences = JSON.stringify(
    templatePageTargets(design, props.workspace.pages),
  );
  const config: Config = useMemo(
    () =>
      props.mode === "website"
        ? websiteConfigWithDefaults(
            rebindTemplatePageLinks(
              design?.blockDefaults ?? {},
              JSON.parse(pageReferences),
            ),
          )
        : newsletterConfig,
    [props.mode, design, pageReferences],
  );
  return (
    <WebsiteTemplateContext.Provider value={design}>
      <Puck
        config={config}
        data={seed.data}
        initialHistory={seed.history}
        ui={seed.ui}
        onChange={(data) =>
          changeWorkspace((current) =>
            updateDocument(current, props.websiteTarget, data),
          )
        }
        iframe={{ enabled: false }}
        dnd={{ enableDragHandle: false, behavior: "static" }}
        overrides={sectionEditorOverrides}
        height="100dvh"
      >
        <EditorDragProvider>
          <EditorInterface {...props} />
        </EditorDragProvider>
      </Puck>
    </WebsiteTemplateContext.Provider>
  );
}

function EditorInterface({
  mode,
  onMode,
  websiteTarget,
  onTarget,
  workspace,
  saveLabel,
  saveError,
  recoveryRaw,
  onPageCommit,
  savedCopies,
  onWebsiteChoice,
  remote,
}: {
  remote?: RemoteInfo;
  mode: EditorMode;
  savedCopies: WebsiteCopySummary[];
  onWebsiteChoice: (
    selection: { templateId: string; name: string } | { copyId: string },
    session: EditorSession,
  ) => void;
  websiteTarget: string;
  workspace: Workspace;
  saveLabel: string;
  saveError?: string;
  recoveryRaw?: string;
  onPageCommit: (
    action: PageAction,
    id: string | undefined,
    values: PageValues,
    session: EditorSession,
  ) => void;
  onTarget: (target: string, session: EditorSession) => void;
  onMode: (mode: EditorMode, session: EditorSession) => void;
}) {
  const api = useEditorPuck((state) => state);
  const {
    appState,
    selectedItem,
    dispatch,
    getSelectorForId,
    getItemById,
    history,
  } = api;
  const [tab, setTab] = useState<EditorTab>("pages");
  const [panelOpen, setPanelOpen] = useState(true);
  const [device, setDevice] = useState<WebsiteDevice | "phone">("desktop");
  const [zoom, setZoom] = useState(mode === "newsletter" ? "100%" : "Fit");
  const [fitZoom, setFitZoom] = useState(1);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("content");
  const [columnTarget, setColumnTarget] = useState<"left" | "right">("left");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [sectionLibrary, setSectionLibrary] = useState<{
    target: SectionTarget;
    initial?: string;
  } | null>(null);
  const [hoveredSection, setHoveredSection] = useState<string | null>(null);
  const [lockedSection, setLockedSection] = useState<string | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const canvasViewport = useRef<HTMLDivElement>(null);
  const sections = useMemo(
    () => sectionLocations(appState.data),
    [appState.data],
  );
  const pendingSelection = useRef<{
    selector: { zone: string; index: number } | null;
  } | null>(null);
  const email = mode === "newsletter";
  const websiteDevice = device === "phone" ? "mobile" : device;
  const canvasZoom =
    zoom === "Fit" ? (email ? 1 : fitZoom) : Number.parseInt(zoom) / 100;
  useEffect(() => {
    if (email) return;
    const viewport = canvasViewport.current;
    if (!viewport) return;
    let frame = 0;
    const measure = (width: number) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Leave a pixel of clearance and round down, so browser zoom/subpixel
        // rounding cannot create a horizontal scrollbar at the fitted edge.
        const next = Math.min(
          1,
          Math.max(
            0.1,
            Math.floor(((width - 1) / WEBSITE_WIDTHS[websiteDevice]) * 1000) /
              1000,
          ),
        );
        setFitZoom((current) => (current === next ? current : next));
      });
    };
    const padding = getComputedStyle(viewport);
    measure(
      viewport.clientWidth -
        parseFloat(padding.paddingLeft) -
        parseFloat(padding.paddingRight),
    );
    const observer = new ResizeObserver(([entry]) => {
      if (entry) measure(entry.contentRect.width);
    });
    observer.observe(viewport);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [email, websiteDevice]);
  const contentState = useContentLibrary();
  const contentLibrary = contentState?.library ?? emptyContentLibrary;
  const { load: publicationPosts } = usePosts(remote?.publicationId);
  const remoteArticles = remote
    ? { publicationId: remote.publicationId, articles: publicationPosts.state === "ready"
        ? websiteArticles(publicationPosts.rows, remote.publicationId) : [] }
    : undefined;
  const [sampleArticleId, setSampleArticleId] = useState(contentLibrary.records[0]?.id);
  const sampleArticle = remote ? articlePreviewRecord.draft : (
    contentLibrary.records.find((record) => record.id === sampleArticleId) ??
    contentLibrary.records[0] ?? articlePreviewRecord
  ).draft;
  const siteParts: SiteParts = workspace.parts;
  const activePage = workspace.pages.find(
    (item) => pageView(item.id) === websiteTarget,
  );
  // Catalog templates are copied on the server. The browser-only upgrades must
  // not run against owned API pages or compare independent catalog revisions.
  const needsTemplateUpdate = !remote && (
    needsLogoipsumHomeUpdate(workspace, websiteTarget) ||
    needsLogoipsumAboutUpdate(workspace, websiteTarget)
  );
  const templateUpdateApplied = useRef(false);
  const websiteInstance = workspace.instanceId;
  useEffect(() => {
    if (!needsTemplateUpdate || templateUpdateApplied.current) return;

    let next = appState.data;
    changeWorkspace((current) => {
      if (current.instanceId !== websiteInstance || current.activeView !== websiteTarget)
        return current;
      const updated = needsLogoipsumAboutUpdate(current, websiteTarget)
        ? updateLogoipsumAboutDraft(current, websiteTarget, appState.data)
        : updateLogoipsumDraft(current, websiteTarget, appState.data);
      if (updated !== current) {
        templateUpdateApplied.current = true;
        next = documentFor(updated, websiteTarget);
      }
      return updated;
    });

    // Workspace revisions stay outside the document history so undo never reapplies an update.
    if (next !== appState.data)
      dispatch({ type: "setData", data: next, recordHistory: true });
  }, [appState.data, dispatch, needsTemplateUpdate, websiteInstance, websiteTarget]);

  const documentNames: Record<string, string> = Object.fromEntries([
    ...workspace.pages.map((item) => [pageView(item.id), item.name]),
    ["part:header", "Global header"],
    ["part:footer", "Global footer"],
    ["article-template", "Article template"],
  ]);
  const [pageDialog, setPageDialog] = useState<{
    action: PageAction;
    id?: string;
  } | null>(null);
  const blocks = email ? NEWSLETTER_BLOCKS : websiteBlocks;
  const design = websiteTemplates.get(workspace.templateId);
  const template = email
    ? templates.newsletter
    : (design ?? { ...templates.website, id: workspace.templateId });
  const presets = design?.presets ?? [],
    sectionCatalog = design?.sections ?? [];
  const page: MockPage = {
    id: email ? "newsletter-template" : (activePage?.id ?? websiteTarget),
    name: email ? "Newsletter template" : documentNames[websiteTarget],
    path: email
      ? "Email"
      : websiteTarget === "article-template"
        ? "/articles/:slug"
        : (activePage?.path ?? "Shared across all pages"),
    layers: editorLayers(appState.data.content, blocks),
  };
  const selectedOption = selectedItem
    ? blocks.find((block) => block.type === selectedItem.type)
    : undefined;
  const selected: MockLayer | null = selectedItem
    ? {
        id: selectedItem.props.id,
        name: selectedItem.props.name,
        kind: selectedOption?.kind ?? "section",
      }
    : null;
  const selectedStyle = selectedItem?.props.style as BlockStyle | undefined;
  const selector = selectedItem
    ? getSelectorForId(selectedItem.props.id)
    : undefined;
  const siblings = selector
    ? editorSlotContent(appState.data, selector.zone, getItemById)
    : [];
  // Select only after Puck has committed and indexed the structural edit.

  useEffect(() => {
    const pending = pendingSelection.current;
    if (!pending) return;
    pendingSelection.current = null;
    dispatch({
      type: "setUi",
      ui: { itemSelector: pending.selector },
      recordHistory: true,
    });
    const target = pending.selector
      ? editorSlotContent(appState.data, pending.selector.zone, getItemById)[
          pending.selector.index
        ]
      : undefined;
    if (target)
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>(
            `[data-budgetly-block-id="${CSS.escape(target.props.id)}"]`,
          )
          ?.scrollIntoView({ block: "nearest", inline: "nearest" }),
      );
  }, [appState.data, dispatch, getItemById]);

  function selectTab(next: EditorTab) {
    setTab(next);
    setPanelOpen(true);
  }
  function showPageSettings() {
    selectTab("pages");
    dispatch({
      type: "setUi",
      ui: { itemSelector: null },
      recordHistory: false,
    });
  }
  function selectLayer(layer: MockLayer) {
    const target = getSelectorForId(layer.id);
    if (target)
      dispatch({
        type: "setUi",
        ui: { itemSelector: target },
        recordHistory: false,
      });
    document
      .querySelector<HTMLElement>(
        `[data-budgetly-block-id="${CSS.escape(layer.id)}"]`,
      )
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function replaceProps(patch: Record<string, unknown>) {
    if (!selectedItem || !selector) return;
    dispatch({
      type: "replace",
      destinationZone: selector.zone,
      destinationIndex: selector.index,
      data: {
        ...selectedItem,
        props: { ...selectedItem.props, ...patch },
      } as ComponentData,
    });
  }
  function insertBlock(type: string) {
    if (!blocks.some((block) => block.type === type)) return;
    let destination = selector
      ? { zone: selector.zone, index: selector.index + 1 }
      : { zone: "root:default-zone", index: appState.data.content.length };
    const slots =
      selectedItem?.type === "Carousel" &&
      selectedItem.props.source !== "custom"
        ? []
        : (selectedOption?.slots ?? []);
    if (
      selectedItem &&
      slots.length &&
      (!email || EMAIL_COLUMN_TYPES.includes(type))
    ) {
      const slot = email ? columnTarget : slots[0];
      destination = {
        zone: `${selectedItem.props.id}:${slot}`,
        index: (selectedItem.props[slot] as unknown[]).length,
      };
    } else if (
      email &&
      selector &&
      /:(left|right)$/.test(selector.zone) &&
      !EMAIL_COLUMN_TYPES.includes(type)
    ) {
      const parent = getSelectorForId(
        selector.zone.slice(0, selector.zone.lastIndexOf(":")),
      );
      if (parent) destination = { zone: parent.zone, index: parent.index + 1 };
    }
    const action = planElementDrop(appState.data, api.config, type, destination.zone, destination.index);
    if (!action) return;
    pendingSelection.current = { selector: destination };
    dispatch(action);
  }
  function insertPreset(presetId: string) {
    const preset = presets.find((item) => item.id === presetId);
    if (!preset) return;
    const copies = cloneWebsiteBlocks(preset.blocks);
    const footerIndex = appState.data.content.findIndex(
      (item) => item.type === "SitePart" && item.props.part === "footer",
    );
    const start = footerIndex < 0 ? appState.data.content.length : footerIndex;
    pendingSelection.current = {
      selector: { zone: "root:default-zone", index: start },
    };
    // A preset is one document edit. Reindex its nested slots in the same public action.
    dispatch({
      type: "setData",
      data: (previous) => ({
        ...previous,
        content: [
          ...previous.content.slice(0, start),
          ...copies,
          ...previous.content.slice(start),
        ],
      }),
    });
    setTab("pages");
  }
  function openSectionLibrary(target: SectionTarget, initial?: string) {
    setSectionLibrary({ target, initial });
    setLockedSection(null);
  }
  function applySection(id: string) {
    if (!sectionLibrary || email || !activePage)
      throw new Error("Open a website page to add a section.");
    const preset = sectionCatalog.some((item) => item.id === id)
      ? presets.find((item) => item.id === id)
      : undefined;
    const blocks: ComponentData[] =
      id === "empty"
        ? [
            {
              type: "Section",
              props: {
                ...structuredClone(api.config.components.Section.defaultProps),
                id: "empty-section",
                name: "Empty section",
                content: [],
                style: {
                  ...api.config.components.Section.defaultProps?.style,
                  minHeight: 180,
                  padding: 32,
                },
              },
            },
          ]
        : (preset?.blocks ?? []);
    const result = insertSections(appState.data, blocks, sectionLibrary.target);
    pendingSelection.current = { selector: result.selector };
    dispatch({ type: "setData", data: result.data });
    setSectionLibrary(null);
    setHoveredSection(null);
    setLockedSection(null);
    setTab("pages");
    setPanelOpen(true);
  }
  function moveBlock(offset: number) {
    if (!selector) return;
    const destinationIndex = selector.index + offset;
    if (destinationIndex < 0 || destinationIndex >= siblings.length) return;
    pendingSelection.current = {
      selector: { zone: selector.zone, index: destinationIndex },
    };
    dispatch({
      type: "reorder",
      sourceIndex: selector.index,
      destinationIndex,
      destinationZone: selector.zone,
    });
  }
  function duplicateBlock() {
    if (!selector) return;
    pendingSelection.current = {
      selector: { zone: selector.zone, index: selector.index + 1 },
    };
    dispatch({
      type: "duplicate",
      sourceZone: selector.zone,
      sourceIndex: selector.index,
    });
  }
  function deleteBlock() {
    if (!selector) return;
    pendingSelection.current = { selector: null };
    dispatch({ type: "remove", zone: selector.zone, index: selector.index });
  }
  const [publishing, setPublishing] = useState(false);
  async function publish() {
    if (!remote) return;
    setPublishing(true);
    try {
      await publishRemote();
    } catch {
      /* The save notice shows why it didn't publish. */
    } finally {
      setPublishing(false);
    }
  }
  function exportEmail() {
    const result = renderNewsletter(appState.data as NewsletterData, {
      article: sampleArticle,
      baseUrl: window.location.origin,
    });
    if (result.issues.length) setPreviewOpen(true);
    else downloadEmailHtml(result.html);
  }

  return (
    <EmailArticleContext.Provider value={sampleArticle}>
      <WebsiteEnvironmentContext.Provider
        value={{
          articles: remoteArticles?.articles ?? publishedArticles(contentLibrary),
          article: sampleArticle,
          authorProfiles: remote ? undefined : contentLibrary.authors,
          publicationId: remoteArticles?.publicationId ?? "flywill",
          editing: !email,
          pagePath: activePage?.path ?? "/",
          parts: siteParts,
          pages: workspace.pages,
          onEditPart: (part) =>
            onTarget(`part:${part}`, captureEditorSession(api)),
        }}
      >
        <SectionInsertionContext.Provider
          value={
            !email && activePage
              ? {
                  items: sections,
                  canvas,
                  viewport: canvasViewport,
                  open: openSectionLibrary,
                  selected:
                    selectedItem &&
                    sections.some((item) => item.id === selectedItem.props.id)
                      ? selectedItem.props.id
                      : null,
                  hovered: hoveredSection,
                  setHovered: setHoveredSection,
                  locked: lockedSection,
                  setLocked: setLockedSection,
                  dragging: !!appState.ui.isDragging,
                }
              : null
          }
        >
          <div
            className={`${styles.shell} ${!panelOpen ? styles.panelCollapsed : ""}`}
          >
            <Link
              href={remote ? publicationWebsiteHref(remote.publicationId) : "/"}
              className={styles.homeButton}
              aria-label={remote ? "Back to the dashboard" : "Back to Budgetly"}
              title={remote ? "Back to the dashboard" : "Back to Budgetly"}
              onClick={(event) => {
                if (!remote) return flushWorkspace();
                event.preventDefault();
                void leaveEditor(publicationWebsiteHref(remote.publicationId));
              }}
            >
              <EditorIcon name="home" size={18} />
            </Link>
            <header className={styles.header}>
              <div className={styles.templatePicker}>
                <select
                  aria-label={
                    email ? "Newsletter template" : "Website template"
                  }
                  value={email ? template.id : websiteTarget}
                  onChange={(event) =>
                    !email &&
                    onTarget(event.target.value, captureEditorSession(api))
                  }
                >
                  {email ? (
                    <option value={template.id}>{template.name}</option>
                  ) : (
                    Object.entries(documentNames).map(([id, label]) => (
                      <option value={id} key={id}>
                        {label}
                      </option>
                    ))
                  )}
                </select>
                <EditorIcon name="chevron" size={13} />
              </div>
              <button
                type="button"
                className={`${styles.panelToggle} ${!panelOpen ? styles.panelToggleClosed : ""}`}
                aria-label={
                  panelOpen ? "Collapse side panel" : "Expand side panel"
                }
                aria-expanded={panelOpen}
                aria-controls="editor-side-panel"
                onClick={() => setPanelOpen(!panelOpen)}
                title={panelOpen ? "Collapse side panel" : "Expand side panel"}
              >
                <EditorIcon name="panel" size={18} />
              </button>
              <div className={styles.headerBreadcrumb}>
                <span>{email ? "Newsletter" : "Website"}</span>
                <span>/</span>
                <span>{page.name}</span>
              </div>
            </header>
            <div className={styles.publishToolbar}>
              <button
                type="button"
                className={styles.previewButton}
                aria-label={email ? "Preview email" : "Preview website"}
                title={
                  email
                    ? "Preview the exported email HTML"
                    : "Preview website with animations and interactions"
                }
                onClick={() => setPreviewOpen(true)}
              >
                <EditorIcon name="play" size={18} />
              </button>
              <button
                type="button"
                className={styles.publishButton}
                disabled={(!email && !remote) || publishing}
                title={
                  email
                    ? "Download this newsletter as HTML"
                    : remote
                      ? "Save and publish your website"
                      : "Publishing is available when you open the editor from your dashboard"
                }
                onClick={email ? exportEmail : publish}
              >
                {email ? "Export HTML" : publishing ? "Publishing…" : "Publish"}
              </button>
            </div>
            <NavigationRail
              mode={mode}
              tab={tab}
              panelOpen={panelOpen}
              onTab={selectTab}
              onMode={(next) => {
                if (next !== mode) onMode(next, captureEditorSession(api));
              }}
            />
            {panelOpen && (
              <EditorSidebar
                tab={tab}
                mode={mode}
                page={page}
                selectedId={selected?.id ?? ""}
                template={template}
                onCreateWebsite={
                  !email && !remote
                    ? (templateId, name) =>
                        onWebsiteChoice(
                          { templateId, name },
                          captureEditorSession(api),
                        )
                    : undefined
                }
                onOpenWebsite={
                  !email && !remote
                    ? (copyId) =>
                        onWebsiteChoice({ copyId }, captureEditorSession(api))
                    : undefined
                }
                savedCopies={savedCopies}
                currentWebsiteId={workspace.instanceId}
                currentWebsiteName={workspace.websiteName}
                blocks={blocks}
                websiteTools={
                  !email ? (
                    <div className={styles.websiteTools}>
                      <button
                        type="button"
                        onClick={() =>
                          onTarget("part:header", captureEditorSession(api))
                        }
                      >
                        Edit global header
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onTarget("part:footer", captureEditorSession(api))
                        }
                      >
                        Edit global footer
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onTarget(
                            "article-template",
                            captureEditorSession(api),
                          )
                        }
                      >
                        Edit article template
                      </button>
                      <Link
                        href={remote ? publicationPostsHref(remote.publicationId) : localNewsletterHref}
                        onClick={(event) => {
                          if (!remote) return flushWorkspace();
                          event.preventDefault();
                          void leaveEditor(publicationPostsHref(remote.publicationId));
                        }}
                      >
                        Write articles ↗
                      </Link>
                    </div>
                  ) : (
                    <div className={styles.websiteTools}>
                      <button
                        type="button"
                        disabled={appState.data.content.some(
                          (item) => item.type === "EmailArticleBody",
                        )}
                        title="Keep the header/footer and replace example story blocks with the shared newsletter body"
                        onClick={() =>
                          dispatch({
                            type: "set",
                            state: {
                              data: articleEmailTemplate(
                                appState.data as NewsletterData,
                              ),
                              ui: { ...appState.ui, itemSelector: null },
                            },
                            recordHistory: true,
                          })
                        }
                      >
                        Use shared body
                      </button>
                      <Link
                        href={remote ? publicationPostsHref(remote.publicationId) : localNewsletterHref}
                        onClick={(event) => {
                          if (!remote) return flushWorkspace();
                          event.preventDefault();
                          void leaveEditor(publicationPostsHref(remote.publicationId));
                        }}
                      >
                        Write articles ↗
                      </Link>
                    </div>
                  )
                }

                onPreset={!email ? insertPreset : undefined}
                onSectionLibrary={
                  !email && activePage
                    ? (initial) =>
                        openSectionLibrary(
                          selectedItem &&
                            sections.some(
                              (item) => item.id === selectedItem.props.id,
                            )
                            ? { afterId: selectedItem.props.id }
                            : { end: true },
                          initial,
                        )
                    : undefined
                }
                onAsset={
                  !email && selectedItem && "src" in selectedItem.props
                    ? (src) => replaceProps({ src })
                    : undefined
                }
                onLayer={selectLayer}
                pages={!email ? workspace.pages : undefined}
                onAddPage={
                  !email ? () => setPageDialog({ action: "create" }) : undefined
                }
                onPageAction={
                  !email
                    ? (action, id) => setPageDialog({ action, id })
                    : undefined
                }
                onPage={
                  !email
                    ? (id) => {
                        if (id === activePage?.id) showPageSettings();
                        else onTarget(pageView(id!), captureEditorSession(api));
                      }
                    : undefined
                }
                onInsert={insertBlock}
                expandedItems={appState.ui.itemExpanded ?? {}}
                onExpand={(id, open) =>
                  dispatch({
                    type: "setUi",
                    ui: {
                      itemExpanded: { ...appState.ui.itemExpanded, [id]: open },
                    },
                    recordHistory: false,
                  })
                }
                details={
                  email
                    ? {
                        subject: String(
                          appState.data.root.props?.subject ?? "",
                        ),
                        preheader: String(
                          appState.data.root.props?.preheader ?? "",
                        ),
                      }
                    : undefined
                }
                onDetailsChange={
                  email
                    ? (patch) =>
                        dispatch({
                          type: "replaceRoot",
                          root: {
                            props: { ...appState.data.root.props, ...patch },
                          },
                        })
                    : undefined
                }
              />
            )}
            <main className={styles.workspace} aria-label="Editor workspace">
              {(saveError || recoveryRaw) && (
                <div className={styles.saveNotice} role="status">
                  <span>
                    {saveError ??
                      "A backup was restored. Download the unreadable saved data or save the restored draft."}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (recoveryRaw)
                        changeWorkspace((current) => ({ ...current }), true);
                      else flushWorkspace();
                    }}
                  >
                    Retry save
                  </button>
                  {remote && (
                    <button type="button" onClick={() => window.location.reload()}>
                      Reload editor
                    </button>
                  )}
                  <button type="button" onClick={() => downloadDraft()}>
                    Download draft
                  </button>
                  {recoveryRaw && (
                    <button
                      type="button"
                      onClick={() => downloadDraft(recoveryRaw)}
                    >
                      Download original
                    </button>
                  )}
                </div>
              )}
              <div className={styles.workspaceTop}>
                <div className={styles.pageBreadcrumb}>
                  <EditorIcon name={email ? "mail" : "globe"} size={13} />
                  <span>{page.name}</span>
                  <span className={styles.breadcrumbDivider}>/</span>
                  <span>{page.path}</span>
                </div>
                <div className={styles.canvasTools}>
                  <div className={styles.historyControls}>
                    <button
                      type="button"
                      aria-label="Undo"
                      title="Undo"
                      disabled={!history.hasPast}
                      onClick={history.back}
                    >
                      ↶
                    </button>
                    <button
                      type="button"
                      aria-label="Redo"
                      title="Redo"
                      disabled={!history.hasFuture}
                      onClick={history.forward}
                    >
                      ↷
                    </button>
                  </div>
                  <div
                    className={styles.deviceSwitch}
                    role="group"
                    aria-label="Canvas device"
                  >
                    {(email
                      ? (["desktop", "mobile"] as const)
                      : (["desktop", "tablet", "mobile"] as const)
                    ).map((item) => (
                      <button
                        type="button"
                        key={item}
                        aria-label={`${email && item === "mobile" ? "Phone" : deviceLabel(item)} canvas`}
                        aria-pressed={websiteDevice === item}
                        title={`${deviceLabel(item)} - ${WEBSITE_WIDTHS[item]}px`}
                        onClick={() =>
                          setDevice(email && item === "mobile" ? "phone" : item)
                        }
                      >
                        <EditorIcon name={deviceIcon(item)} size={15} />
                      </button>
                    ))}
                  </div>
                  {!email && (
                    <span className={styles.canvasWidth}>
                      {WEBSITE_WIDTHS[websiteDevice]} px
                    </span>
                  )}
                </div>
              </div>
              <div
                ref={canvasViewport}
                className={styles.liveCanvasArea}
                data-budgetly-canvas-scroll
                data-website-viewport={!email || undefined}
              >
                <div
                  ref={canvas}
                  data-budgetly-canvas
                  data-website-device={!email ? websiteDevice : undefined}
                  className={`${styles.liveCanvas} ${!email && (websiteTarget === "part:header" || websiteTarget === "part:footer") ? styles.partArtboard : ""} ${email ? styles.newsletterArtboard : ""} ${device === "phone" ? styles.phoneArtboard : ""}`}
                  style={
                    {
                      zoom: canvasZoom,
                      "--budgetly-overlay-zoom": 1 / canvasZoom,
                    } as CSSProperties
                  }
                >
                  <Puck.Preview />
                  {!email &&
                    activePage &&
                    appState.data.content.every(
                      (item) => item.type === "SitePart",
                    ) && (
                      <div className={styles.emptyPageSections}>
                        <strong>Start building this page</strong>
                        <p>
                          Add an empty section or choose a{" "}
                          {design?.name ?? "website"} design.
                        </p>
                        <button
                          type="button"
                          onClick={() => openSectionLibrary({ end: true })}
                        >
                          ＋ Add first section
                        </button>
                      </div>
                    )}
                </div>
              </div>
              <footer className={styles.workspaceFooter}>
                <span className={styles.workspaceStatus}>
                  <span className={styles.previewDot} />
                  {saveLabel}
                </span>
                <span className={styles.workspaceFooterPage}>
                  {email ? "Email template" : `${workspace.pages.length} pages`}
                </span>
                <div className={styles.zoomControl}>
                  <select
                    aria-label="Canvas zoom"
                    value={zoom}
                    onChange={(event) => setZoom(event.target.value)}
                  >
                    {!email && <option>Fit</option>}
                    {!email && <option>50%</option>}
                    <option>75%</option>
                    <option>100%</option>
                    <option>125%</option>
                  </select>
                  <EditorIcon name="chevron" size={11} />
                </div>
              </footer>
            </main>
            {selected && selectedStyle ? (
              <StyleInspector
                key={selected.id}
                live
                saveLabel={saveLabel}
                email={email}
                responsiveDevice={
                  !email ? { device: websiteDevice, setDevice } : undefined
                }
                activeTab={inspectorTab}
                onTabChange={setInspectorTab}
                block={selected}
                blockType={selectedItem!.type}
                value={selectedStyle}
                onChange={(patch) =>
                  replaceProps({ style: { ...selectedStyle, ...patch } })
                }
                content={{
                  name: selected.name,
                  anchor:
                    typeof selectedItem?.props.anchor === "string"
                      ? selectedItem.props.anchor
                      : "",
                  ...("text" in selectedItem!.props
                    ? { text: String(selectedItem!.props.text) }
                    : {}),
                  ...("src" in selectedItem!.props
                    ? { src: String(selectedItem!.props.src) }
                    : {}),
                  ...("level" in selectedItem!.props
                    ? { level: String(selectedItem!.props.level) }
                    : {}),
                  ...("unsubscribeLabel" in selectedItem!.props
                    ? {
                        unsubscribeLabel: String(
                          selectedItem!.props.unsubscribeLabel,
                        ),
                        unsubscribeUrl: String(
                          selectedItem!.props.unsubscribeUrl,
                        ),
                      }
                    : {}),
                }}
                onContentChange={replaceProps}
                columnTarget={
                  email && selectedItem?.type === "EmailColumns"
                    ? { value: columnTarget, onChange: setColumnTarget }
                    : undefined
                }
                extra={
                  !email ? (
                    <>
                      {selectedItem?.type === "SitePart" && (
                        <div
                          className={styles.websiteTools}
                          style={{ gridTemplateColumns: "1fr" }}
                        >
                          <p className={styles.fieldHint}>
                            These settings control placement on this page. Edit
                            the global {selectedItem.props.part} for its
                            appearance and sticky behaviour.
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              onTarget(
                                `part:${selectedItem.props.part}`,
                                captureEditorSession(api),
                              )
                            }
                          >
                            Edit global {selectedItem.props.part}
                          </button>
                        </div>
                      )}
                      <div className={styles.widgetFields}>
                        <Puck.Fields />
                      </div>
                    </>
                  ) : undefined
                }
                actions={
                  <div
                    className={styles.blockActions}
                    aria-label="Selected block actions"
                  >
                    <button
                      type="button"
                      onClick={() => moveBlock(-1)}
                      disabled={!selector || selector.index === 0}
                      title="Move up"
                      aria-label="Move block up"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => moveBlock(1)}
                      disabled={
                        !selector || selector.index === siblings.length - 1
                      }
                      title="Move down"
                      aria-label="Move block down"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={duplicateBlock}
                      aria-label="Duplicate block"
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      onClick={deleteBlock}
                      className={styles.deleteBlock}
                      aria-label="Delete block"
                    >
                      Delete
                    </button>
                  </div>
                }
              />
            ) : !email ? (
              <PageSettingsInspector
                pageName={page.name}
                saveLabel={saveLabel}
                pagePath={activePage?.path}
                sitePartVisibility={
                  activePage
                    ? {
                        header: pageShowsSitePart(appState.data, "header"),
                        footer: pageShowsSitePart(appState.data, "footer"),
                      }
                    : undefined
                }
                onSitePartChange={(part, show) => {
                  if (!activePage) return;
                  dispatch({
                    type: "setData",
                    data: (previous) => setPageSitePartVisibility(previous, part, show),
                    recordHistory: true,
                  });
                }}
                onEditDetails={
                  activePage
                    ? () =>
                        setPageDialog({ action: "rename", id: activePage.id })
                    : undefined
                }
                value={appState.data.root.props as Partial<WebsiteRoot>}
                onApplyCss={
                  activePage
                    ? (customCss) =>
                        dispatch({
                          type: "setData",
                          data: (previous) => ({
                            ...previous,
                            root: {
                              ...previous.root,
                              props: { ...previous.root.props, customCss },
                            },
                          }),
                          recordHistory: true,
                        })
                    : undefined
                }
                onChange={(patch) =>
                  dispatch({
                    type: "replaceRoot",
                    root: {
                      ...appState.data.root,
                      props: { ...appState.data.root.props, ...patch },
                    },
                  })
                }
              />
            ) : (
              <aside
                className={styles.inspector}
                aria-label="Styling inspector"
              >
                <div className={styles.inspectorEmpty}>
                  <EditorIcon name="elements" size={25} />
                  <h2>Make it yours</h2>
                  <p>
                    Select a block on the canvas or in Layers to edit its
                    content and style.
                  </p>
                  <button type="button" onClick={() => selectTab("elements")}>
                    Add a block <EditorIcon name="plus" size={13} />
                  </button>
                </div>
              </aside>
            )}
          </div>
          {pageDialog && (
            <PageDialog
              action={pageDialog.action}
              page={workspace.pages.find((item) => item.id === pageDialog.id)}
              pages={workspace.pages}
              layouts={defaultPageLayouts(
                workspace.templateId,
                workspace.pages,
              )}
              onClose={() => setPageDialog(null)}
              onCommit={(values) =>
                onPageCommit(
                  pageDialog.action,
                  pageDialog.id,
                  values,
                  captureEditorSession(api),
                )
              }
            />
          )}
          {previewOpen && !email && (
            <WebsitePreview
              data={appState.data}
              parts={siteParts}
              pages={workspace.pages}
              activePageId={activePage?.id}
              articleTemplate={
                websiteTarget === "article-template"
                  ? appState.data
                  : workspace.articleTemplate
              }
              article={
                websiteTarget === "article-template" ? sampleArticle : undefined
              }
              publicationPosts={remoteArticles}
              onClose={() => setPreviewOpen(false)}
            />
          )}
          {previewOpen && email && (
            <EmailPreview
              data={appState.data as NewsletterData}
              article={sampleArticle}
              onArticleChange={setSampleArticleId}
              onClose={() => setPreviewOpen(false)}
            />
          )}
          <SectionInsertionControl />
          {sectionLibrary && (
            <SectionLibrary
              location={
                "afterId" in sectionLibrary.target
                  ? `Add below ${sections.find((item) => item.id === (sectionLibrary.target as { afterId: string }).afterId)?.name ?? "the selected section"}`
                  : "Add at the end of the page, before the footer"
              }
              initial={sectionLibrary.initial}
              onClose={() => {
                setSectionLibrary(null);
                setLockedSection(null);
              }}
              onApply={applySection}
            />
          )}
        </SectionInsertionContext.Provider>
      </WebsiteEnvironmentContext.Provider>
    </EmailArticleContext.Provider>
  );
}
