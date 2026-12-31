"use client";

import Link from "next/link";
import { articlePaywall, type PaywallVariant } from "@/puck/website/article-paywall";
import {
  useEffect,
  useEffectEvent,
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
import { DEFAULT_WEBSITE_TEMPLATE, websiteTemplates } from "@/puck/website/templates/registry";
import {
  needsLogoipsumAboutUpdate,
  needsLogoipsumHomeUpdate,
  updateLogoipsumAboutDraft,
  updateLogoipsumDraft,
} from "@/puck/website/templates/logoipsum/draft-update";
import {
  rebindTemplatePageLinks,
  templatePageTargets,
  websiteSectionCatalog,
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
import { puckFields } from "./puck-fields";
import { SectionLibrary } from "./section-library";
import {
  WebsiteEnvironmentContext,
  type SiteParts,
} from "@/puck/website/environment";
import { cloneWebsiteBlocks } from "@/puck/website/document-utils";
import { WebsitePreview } from "./website-preview";
import { WebsitePublishDialog } from "./website-publish-dialog";
import { newsletterConfig, NEWSLETTER_BLOCKS } from "@/puck/newsletter/config";
import { EMAIL_COLUMN_TYPES, renderNewsletter } from "@/puck/newsletter/render";
import type { NewsletterData } from "@/puck/newsletter/model";
import { EditorIcon } from "./editor-icon";
import { SiteAppearanceInspectorContext } from "./site-appearance-context";
import { saveSiteAppearance, siteAppearance } from "@/puck/website/site-appearance";
import { EditorSidebar, NavigationRail, PhonePanelBar } from "./editor-sidebar";
import { useEditorPanels } from "./phone-panels";
import { EditorDragProvider } from "./editor-drag";
import { planElementDrop } from "./layer-drop";
import {
  WEBSITE_WIDTHS,
  type WebsiteDevice,
} from "@/puck/shared/responsive-style";
import {
  deviceIcon,
  deviceLabel,
} from "./responsive-inspector";
import { Disclosure, StyleInspector } from "./style-inspector";
import { ColumnWidthsControl } from "./column-widths-control";
import { websiteColumnWidths } from "@/puck/shared/grid";
import { PageSettingsInspector } from "./page-settings-inspector";
import { PageSeoDialog } from "./page-seo-dialog";
import { pageSeo } from "@/puck/website/page-seo";
import {
  pageShowsSitePart,
  setPageSitePartVisibility,
} from "@/puck/website/page-site-parts";
import { websiteStyle, type WebsiteRoot } from "@/puck/website/model";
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
import { blankWebsitePage, defaultPageLayouts } from "./workspace-defaults";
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
  leaveEditor,
  type RemoteInfo,
} from "./workspace-store";
import { PublicationEditorMediaProvider } from "./editor-media";
import { EmailFormSettings, WebsiteFormInspector } from "@/puck/website/form-inspector";
import { ModalInspector, signInModalConfig } from "./sign-in-modal";
import { AccountPanelSettings, AccountPreviewSwitch, accountPageConfig } from "./my-account";
import { ACCOUNT_PANEL, MY_ACCOUNT, type AccountPanelProps, type AccountPreviewState } from "./my-account-model";
import { SIGN_IN_FORM, SIGN_IN_MODAL, saveSignInModal, signInModalFromHeader, type ModalAppearance, type SignInFormProps } from "./sign-in-modal-model";
import { fontsInDocument, UsedFontsContext } from "./font-picker";
import { replaceImageSource } from "@/puck/shared/image-crop";
import styles from "./editor-shell.module.css";
import { useContentLibrary } from "@/content/store";
import { articlePreviewRecord, emptyContentLibrary } from "@/content/fixtures";
import { usePosts, websiteArticles } from "@/dashboard/posts-api";
import { publishedArticles } from "@/content/library";
import type { SampleTarget } from "@/content/sample-content";
import { articleEmailTemplate } from "@/content/email-template";
import { EmailArticleContext } from "@/content/email-context";
import { localDraftsHref, publicationWebsiteHref, type PublicationEditorTarget } from "@/lib/editor-routes";

const useEditorPuck = createUsePuck();
const websiteEditorOverrides = { ...sectionEditorOverrides, ...puckFields };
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
    name: "Saved newsletter",
    tone: "sand",
    description: "A thoughtful newsletter, ready to make yours",
  },
};

export function EditorShell({ target }: { target: PublicationEditorTarget | null }) {
  const state = useWorkspace(target);
  const [sessions, setSessions] = useState<Record<string, EditorSession>>({});
  const [editingModal, setEditingModal] = useState(false);
  // `?goto=` is how the dashboard opens the block its own warning points at.
  const [goTo, setGoTo] = useState<SampleTarget | null>(() =>
    typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("goto"),
  );
  if (!state || state.blocked === "loading") return <EditorLoading />;
  if (state.blocked === "forbidden")
    return (
      <main className={styles.recoveryScreen}>
        <h1>You don’t have access to the website editor</h1>
        <p>Your role can’t change this website. Ask the Owner or an Admin if you need it.</p>
        <Link href="/dashboard">Back to the dashboard</Link>
      </main>
    );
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
          Download the saved data before starting a new Cloudline draft. A recovery
          copy will stay in this browser.
        </p>
        <button type="button" onClick={() => downloadDraft(state.recoveryRaw)}>
          Download saved data
        </button>
        <button type="button" onClick={restartWorkspace}>
          Start with Cloudline
        </button>
      </main>
    );
  const workspace = state.workspace;
  const websiteView = workspace.activeView === "newsletter"
    ? pageView(workspace.pages.find((page) => page.path === "/")!.id)
    : workspace.activeView;
  const remote = state.remote;
  const view = editingModal ? SIGN_IN_MODAL : websiteView;
  const documentKey = `${workspace.instanceId ?? "legacy"}:${workspace.templateRevision ?? 0}:${view}`;
  const transition = (next: string, session: EditorSession) => {
    setSessions((previous) => ({ ...previous, [documentKey]: session }));
    if (next === SIGN_IN_MODAL) {
      if (editingModal) return;
      setEditingModal(true);
      changeWorkspace((current) => updateDocument(current, websiteView, session.data), true);
      return;
    }
    if (editingModal) {
      setEditingModal(false);
      if (next !== websiteView) changeWorkspace((current) => ({ ...current, activeView: next }), true);
      return;
    }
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
          data: editingModal ? signInModalFromHeader(workspace.parts.header) : documentFor(workspace, view),
          ui: { itemSelector: null, itemExpanded: {} },
        }
      }
      mode="website"
      websiteTarget={view}
      workspace={workspace}
      savedCopies={state.copies}
      onWebsiteChoice={(selection, session) => {
        if (editingModal) return;
        changeWorkspace(
          (current) => updateDocument(current, view, session.data),
          true,
        );
        selectWebsiteCopy(selection);
        setSessions({});
      }}
      saveLabel={state.status}
      saveError={state.error}
      recoveryRaw={state.recoveryRaw}
      onTarget={transition}
      goTo={goTo}
      onGoTo={setGoTo}
      onPageCommit={(action, id, values, session) => {
        if (editingModal) return;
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
              : values.layout === "blank"
                ? blankWebsitePage()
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
  return <PublicationEditorMediaProvider publicationId={remote?.publicationId}>{editor}</PublicationEditorMediaProvider>;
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
  const config: Config = useMemo(() => {
    if (props.mode !== "website") return newsletterConfig;
    const website = websiteConfigWithDefaults(
      rebindTemplatePageLinks(design?.blockDefaults ?? {}, JSON.parse(pageReferences)),
    );
    if (props.websiteTarget === SIGN_IN_MODAL) return signInModalConfig(website);
    if (props.websiteTarget === MY_ACCOUNT) return accountPageConfig(website);
    return website;
  }, [props.mode, props.websiteTarget, design, pageReferences]);
  return (
    <WebsiteTemplateContext.Provider value={design}>
      <Puck
        config={config}
        data={seed.data}
        initialHistory={seed.history}
        ui={seed.ui}
        onChange={(data) =>
          changeWorkspace((current) =>
            props.websiteTarget === SIGN_IN_MODAL
              ? saveSignInModal(current, data)
              : updateDocument(current, props.websiteTarget, data),
          )
        }
        iframe={{ enabled: false }}
        dnd={{ enableDragHandle: false, behavior: "static" }}
        overrides={websiteEditorOverrides}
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
  goTo,
  onGoTo,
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
  /** A block to open, on this page or another one. */
  goTo: SampleTarget | null;
  onGoTo: (target: SampleTarget | null) => void;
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
  const editingModal = websiteTarget === SIGN_IN_MODAL;
  const [tab, setTab] = useState<EditorTab>(editingModal ? "modals" : "pages");
  const panels = useEditorPanels();
  const [device, setDevice] = useState<WebsiteDevice | "phone">("desktop");
  const [zoom, setZoom] = useState(mode === "newsletter" ? "100%" : "Fit");
  const [fitZoom, setFitZoom] = useState(1);
  const [columnTarget, setColumnTarget] = useState<"left" | "right">("left");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [paywallVariant, setPaywallVariant] = useState<PaywallVariant>("signIn");
  const [showPaywall, setShowPaywall] = useState(false);
  const articlePage = websiteTarget === "article-template";
  const accountPage = websiteTarget === MY_ACCOUNT;
  const [accountState, setAccountState] = useState<AccountPreviewState>(accountPage ? "free" : "signed-out");
  const paywallPreview = articlePage && showPaywall
    ? { variant: paywallVariant, settings: articlePaywall((appState.data.root.props as Partial<WebsiteRoot>).paywall) }
    : undefined;
  const [seoOpen, setSeoOpen] = useState(false);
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
    if (!showPaywall) return;
    const frame = requestAnimationFrame(() => {
      canvas.current?.querySelector("[data-paywall-prompt]")?.scrollIntoView({ block: "center", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [showPaywall, paywallVariant, device, canvasZoom]);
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
  const appearance = useMemo(() => siteAppearance(siteParts.header, workspace.templateId), [siteParts.header, workspace.templateId]);
  const activePage = workspace.pages.find(
    (item) => pageView(item.id) === websiteTarget,
  );
  // Catalog templates are copied on the server. The browser-only upgrades must
  // not run against owned API pages or compare independent catalog revisions.
  const needsTemplateUpdate = !editingModal && !remote && (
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
    [MY_ACCOUNT, "My account"],
    ...(editingModal ? [[SIGN_IN_MODAL, "Sign-in modal"]] : []),
  ]);
  const [pageDialog, setPageDialog] = useState<{
    action: PageAction;
    id?: string;
  } | null>(null);
  const blocks = email ? NEWSLETTER_BLOCKS : editingModal ? websiteBlocks.filter(({ type }) => !!api.config.components[type]) : websiteBlocks;
  const design = websiteTemplates.get(workspace.templateId);
  const template = email
    ? templates.newsletter
    : (design ?? { ...templates.website, id: workspace.templateId });
  const sectionDesign = design ?? websiteTemplates.get(DEFAULT_WEBSITE_TEMPLATE);
  const presets = sectionDesign?.presets ?? [];
  const sectionCatalog = useMemo(
    () => websiteSectionCatalog(websiteTemplates.list(), design?.id),
    [design],
  );
  const heroPreset = sectionCatalog.find((item) => item.category === "Heroes");
  const articlesPreset = sectionCatalog.find((item) => item.category === "Articles");
  const page: MockPage = {
    id: email ? "newsletter-template" : (activePage?.id ?? websiteTarget),
    name: email ? "Newsletter template" : documentNames[websiteTarget],
    path: email
      ? "Email"
      : websiteTarget === "article-template"
        ? "/articles/:slug"
        : accountPage ? "Account preview" : editingModal ? "Modal draft" : (activePage?.path ?? "Shared across all pages"),
    layers: editorLayers(appState.data.content, accountPage
      ? [...blocks, { type: ACCOUNT_PANEL, name: "Account panel", description: "", kind: "form" }]
      : blocks),
  };
  const selectedOption = selectedItem
    ? blocks.find((block) => block.type === selectedItem.type)
    : undefined;
  const signInForm = editingModal && selectedItem?.type === SIGN_IN_FORM
    ? selectedItem.props as SignInFormProps
    : undefined;
  const accountPanel = accountPage && selectedItem?.type === ACCOUNT_PANEL
    ? selectedItem.props as AccountPanelProps
    : undefined;
  const selected: MockLayer | null = selectedItem
    ? {
        id: selectedItem.props.id,
        name: selectedItem.props.name,
        kind: signInForm || accountPanel ? "form" : selectedOption?.kind ?? "section",
      }
    : null;
  const selectedStyle = selectedItem?.props.style as BlockStyle | undefined;
  const modalRootProps = appState.data.root.props as { title?: string; appearance?: Partial<ModalAppearance> } | undefined;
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
    panels.setSide(true);
  }
  function showPageSettings() {
    selectTab("pages");
    panels.setSettings(true);
    dispatch({
      type: "setUi",
      ui: { itemSelector: null },
      recordHistory: false,
    });
  }
  function selectLayer(layer: Pick<MockLayer, "id">) {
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
  const arrive = useEffectEvent((target: SampleTarget) => {
    const [view, id] = target.split("#");
    // Another page starts its own editor, which carries on from here.
    if (view !== websiteTarget && documentNames[view]) {
      onTarget(view, captureEditorSession(api));
      return;
    }
    onGoTo(null);
    // On a phone, show the canvas instead of a panel.
    panels.setSettings(false);
    selectLayer({ id });
    // Once the page has its size on the canvas.
    setTimeout(() => document.querySelector(`[data-budgetly-block-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "center" }), 100);
  });
  useEffect(() => {
    if (!goTo) return;
    // Wait for the closed warning to hand focus back first.
    const timer = setTimeout(() => arrive(goTo));
    return () => clearTimeout(timer);
  }, [goTo]);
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
    const footerIndex = accountPage
      ? appState.data.content.findIndex((item) => item.type === "SitePart" && item.props.part === "footer")
      : -1;
    let destination = selector
      ? { zone: selector.zone, index: selector.index + 1 }
      : { zone: "root:default-zone", index: footerIndex < 0 ? appState.data.content.length : footerIndex };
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
    if (!sectionLibrary) return;
    insertSection(id, sectionLibrary.target);
    setSectionLibrary(null);
  }
  const defaultSectionTarget: SectionTarget = selectedItem &&
    sections.some((item) => item.id === selectedItem.props.id)
      ? { afterId: selectedItem.props.id }
      : { end: true };

  function insertSection(id: string, target: SectionTarget) {
    if (email || (!activePage && !accountPage))
      throw new Error("Open a website page to add a section.");
    const preset = sectionCatalog.find((item) => item.id === id);
    if (!preset) throw new Error("Choose a section template.");
    const origin = websiteTemplates.get(preset.templateId);
    const blocks = rebindTemplatePageLinks(
      preset.blocks,
      templatePageTargets(origin, workspace.pages, origin?.id !== design?.id),
    );
    addSectionBlocks(blocks, target);
  }
  function addSectionBlocks(blocks: ComponentData[], target: SectionTarget) {
    const result = insertSections(appState.data, blocks, target);
    dispatch({
      type: "set",
      state: { data: result.data, ui: { ...appState.ui, isDragging: false, itemSelector: result.selector } },
      recordHistory: true,
    });
    setHoveredSection(null);
    setLockedSection(null);
    requestAnimationFrame(() => canvas.current?.querySelector(
      `[data-budgetly-block-id="${CSS.escape(result.id)}"]`,
    )?.scrollIntoView({ block: "nearest", inline: "nearest" }));
  }
  function addStarterElement(type: "Image" | "SubscribeForm", name: string) {
    const props = api.config.components[type]?.defaultProps;
    if (!props) return;
    addSectionBlocks([{
      type: "Section",
      props: {
        id: "starter-section",
        name,
        style: websiteStyle("Section", { contentWidth: true, padding: 24 }),
        content: [{ type, props: { ...props, id: "starter-element" } }],
      },
    }], { end: true });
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
    if (!selector || !selectedItem || !api.getPermissions({ item: selectedItem }).duplicate) return;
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
    if (!selector || !selectedItem || !api.getPermissions({ item: selectedItem }).delete) return;
    pendingSelection.current = { selector: null };
    dispatch({ type: "remove", zone: selector.zone, index: selector.index });
  }
  const [publishOpen, setPublishOpen] = useState(false);
  function exportEmail() {
    const result = renderNewsletter(appState.data as NewsletterData, {
      article: sampleArticle,
      baseUrl: window.location.origin,
    });
    if (result.issues.length) setPreviewOpen(true);
    else downloadEmailHtml(result.html);
  }

  const zoomOptions = email ? ["75%", "100%", "125%"] : ["25%", "50%", "75%", "100%", "125%", "Fit"];
  const zoomPercent = Math.round(canvasZoom * 100);
  function stepZoom(direction: -1 | 1) {
    const values = zoomOptions.filter((value) => value !== "Fit");
    const next = direction > 0
      ? values.find((value) => Number.parseInt(value) > zoomPercent)
      : values.findLast((value) => Number.parseInt(value) < zoomPercent);
    if (next) setZoom(next);
  }
  const zoomControl = (
    <div className={styles.zoomControl}>
      <select aria-label="Canvas zoom" value={zoom} onChange={(event) => setZoom(event.target.value)}>
        {zoomOptions.map((value) => (
          <option key={value} value={value}>{value === "Fit" ? `Fit (${zoomPercent}%)` : value}</option>
        ))}
      </select>
    </div>
  );
  const saved = ["All changes saved", "Saved on this browser", "Published"].includes(saveLabel);
  const usedFonts = useMemo(() => fontsInDocument(email ? workspace.newsletter : [workspace.pages, workspace.parts, workspace.articleTemplate]), [email, workspace]);
  const saveStatus = (
    <span className={styles.workspaceStatus} data-saved={saved || undefined} role="status">
      {email ? <span className={styles.previewDot} /> : <EditorIcon name="cloud-check" size={15} />}
      <span title={saveLabel}>{!email && saved && saveLabel !== "Published" ? "Saved" : saveLabel}</span>
    </span>
  );

  return (
    <EmailArticleContext.Provider value={sampleArticle}>
      <UsedFontsContext.Provider value={usedFonts}>
      <SiteAppearanceInspectorContext.Provider value={email ? null : appearance}>
      <WebsiteEnvironmentContext.Provider
        value={{
          articles: remoteArticles?.articles ?? publishedArticles(contentLibrary),
          // Samples fill the design until there is a real post to show, as on the live site.
          ownPosts: !!remoteArticles?.articles.length,
          article: sampleArticle,
          paywallPreview,
          accountTier: accountState === "signed-out" ? undefined : accountState,
          previewSignedOutAccount: accountState === "signed-out",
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
            !email && (activePage || accountPage)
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
            className={`${styles.shell} ${!email ? styles.websiteShell : ""} ${!panels.phone && !panels.open.side ? styles.panelCollapsed : ""}`}
            data-phone-panel={panels.phonePanel}
          >
            <Link
              href={remote ? publicationWebsiteHref(remote.publicationId) : "/"}
              className={styles.homeButton}
              aria-label={remote ? "Back to the dashboard" : "Back to Publinn"}
              title={remote ? "Back to the dashboard" : "Back to Publinn"}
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
              </div>
              <button
                type="button"
                className={`${styles.panelToggle} ${!panels.open.side ? styles.panelToggleClosed : ""}`}
                aria-label={
                  panels.open.side ? "Collapse side panel" : "Expand side panel"
                }
                aria-expanded={panels.open.side}
                aria-controls="editor-side-panel"
                onClick={() => panels.setSide(!panels.open.side)}
                title={panels.open.side ? "Collapse side panel" : "Expand side panel"}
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
              {editingModal ? (
                <button type="button" className={styles.publishButton}
                  onClick={() => onTarget(workspace.activeView, captureEditorSession(api))}>
                  Back to website
                </button>
              ) : <>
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
                disabled={!email && !remote}
                title={
                  email
                    ? "Download this newsletter as HTML"
                    : remote
                      ? "Save and publish your website"
                      : "Publishing is available when you open the editor from your dashboard"
                }
                onClick={email ? exportEmail : () => setPublishOpen(true)}
              >
                {email ? "Export HTML" : "Publish"}
              </button>
              </>}
            </div>
            <NavigationRail
              tab={tab}
              panels={panels}
              websiteModals={!email}
              onTab={(next) => {
                if (panels.phone && tab === next && panels.open.side) panels.setSide(false);
                else selectTab(next);
              }}
            />
            <PhonePanelBar panels={panels} />
            {panels.open.side && (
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
                onSignInModal={!email ? () => {
                  if (editingModal) dispatch({ type: "setUi", ui: { itemSelector: null }, recordHistory: false });
                  else onTarget(SIGN_IN_MODAL, captureEditorSession(api));
                } : undefined}
                signInModalActive={editingModal}
                onGlobalLayout={
                  !email ? (target) => onTarget(target, captureEditorSession(api)) : undefined
                }
                websiteTools={
                  email ? (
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
                    </div>
                  ) : undefined
                }

                onPreset={!email && !editingModal ? insertPreset : undefined}
                onSectionLibrary={
                  !email && (activePage || accountPage) ? (initial) => openSectionLibrary(defaultSectionTarget, initial) : undefined
                }
                sectionCatalog={sectionCatalog}
                onSectionInsert={
                  !email && (activePage || accountPage)
                    ? (id, index) => insertSection(id, index === undefined ? defaultSectionTarget : { pageIndex: index })
                    : undefined
                }
                onAsset={
                  !email && selectedItem && "src" in selectedItem.props
                    ? (src) => replaceProps(replaceImageSource(src))
                    : undefined
                }
                onLayer={selectLayer}
                pages={!email ? workspace.pages : undefined}
                onAddPage={
                  !email && !editingModal ? () => setPageDialog({ action: "create" }) : undefined
                }
                onPageAction={
                  !email && !editingModal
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
                <div className={styles.canvasTools} role="toolbar" aria-label="Canvas controls">
                  <div className={styles.historyControls}>
                    <button
                      type="button"
                      aria-label="Undo"
                      title="Undo"
                      disabled={!history.hasPast}
                      onClick={history.back}
                    >
                      <EditorIcon name="undo" size={16} />
                    </button>
                    <button
                      type="button"
                      aria-label="Redo"
                      title="Redo"
                      disabled={!history.hasFuture}
                      onClick={history.forward}
                    >
                      <EditorIcon name="redo" size={16} />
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
                    <>
                      <div className={styles.zoomStep}>
                        <button
                          type="button" aria-label="Zoom out" title="Zoom out"
                          disabled={zoomPercent <= 25} onClick={() => stepZoom(-1)}
                        >
                          <EditorIcon name="minus" size={14} />
                        </button>
                        {zoomControl}
                        <button
                          type="button" aria-label="Zoom in" title="Zoom in"
                          disabled={zoomPercent >= 125} onClick={() => stepZoom(1)}
                        >
                          <EditorIcon name="plus" size={14} />
                        </button>
                      </div>
                      {saveStatus}
                    </>
                  )}
                </div>
              </div>
              {accountPage && <AccountPreviewSwitch value={accountState} onChange={setAccountState} />}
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
                  className={`${styles.liveCanvas} ${editingModal ? styles.modalArtboard : ""} ${!email && (websiteTarget === "part:header" || websiteTarget === "part:footer") ? styles.partArtboard : ""} ${email ? styles.newsletterArtboard : ""} ${device === "phone" ? styles.phoneArtboard : ""}`}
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
                        <span className={styles.emptyPageIcon}><EditorIcon name="section" size={23} /></span>
                        <strong>Your page is empty</strong>
                        <p>Add a section or drag one from Templates.</p>
                        <div className={styles.emptyPageStarters}>
                          {heroPreset && <button type="button" onClick={() => insertSection(heroPreset.id, { end: true })}>
                            <EditorIcon name="section" /> Hero
                          </button>}
                          {articlesPreset && <button type="button" onClick={() => insertSection(articlesPreset.id, { end: true })}>
                            <EditorIcon name="posts" /> Articles
                          </button>}
                          <button type="button" onClick={() => addStarterElement("SubscribeForm", "Sign-up form")}>
                            <EditorIcon name="mail" /> Sign-up form
                          </button>
                          <button type="button" onClick={() => addStarterElement("Image", "Picture")}>
                            <EditorIcon name="image" /> Picture
                          </button>
                        </div>
                        <button type="button" className={styles.browseEmptySections} onClick={() => selectTab("templates")}>
                          Browse section templates
                        </button>
                      </div>
                    )}
                </div>
              </div>
              {email && (
                <footer className={styles.workspaceFooter}>
                  {saveStatus}
                  <span className={styles.workspaceFooterPage}>Email template</span>
                  {zoomControl}
                </footer>
              )}
            </main>
            {editingModal && !selectedItem ? (
              <ModalInspector appearance={modalRootProps?.appearance ?? {}}
                saveLabel={saveLabel}
                onChange={(patch) => {
                  const props = { ...modalRootProps, appearance: { ...modalRootProps?.appearance, ...patch } };
                  dispatch({ type: "replaceRoot", root: { ...appState.data.root, props } });
                }} />
            ) : selected && selectedStyle ? (
              <StyleInspector
                key={selected.id}
                saveLabel={saveLabel}
                email={email}
                responsiveDevice={
                  !email ? { device: websiteDevice, setDevice } : undefined
                }
                block={selected}
                blockType={signInForm ? "SubscribeForm" : selectedItem!.type}
                contextLabel={signInForm ? "In the sign-in modal" : accountPanel ? "In My account"
                  : `${selectedItem!.type.replace(/([a-z])([A-Z])/g, "$1 $2")} in ${api.getParentById(selected.id)?.props.name ?? page.name}`}
                value={selectedStyle}
                onChange={(patch) =>
                  replaceProps({ style: { ...selectedStyle, ...patch } })
                }
                content={{
                  name: selected.name,
                  ...(["Divider", "EmailDivider"].includes(selectedItem!.type)
                    ? { label: String(selectedItem!.props.label ?? "") } : {}),
                  anchor:
                    typeof selectedItem?.props.anchor === "string"
                      ? selectedItem.props.anchor
                      : "",
                  ...("text" in selectedItem!.props && !selectedItem!.props.inlineContent
                    ? { text: String(selectedItem!.props.text) }
                    : {}),
                  ...("src" in selectedItem!.props
                    ? { src: String(selectedItem!.props.src) }
                    : {}),
                  ...(selectedItem!.type === "Image" ? { href: String(selectedItem!.props.href ?? "") } : {}),
                  ...(selectedItem!.type === "Button" ? { icon: String(selectedItem!.props.icon ?? "none") } : {}),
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
                buttonDestination={!email && selectedItem?.type === "Button" ? {
                  value: { href: selectedStyle.url ?? "", pageId: selectedItem.props.pageId, newTab: selectedItem.props.newTab },
                  onSave: ({ href, pageId, newTab }) => replaceProps({ pageId: pageId ?? "", newTab: !!newTab,
                    style: { ...selectedStyle, url: href } }),
                } : undefined}
                columnTarget={
                  email && selectedItem?.type === "EmailColumns"
                    ? { value: columnTarget, onChange: setColumnTarget }
                    : undefined
                }
                extra={
                  !email ? (
                    <>
                      {selectedItem?.type === "Columns" && (
                        <Disclosure title={deviceLabel(websiteDevice) + " columns"} initialOpen>
                          <ColumnWidthsControl
                            widths={websiteColumnWidths(selectedStyle, selectedItem.props.columnLayout, websiteDevice)}
                            onChange={(widths) => replaceProps({
                              columnLayout: { ...selectedItem.props.columnLayout, [websiteDevice]: widths },
                            })}
                            help="Changing the number of tracks reflows the existing blocks."
                          />
                        </Disclosure>
                      )}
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
                      {accountPanel ? (
                        <AccountPanelSettings panel={accountPanel} onChange={replaceProps} />
                      ) : signInForm ? (
                        <EmailFormSettings props={signInForm} onChange={replaceProps} />
                      ) : selectedItem?.type === "Form" || selectedItem?.type === "SubscribeForm" ? (
                        <WebsiteFormInspector />
                      ) : selectedItem?.type !== "Divider" && <Puck.Fields wrapFields={false} />}
                    </>
                  ) : undefined
                }
                actions={!signInForm && !accountPanel && (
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
                )}
              />
            ) : !email ? (
              <PageSettingsInspector
                paywall={articlePage ? {
                  variant: paywallVariant,
                  onVariantChange: setPaywallVariant,
                  preview: showPaywall,
                  onPreviewChange: setShowPaywall,
                } : undefined}
                pageName={page.name}
                saveLabel={saveLabel}
                pagePath={activePage?.path}
                appearance={activePage ? appearance : undefined}
                onAppearanceChange={activePage ? (next) => changeWorkspace((current) => ({
                  ...current,
                  parts: { ...current.parts, header: saveSiteAppearance(current.parts.header, next) },
                })) : undefined}
                sitePartVisibility={
                  activePage || accountPage
                    ? {
                        header: pageShowsSitePart(appState.data, "header"),
                        footer: pageShowsSitePart(appState.data, "footer"),
                      }
                    : undefined
                }
                onSitePartChange={(part, show) => {
                  if (!activePage && !accountPage) return;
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
                onEditSeo={activePage ? () => setSeoOpen(true) : undefined}
                allowIndexing={activePage ? pageSeo(appState.data).allowIndexing : undefined}
                value={appState.data.root.props as Partial<WebsiteRoot>}
                onApplyCss={
                  activePage || accountPage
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
              layouts={[{ id: "blank", name: "Blank page" }, ...defaultPageLayouts(
                workspace.templateId, workspace.pages,
              )]}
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
              paywallPreview={paywallPreview}
              data={appState.data}
              parts={siteParts}
              pages={workspace.pages}
              activePageId={accountPage ? MY_ACCOUNT : activePage?.id}
              accountPreview={{ state: accountState, onChange: setAccountState }}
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
          {seoOpen && activePage && (
            <PageSeoDialog value={pageSeo(appState.data)} pageName={activePage.name} path={activePage.path} publicationId={remote?.publicationId}
              onClose={() => setSeoOpen(false)}
              onSave={(seo) => {
                dispatch({
                  type: "replaceRoot",
                  root: { ...appState.data.root, props: { title: activePage.name, ...appState.data.root.props, ...seo } },
                });
                setSeoOpen(false);
              }} />
          )}
          {previewOpen && email && (
            <EmailPreview
              data={appState.data as NewsletterData}
              article={sampleArticle}
              onArticleChange={setSampleArticleId}
              onClose={() => setPreviewOpen(false)}
            />
          )}
          {publishOpen && remote && (
            <WebsitePublishDialog publicationId={remote.publicationId} workspace={workspace}
              onGoTo={(target) => {
                setPublishOpen(false);
                onGoTo(target);
              }}
              onClose={() => setPublishOpen(false)} />
          )}
          <SectionInsertionControl />
          {sectionLibrary && (
            <SectionLibrary
              items={sectionCatalog}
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
      </SiteAppearanceInspectorContext.Provider>
      </UsedFontsContext.Provider>
    </EmailArticleContext.Provider>
  );
}
