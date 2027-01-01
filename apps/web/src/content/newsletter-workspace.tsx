"use client";
import Link from "next/link";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Puck, createUsePuck, type ComponentData, type Config, type Data, type PuckApi } from "@puckeditor/core";
import { createPortal } from "react-dom";
import {
  EditorDragProvider,
  EditorDragScope,
  PostCanvasDragHandle,
  useLayerDrag,
} from "@/components/editor/editor-drag";
import { EditorToolsProvider } from "@/components/editor/provide-editor-tools";
import { planElementDrop, ROOT_ZONE } from "@/components/editor/layer-drop";
import "@puckeditor/core/puck.css";
import { bodyConfig, BODY_BLOCKS } from "./config";
import type { ArticleDocument, BodyData, BodyProps, NewsletterDesign, SavedNewsletterTemplate } from "./model";
import { articlePreviewRecord, newArticleRecord } from "./fixtures";
import { publishArticle, updateArticleDraft } from "./library";
import { saveAuthorProfile, upgradeAuthors, withArticleAuthors } from "./authors";
import { AuthorPicker } from "./author-picker";
import { CategoryPicker } from "./category-picker";
import { MissingReplyNote } from "./missing-reply-note";
import { PostEmailNote } from "./post-email-note";
import { publishWarning, sendWarning, type PublishWarning, type SampleTarget } from "./sample-content";
import { SampleContentDialog } from "./sample-content-dialog";
import { UnsavedChangesDialog } from "./unsaved-changes-dialog";
import type { AuthorProfile } from "./model";
import {
  changeContent,
  createRemoteCategory,
  createRemotePost,
  createRemoteTemplate,
  deliveryActions,
  loadRemoteCategories,
  flushRemotePost,
  leaveWithoutSaving,
  publishRemotePost,
  saveConflictCopy,
  saveRemoteCampaignAudience,
  refreshRemotePost,
  saveRemoteAuthor,
  selectRemoteCategory,
  useContentLibrary,
  type CategoryDirectory,
  type RemotePost,
} from "./store";
import { postEditorHref, usePosts, websiteArticles, type PostRow } from "@/dashboard/posts-api";
import { PostComposerDialog } from "@/components/dashboard/segment-email-composer";
import { CampaignAudienceControl, useCampaignAudience } from "@/components/dashboard/campaign-audience";
import { publicationPostsHref, welcomeEmailSettingsHref } from "@/lib/editor-routes";
import { articleEmailTemplate } from "./email-template";
import {
  blankNewsletterDesign,
  createPostFromTemplate,
  saveNewsletterTemplate,
  updateNewsletterTemplateDraft,
  upgradeNewsletterTemplates,
} from "./templates";
import {
  NewsletterTemplateLibrary,
  NewsletterStartDialog,
  TemplateNameDialog,
} from "./template-library";
import { NewsletterCanvasContext, useArticleBodyHost, type WebArticleLayout } from "./canvas";
import { ArticleHeaderContext, EmailArticleContext, EmailBodyMountContext, EmailFooterContext } from "./email-context";
import { BodyInspector } from "./body-inspector";
import { BodyButtonInspector } from "./body-button-inspector";
import { BodyImageInspector } from "./body-image-inspector";
import { useWorkspace } from "../components/editor/workspace-store";
import { loadArticleWebsite, loadRemoteWorkspace, type RemoteLoad } from "../components/editor/remote-workspace";
import { WebsitePreview } from "../components/editor/website-preview";
import { EmailPreview } from "../components/editor/email-preview";
import { EditorLoading } from "../components/editor/editor-loading";
import type { ArticleHeaderField, ArticleHeaderFieldStyle, EmailDetails, EmailHeaderImage, NewsletterData, NewsletterProps } from "../puck/newsletter/model";
import { EmailHeaderFieldInspector } from "./email-header-field-inspector";
import { pressesEmailLayout, showCanvasBlock } from "./canvas-blocks";
import { EmailMastheadInspector, HeaderBoxControls, type MastheadPanel } from "./email-masthead-inspector";
import { defaultEmailMasthead, emailHeaderBanner, existingEmailMasthead, headerPhotoPatch, isPlainMasthead, MASTHEAD_PHOTOS, postHeaderSection, readEmailMasthead, selectsPostHeader, visibleEmailBlocks, type EmailMasthead } from "../puck/newsletter/masthead";
import mastheadStyles from "./email-masthead.module.css";
import { ARTICLE_HEADER_FIELDS, emailArticleHeader, emailArticleSections, emailHeaderFieldStyle } from "../puck/newsletter/article-header";
import { api, ApiError, type Me } from "@/lib/api";
import { siteUrl, type ApiPublication } from "@/lib/publication";
import type { EmailFooterPublication } from "../puck/newsletter/footer";
import { openWelcomeDesign, type WelcomeSettings } from "./welcome-email";
import { initialNewsletter } from "../puck/newsletter/document";
import { banner, bindPostHeader, postHeaderLayout, postSections, setPostHeaderVisible } from "../puck/newsletter/post-sections";
import { EMAIL_SECTION_TYPES, hasUnsubscribe, postWidgets } from "../puck/newsletter/widgets";
import { newsletterConfig, NEWSLETTER_BLOCKS, POST_LAYOUT_BLOCKS } from "../puck/newsletter/config";
import { emailBannerStyle, EMAIL_COLUMN_TYPES, normalizedEmailStyle } from "../puck/newsletter/render";
import { EmailLayoutControls } from "./email-layout-controls";
import { PublicationEditorMediaProvider } from "../components/editor/editor-media";
import { UploadsPanel } from "../components/editor/uploads-panel";
import { replaceImageSource } from "../puck/shared/image-crop";
import { EmailEnvelopeFields, EmailInboxPreview } from "./email-inbox-preview";
import { EmailDeliveryDialog } from "./email-delivery-dialog";
import { PostAccessField } from "./post-access-field";
import { postDestination, type DeliveryCheck, type EmailDeliveryStatus } from "./email-delivery";
import { listEmailSends } from "@/lib/email-sending";
import { sendButtonLabel, toDeliveryStatus } from "@/lib/email-status";
import { EmailSectionTemplatesPanel, type EmailSectionFilter } from "./section-templates-panel";
import { insertNewsletterSection, newsletterSectionTemplates, type NewsletterSectionTemplate } from "./section-templates";
import { SaveEmailSectionAction, SaveEmailSectionDialog } from "./save-email-section-dialog";
import { reusableEmailSection, type ReusableEmailSection, type SavedEmailSection } from "./saved-email-section";
import { saveEmailSection } from "./saved-email-sections-store";
import { newsletterColumnSlots } from "./columns";
import type { ColumnDevice, ColumnSlot } from "../puck/shared/columns";
import { websiteTemplates } from "../puck/website/templates/registry";
import { fallbackArticleLayout } from "../puck/website/defaults";
import { logoipsumSampleIssue } from "../puck/website/templates/logoipsum/article-preview";
import { logoipsumNewsletterTemplate } from "./logoipsum-newsletter";
import {
  NavigationRail,
  PhonePanelBar,
  LayerRow,
  LayerRows,
  LayerTree,
  ElementsPanel,
  TextsPanel,
} from "../components/editor/editor-sidebar";
import { useEditorPanels } from "../components/editor/phone-panels";
import { EditorIcon, type IconName } from "../components/editor/editor-icon";
import { ColorField, Disclosure, StyleInspector } from "../components/editor/style-inspector";
import { EmailButtonMargin } from "../components/editor/email-button-margin";
import { InspectorGroup, PaletteColors } from "../components/editor/site-appearance-controls";
import { BlockActions, InspectorHeader } from "../components/editor/inspector-section";
import { FontField, fontsInDocument, UsedFontsContext } from "../components/editor/font-picker";
import { LinkSiteContext } from "../components/editor/link-picker";
import { defaultEmailPalette, EMAIL_FONTS, isEmailFont, readEmailAppearance } from "../puck/newsletter/email-appearance";
import { EmailAppearanceContext } from "../puck/newsletter/email-appearance-context";
import { SiteAppearanceInspectorContext } from "../components/editor/site-appearance-context";
import { readSiteAppearance } from "../puck/website/site-appearance";
import { EMAIL_PREHEADER_LIMIT, postEmailFields, TEMPLATE_PREHEADER_LIMIT, withoutPostEnvelope, type EmailEnvelope } from "../puck/newsletter/email-envelope";
import { welcomePersonalization } from "./welcome-email";
import { PostFirstNameContext } from "../components/editor/first-name-picker";
import { layoutToolbarOverrides } from "../components/editor/layout-toolbar";
import { postHasFirstName, withoutPostFirstName } from "../puck/shared/first-name";
import type { BlockStyle, EditorTab } from "../components/editor/mock-data";
import {
  captureEditorSession,
  editorLayers,
  editorSlotContent,
} from "../components/editor/editor-document";
import type { EditorSession } from "../components/editor/editor-model";
import shell from "../components/editor/editor-shell.module.css";
import switchStyles from "../components/editor/page-site-part-switches.module.css";
import styles from "./newsletter-editor.module.css";

type Selection = { kind: "post" | "template"; id: string };
type EditorScope = "content" | "layout";
// Common palette cards use the block schema belonging to their drop destination.
const commonPostElements: Partial<Record<string, keyof NewsletterProps>> = {
  BodyText: "EmailText",
  BodyHeading: "EmailHeading",
  BodyImage: "EmailImage",
  BodyButton: "EmailButton",
  BodyDivider: "EmailDivider",
  BodyColumns: "EmailColumns",
  BodyContainer: "EmailContainer",
} satisfies Partial<Record<keyof BodyProps, keyof NewsletterProps>>;

const commonTypes = new Set(Object.keys(commonPostElements));
const commonEmailTypes = new Set<string>(Object.values(commonPostElements).filter((type) => type !== undefined));
const headerLayers = [
  ["background", "Background", "image"],
  ["logo", "Logo", "image"],
  ["line", "Powered by", "text"],
] as const;

type DocumentSessions = Record<EditorScope, EditorSession>;
type PostView = "email" | "web";
const useNewsletterPuck = createUsePuck();
const noPosts: PostRow[] = [];
const emailEditorConfig = {
  ...newsletterConfig,
  components: {
    ...newsletterConfig.components,
    EmailArticleBody: {
      ...newsletterConfig.components.EmailArticleBody,
      permissions: { delete: false, duplicate: false },
    },
  },
};
/** Where the editor's home button goes in API mode. */
const backHref = (remote: RemotePost) =>
  remote.postId ? publicationPostsHref(remote.publicationId) : "/dashboard/email-templates";
const selectionKey = (selection: Selection) => `${selection.kind}:${selection.id}`;
function NewsletterDocument({
  session,
  config,
  onChange,
  children,
  writable,
  scope,
}: {
  session: EditorSession;
  config: Config;
  onChange: (data: Data) => void;
  children: React.ReactNode;
  writable: boolean;
  scope: EditorScope;
}) {
  const [seed] = useState(session);
  // Puck merges permission updates. Restore every flag when returning from Web to Email.
  const permissions = useMemo(() => ({
    drag: writable, insert: writable, edit: writable, delete: writable, duplicate: writable,
  }), [writable]);
  return (
    <Puck
      config={config}
      data={seed.data}
      initialHistory={seed.history}
      ui={seed.ui ?? { itemSelector: null, itemExpanded: {} }}
      onChange={onChange}
      iframe={{ enabled: false }}
      dnd={{ enableDragHandle: false, behavior: "static" }}
      overrides={layoutToolbarOverrides}
      permissions={permissions}
      height="100dvh"
    >
      <EditorToolsProvider>
        <EditorDragProvider disabled={!writable} scope={scope}>{children}</EditorDragProvider>
      </EditorToolsProvider>
    </Puck>
  );
}

export function ContentEditor() {
  const state = useContentLibrary();
  const { load: publicationPosts } = usePosts(state?.remote?.publicationId, !!state?.remote?.postId);
  const workspaceState = useWorkspace();
  const workspace = workspaceState?.workspace;
  const [selection, setSelection] = useState<Selection | null>(null);
  const [view, setView] = useState<PostView>("email");
  const [site, setSite] = useState<{ publicationId: string; result: RemoteLoad }>();
  const remote = state?.remote;
  const publicationId = remote?.publicationId;
  const canEditWebsite = remote?.canEditWebsite ?? true;
  const remoteSite = site?.publicationId === publicationId ? site?.result : undefined;
  const articleWebsite = publicationId
    ? remoteSite?.state === "ready" ? remoteSite.workspace : undefined
    : workspace;
  const pageLayout = articleWebsite?.articleTemplate ??
    websiteTemplates.get(articleWebsite?.templateId ?? "")?.articleTemplate;
  const articleLayout = pageLayout?.content.length ? pageLayout : fallbackArticleLayout;
  const realPosts = publicationPosts.state === "ready" ? publicationPosts.rows : noPosts;
  const remotePreviewPosts = useMemo(() => publicationId ? {
    publicationId,
    articles: websiteArticles(realPosts, publicationId),
  } : undefined, [publicationId, realPosts]);
  const publicationName = remote?.publicationName ?? articleWebsite?.websiteName;
  const publicationSlug = remote?.publicationSlug;
  const loadingWebsite = !!publicationId && !remoteSite;
  const websiteWarning = remoteSite?.state === "error" || remoteSite?.state === "signed-out";
  const webLayout = useMemo<WebArticleLayout>(() => ({
    data: articleLayout,
    loading: loadingWebsite,
    warning: websiteWarning
      ? "The saved article layout couldn’t be loaded. You can keep writing in the default layout."
      : undefined,
    environment: {
      editing: true,
      articles: remotePreviewPosts?.articles ?? [],
      publicationId: publicationId ?? "flywill",
      publicationName,
      publicationSlug,
      pages: articleWebsite?.pages,
      parts: articleWebsite?.parts,
    },
  }), [articleLayout, articleWebsite, loadingWebsite, publicationId, publicationName, publicationSlug, remotePreviewPosts, websiteWarning]);
  useEffect(() => {
    if (!publicationId) return;
    let active = true;
    void (canEditWebsite ? loadRemoteWorkspace : loadArticleWebsite)(publicationId).then((result) => {
      if (active) setSite({ publicationId, result });
    });
    return () => { active = false; };
  }, [publicationId, canEditWebsite]);
  const [sessions, setSessions] = useState<Record<string, DocumentSessions>>({});
  const [startOpen, setStartOpen] = useState(false);
  const [nameDialog, setNameDialog] = useState<{
    design: NewsletterDesign;
    customize: boolean;
  } | null>(null);
  const [preview, setPreview] = useState<{
    kind: "web" | "email";
    article: ArticleDocument;
    email: NewsletterData;
    templatePreview?: boolean;
    onFixHeader?: () => void;
    onSendTest?: () => void;
  } | null>(null);
  const [message, setMessage] = useState("");
  const [sampleWarning, setSampleWarning] = useState<(PublishWarning & { proceed: () => void }) | null>(null);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [openingDelivery, setOpeningDelivery] = useState(false);
  // `?goto=` is how the Posts list opens the block or field its own warning points at.
  const [goTo, setGoTo] = useState<SampleTarget | null>(() =>
    typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("goto"),
  );
  // Where the person was going when the latest changes couldn't be saved. Once they are, it opens.
  const [leaving, setLeaving] = useState("");
  const unsaved = !!state?.error || !!state?.saving;
  useEffect(() => {
    if (leaving && !unsaved) window.location.assign(leaving);
  }, [leaving, unsaved]);
  // Keep the Send button true while the email waits or goes out.
  const emailState = remote?.email?.state;
  useEffect(() => {
    if (emailState !== "scheduled" && emailState !== "sending") return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refreshRemotePost();
    }, emailState === "sending" ? 5_000 : 30_000);
    return () => clearInterval(timer);
  }, [emailState]);
  useEffect(() => {
    if (!state?.writable) return;
    try {
      changeContent(upgradeAuthors);
    } catch {
      /* Storage state exposes recovery instructions. */
    }
  }, [state?.writable, state?.library]);
  useEffect(() => {
    if (!workspace || !state?.writable || state.remote || state.library.templates !== undefined) return;
    try {
      changeContent((library) =>
        upgradeNewsletterTemplates(library, workspace.newsletter as NewsletterData),
      );
    } catch {
      /* The repository reports storage failures without discarding the draft. */
    }
  }, [workspace, state?.writable, state?.remote, state?.library.templates]);
  if (!state || (!state.remote && !workspaceState) || state.blocked === "loading") return <EditorLoading />;
  const templateOnly = new URLSearchParams(window.location.search).has("template");
  if (state.blocked)
    return (
      <main className={shell.recoveryScreen}>
        <h1>
          {state.blocked === "missing"
            ? `This ${templateOnly ? "template" : "post"} isn’t available`
            : `The ${templateOnly ? "template" : "post"} couldn’t be opened`}
        </h1>
        <p>
          {state.blocked === "missing"
            ? "It may have been deleted, or you don’t have access to it."
            : state.error}
        </p>
        {state.blocked === "error" && (
          <button type="button" onClick={() => window.location.reload()}>
            Try again
          </button>
        )}
        <Link href={templateOnly ? "/dashboard/email-templates" : "/dashboard/posts"}>
          {templateOnly ? "Back to your email templates" : "Back to your posts"}
        </Link>
      </main>
    );
  if (!workspace && !remote)
    return (
      <main className={shell.recoveryScreen}>
        <h1>Your saved website needs recovery</h1>
        <p>Recover it in the website editor before opening newsletter templates.</p>
        <Link href="/editor?local=1">Open local drafts</Link>
      </main>
    );
  const library = state.library;
  const saved = library.templates ?? [];
  const stored = library.activeNewsletter;
  const requested =
    selection ??
    (stored
      ? {
          kind: stored.startsWith("template:") ? ("template" as const) : ("post" as const),
          id: stored.slice(stored.indexOf(":") + 1),
        }
      : saved.length && !library.records.length
        ? { kind: "template" as const, id: saved[0].id }
        : { kind: "post" as const, id: library.records[0]?.id ?? "" });
  const template =
    requested.kind === "template" ? saved.find((item) => item.id === requested.id) : undefined;
  const record = library.records.find((item) => item.id === requested.id) ?? library.records[0] ?? articlePreviewRecord;
  const records = library.records.map((item) => ({
    id: item.id,
    name: item.draft.title,
    published: !!item.published,
  }));
  const pickerRecords = remote?.postId ? [
    ...records,
    ...realPosts.filter((row) => row.id !== remote.postId).map((row) => ({
      id: row.id,
      name: row.title,
      published: row.post.status === "PUBLISHED",
    })),
  ] : remote ? [] : records;
  const currentSelection: Selection = template
    ? { kind: "template", id: template.id }
    : { kind: "post", id: record.id };
  const siteHref = publicationSlug && siteUrl(publicationSlug);
  const postHref = siteHref && siteHref + "/articles/" + encodeURIComponent(record.draft.slug);
  const article = withArticleAuthors(
    template
      ? {
          ...record.draft,
          title: (template.draft ?? template).name,
          emailSubject: (template.draft ?? template).name,
          emailPreheader: "Template preview",
          body: (template.draft ?? template).body,
        }
      : {
          ...record.draft,
          ...(remote?.live && !remote.changesNotLive && postHref &&
              remoteSite?.state === "ready" && remoteSite.published && record.draft.publishOnWeb
            ? { publicHref: postHref }
            : {}),
        },
    library.authors,
  );
  const sourceDesign: NewsletterDesign = template
    ? (template.draft ?? template)
    : {
        name: article.templateName ?? "Newsletter",
        body: article.body,
        email:
          article.emailTemplate ?? articleEmailTemplate((workspace?.newsletter ?? initialNewsletter) as NewsletterData),
      };
  const email = postSections(sourceDesign.email);
  const design = { ...sourceDesign, email: template ? email : postHeaderLayout(email) };
  const documentKey = selectionKey(currentSelection);
  const act = (action: () => void) => {
    setMessage("");
    try {
      action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The change could not be saved.");
    }
  };
  function updateDesign(next: Partial<NewsletterDesign>) {
    changeContent((current) => {
      if (template) {
        const savedTemplate = current.templates?.find((item) => item.id === template.id) ?? template;
        const { name, body, email } = savedTemplate.draft ?? savedTemplate;
        return updateNewsletterTemplateDraft(current, template.id, { name, body, email, ...next });
      }
      const draft = current.records.find((item) => item.id === record.id)!.draft;
      let { body, email } = next;
      if (postHasFirstName(body ?? draft.body) && postHasFirstName(email ?? draft.emailTemplate)) {
        if (email) email = withoutPostFirstName(email);
        else if (body) body = withoutPostFirstName(body);
      }
      return updateArticleDraft(current, record.id, {
        ...draft,
        ...(body ? { body } : {}),
        ...(email ? { emailTemplate: email } : {}),
        ...(next.name !== undefined ? { templateName: next.name } : {}),
      });
    });
  }
  /** Saves first, and stays here when that doesn't work. */
  function leave(href: string) {
    void flushRemotePost().then((saved) => saved ? window.location.assign(href) : setLeaving(href));
  }
  const documentHref = (next: Selection) => next.kind === "post"
    ? postEditorHref(remote!.publicationId, next.id)
    : "/content?" + new URLSearchParams({ publication: remote!.publicationId, template: next.id });
  function choose(next: Selection) {
    if (remote) {
      if (selectionKey(next) !== selectionKey(currentSelection)) leave(documentHref(next));
      return;
    }
    changeContent((current) => ({
      ...current,
      activeNewsletter: selectionKey(next),
    }));
    setSelection(next);
    setView("email");
    setMessage("");
  }
  function remember(session: DocumentSessions) {
    setSessions((current) => ({ ...current, [documentKey]: session }));
  }
  function start(design: NewsletterDesign, id?: string) {
    const starter = { ...design, email: withoutPostEnvelope(design.email) };
    if (remote) {
      setMessage("");
      createRemotePost(starter, id)
        .then((postId) => leave(postEditorHref(remote.publicationId, postId)))
        .catch((error: Error) => setMessage(error.message));
      return;
    }
    act(() => {
      const record = newArticleRecord(crypto.randomUUID(), new Date().toISOString().slice(0, 10));
      record.draft.title = "Untitled newsletter";
      changeContent((current) => ({
        ...createPostFromTemplate(
          current,
          record,
          starter,
          id ? (saved.some((item) => item.id === id) ? id : `default:${id}`) : undefined,
        ),
        activeNewsletter: `post:${record.id}`,
      }));
      setSelection({ kind: "post", id: record.id });
      setView("email");
      setStartOpen(false);
    });
  }
  function edit(item: SavedNewsletterTemplate) {
    setStartOpen(false);
    if (saved.some((template) => template.id === item.id))
      act(() => choose({ kind: "template", id: item.id }));
    else
      setNameDialog({
        design: {
          name: `${item.name} copy`,
          body: item.body,
          email: item.email,
        },
        customize: true,
      });
  }
  function openPreview(kind: "web" | "email", value: NewsletterDesign, actions?: NewsletterPreviewActions) {
    setPreview({
      kind,
      article: {
        ...article, body: value.body, emailTemplate: value.email,
        ...(template && {
          emailSubject: value.email.root.props?.subject || value.name,
          emailPreheader: value.email.root.props?.preheader ?? "",
        }),
      },
      email: value.email,
      templatePreview: !!template,
      ...actions,
    });
  }
  function previewTemplate(value: NewsletterDesign, id: string) {
    const sample = id === logoipsumNewsletterTemplate.id ? logoipsumSampleIssue : undefined;
    setPreview({
      kind: "email",
      templatePreview: true,
      article: sample ?? {
        ...article,
        title: value.name,
        emailSubject: value.email.root.props?.subject || value.name,
        emailPreheader: value.email.root.props?.preheader ?? "",
        body: value.body,
      },
      email: value.email,
    });
  }

  function download() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(library, null, 2)], {
        type: "application/json",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "publinn-newsletters.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function primary(value: NewsletterDesign) {
    if ((template || article.sendEmail !== false) && !hasUnsubscribe(visibleEmailBlocks(value.email))) {
      setMessage("Add an Unsubscribe widget from Elements before continuing.");
      return;
    }
    // Publishing with leftover template text is allowed, but only on purpose.
    const publishes = !template && (!remote || (!!remote.postId && remote.canPublish));
    if (publishes) {
      const warning = publishWarning(
        { ...article, body: value.body, emailTemplate: value.email, ...postEmailFields({ ...article, emailTemplate: value.email }) },
      );
      if (warning) {
        setSampleWarning({ ...warning, proceed: () => publish(value) });
        return;
      }
    }
    publish(value);
  }
  function publish(value: NewsletterDesign) {
    act(() => {
      updateDesign(value);
      if (template) {
        changeContent((current) => saveNewsletterTemplate(current, template.id, value));
        setMessage("Template saved. Existing posts keep their own copies.");
      } else if (remote && !remote.postId) {
        setMessage("Open a post from your Posts list to publish it.");
      } else if (remote) {
        publishRemotePost()
          .then((result) =>
            setMessage(
              result === "review"
                ? "Sent for review. A Member can publish it."
                : (article.publishOnWeb === false ? "Changes published." : "Published on your website.") +
                    (article.sendEmail !== false && !remote.email ? " It isn’t emailed yet: use Send for that." : ""),
            ),
          )
          .catch((error: Error) => setMessage(error.message));
      } else {
        changeContent((current) => publishArticle(current, record.id, window.location.origin));
        setMessage(
          "Post published on this browser. Email delivery will be connected to the backend.",
        );
      }
    });
  }
  /** Opens the Send window: on the checks, on a test, or on the email the post already has. */
  function openDelivery(entry: DeliveryEntry, value: NewsletterDesign) {
    if (!remote?.postId || openingDelivery) return;
    const starts = entry === "review" && !remote.email;
    if (starts) {
      const warning = sendWarning(
        { ...article, body: value.body, emailTemplate: value.email, ...postEmailFields({ ...article, emailTemplate: value.email }) },
      );
      if (warning) {
        setSampleWarning({ ...warning, proceed: () => void loadDelivery(entry, value) });
        return;
      }
    }
    void loadDelivery(entry, value);
  }
  async function loadDelivery(entry: DeliveryEntry, value: NewsletterDesign) {
    const { publicationId, postId } = remote!;
    setOpeningDelivery(true);
    try {
      // Don't continue to delivery with a stale draft if the current design fails validation.
      if (state!.writable && (!remote!.email || remote!.email.state === "failed")) updateDesign(value);
      const [me, { sends }] = await Promise.all([
        api<Me>("/auth/me"),
        listEmailSends(publicationId, postId!),
      ]);
      setDelivery({
        entry,
        testAddress: me.email,
        ...(sends[0] && { status: toDeliveryStatus(sends[0]) }),
      });
      void refreshRemotePost();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The Send window couldn’t be opened. Try again.");
    } finally {
      setOpeningDelivery(false);
    }
  }
  const articlePatch = (patch: Partial<ArticleDocument>) =>
    act(() =>
      changeContent((current) =>
        updateArticleDraft(current, record.id, {
          ...current.records.find((item) => item.id === record.id)!.draft,
          ...patch,
        }),
      ),
    );
  if (!remote && !template && !library.records.length) {
    return (
      <main className={shell.recoveryScreen}>
        <h1>Local newsletter drafts</h1>
        <p>{state.error ?? "There are no newsletter drafts saved in this browser."}</p>
        {message && <p role="alert">{message}</p>}
        {state.writable && <button className={styles.startBlank} onClick={() => start(blankNewsletterDesign())}>＋ Start from scratch</button>}
        <Link href="/dashboard/posts">Publication posts</Link>
      </main>
    );
  }
  return (
    <>
      <NewsletterDocument
        key={documentKey}
        writable={state.writable && view === "email"}
        scope="layout"
        config={emailEditorConfig as Config}
        session={sessions[documentKey]?.layout ?? { data: design.email, ui: {} }}
        onChange={(data) => act(() => updateDesign({ email: data as NewsletterData }))}
      >
        <NewsletterSurface
          contentSession={sessions[documentKey]?.content ?? { data: design.body, ui: {} }}
          onBodyChange={(data) => act(() => updateDesign({ body: data as BodyData }))}
          view={view}
          webLayout={webLayout}
          design={design}
          article={article}
          authors={library.authors ?? []}
          postCategories={state.postCategories}
          onSaveAuthor={(profile) =>
            remote
              ? saveRemoteAuthor(profile)
              : changeContent((current) => saveAuthorProfile(current, profile))
          }
          template={template}
          remote={remote}
          recordPublished={!!record.published}
          publishedSlug={record.published?.slug}
          records={pickerRecords}
          templates={saved}
          selected={currentSelection}
          saveLabel={state.status}
          saving={state.saving}
          error={state.error ?? (remote ? undefined : workspaceState?.error)}
          conflict={state.conflict}
          onLeave={leave}
          onKeepCopy={() => void saveConflictCopy().then((copy) => window.location.assign(documentHref(copy)), () => {})}
          message={message}
          writable={state.writable}
          onDesign={(value) => act(() => updateDesign(value))}
          onArticle={articlePatch}
          onChoose={(next) => act(() => choose(next))}
          onStart={() => setStartOpen(true)}
          onUse={start}
          onEdit={edit}
          onPreview={openPreview}
          onTemplatePreview={previewTemplate}
          onSaveAs={(value) =>
            setNameDialog({
              design: {
                ...value,
                name: template ? `${value.name} copy` : article.title,
                email: withoutPostEnvelope(value.email),
              },
              customize: false,
            })
          }
          onPrimary={primary}
          onDownload={download}
          onRemember={remember}
          onView={setView}
          delivery={delivery}
          openingDelivery={openingDelivery}
          onDelivery={openDelivery}
          onDeliveryClose={() => setDelivery(null)}
          goTo={goTo}
          onWent={() => setGoTo(null)}
        />
      </NewsletterDocument>
      {leaving && unsaved && (
        <UnsavedChangesDialog
          problem={state.error ?? "Saving your latest changes…"}
          conflict={state.conflict}
          onSave={() => state.conflict
            ? saveConflictCopy().then(() => window.location.assign(leaving), () => {})
            : flushRemotePost()}
          onLeave={() => leaveWithoutSaving(leaving)}
          onClose={() => setLeaving("")}
        />
      )}
      {sampleWarning && (
        <SampleContentDialog
          items={sampleWarning.items}
          emails={sampleWarning.emails}
          onGoTo={(target) => {
            setSampleWarning(null);
            setGoTo(target);
          }}
          onContinue={() => {
            setSampleWarning(null);
            sampleWarning.proceed();
          }}
          onClose={() => setSampleWarning(null)}
        />
      )}
      {startOpen && (remote?.postId ? (
        <PostComposerDialog publicationId={remote.publicationId} publicationName={remote.publicationName}
          close={() => setStartOpen(false)} />
      ) : (
        <NewsletterStartDialog
          templates={saved}
          disabled={!state.writable}
          onUse={start}
          onEdit={edit}
          onClose={() => setStartOpen(false)}
          onPreview={previewTemplate}
        />
      ))}
      {nameDialog && (
        <TemplateNameDialog
          initialName={nameDialog.design.name}
          onClose={() => setNameDialog(null)}
          onSave={(name) => {
            const value = { ...nameDialog.design, name };
            if (remote) {
              createRemoteTemplate(value)
                .then((id) => {
                  changeContent((current) => ({ ...current, activeNewsletter: `template:${id}` }));
                  setSelection({ kind: "template", id });
                  setView("email");
                  setNameDialog(null);
                  setMessage("Saved to My templates.");
                })
                .catch((error: Error) => setMessage(error.message));
              return;
            }
            const id = crypto.randomUUID();
            changeContent((current) => ({
              ...saveNewsletterTemplate(current, id, value),
              activeNewsletter: `template:${id}`,
            }));
            setSelection({ kind: "template", id });
            setView("email");
            setNameDialog(null);
            setMessage("Saved to My templates.");
          }}
        />
      )}
      {preview?.kind === "email" && (
        <EmailPreview
          data={preview.email}
          article={preview.article}
          templatePreview={preview.templatePreview}
          showFirstNameSample={!preview.templatePreview}
          publication={remote?.emailPublication}
          linkUrl={preview.templatePreview || record.draft.publishOnWeb === false ? siteHref : postHref}
          onClose={() => setPreview(null)}
          onFixHeader={preview.onFixHeader}
          onSendTest={preview.onSendTest}
        />
      )}
      {preview?.kind === "web" && (
        <WebsitePreview
          data={articleLayout}
          articleTemplate={articleLayout}
          article={preview.article}
          publicationPosts={remotePreviewPosts}
          parts={articleWebsite?.parts ?? { header: { root: {}, content: [] }, footer: { root: {}, content: [] } }}
          pages={articleWebsite?.pages ?? []}
          articleOnly={!canEditWebsite}
          onClose={() => setPreview(null)}
        />
      )}
    </>
  );
}

type PostEditorProps = {
  webLayout: WebArticleLayout;
  authors: AuthorProfile[];
  postCategories?: CategoryDirectory;
  onSaveAuthor: (profile: AuthorProfile) => void | Promise<void>;
  template?: SavedNewsletterTemplate;
  /** Set when the post comes from the API. */
  remote?: RemotePost;
  recordPublished: boolean;
  publishedSlug?: string;
  records: { id: string; name: string; published: boolean }[];
  templates: SavedNewsletterTemplate[];
  selected: Selection;
  onDesign: (design: NewsletterDesign) => void;
  onArticle: (patch: Partial<ArticleDocument>) => void;
  onChoose: (selection: Selection) => void;
  /** Leaves for another page once everything is saved. */
  onLeave: (href: string) => void;
  /** Someone else saved first: these changes can only be kept as a copy. */
  conflict?: boolean;
  onKeepCopy: () => void;
  onStart: () => void;
  onUse: (design: NewsletterDesign, id?: string) => void;
  onEdit: (template: SavedNewsletterTemplate) => void;
  onTemplatePreview: (design: NewsletterDesign, id: string) => void;
  onSaveAs: (design: NewsletterDesign) => void;
  onDownload: () => void;
  onRemember: (sessions: DocumentSessions) => void;
  onView: (view: PostView) => void;
  delivery: Delivery | null;
  openingDelivery: boolean;
  onDelivery: (entry: DeliveryEntry, design: NewsletterDesign) => void;
  onDeliveryClose: () => void;
  /** A field or block to select, from the sample content warning. */
  goTo: SampleTarget | null;
  onWent: () => void;
};
/** What the email-only builder is called, for the welcome email or an email of an automation. */
type WelcomeLabels = {
  back: string;
  trail: [string, string];
  start: string;
  save: string;
  name: string;
};
type WelcomeMode = {
  labels: WelcomeLabels;
  /** Shown in place of the document list, to go to another email. */
  picker?: ReactNode;
  publicationId: string;
  siteOrigin: string;
  publication: EmailFooterPublication;
  href: string;
  saving: boolean;
  canLeave: () => boolean;
};
type DeliveryEntry = "review" | "test";
/** The open Send window, with what it needs from the API. */
type Delivery = {
  entry: DeliveryEntry;
  testAddress: string;
  /** The email this post already has. */
  status?: EmailDeliveryStatus;
};
type NewsletterPreviewActions = { onFixHeader?: () => void; onSendTest?: () => void };
type InterfaceProps = {
  view: PostView;
  design: NewsletterDesign;
  article: ArticleDocument;
  saveLabel: string;
  saving?: boolean;
  error?: string;
  message: string;
  writable: boolean;
  onPreview: (kind: "web" | "email", design: NewsletterDesign, actions?: NewsletterPreviewActions) => void;
  onPrimary: (design: NewsletterDesign) => void;
} & ({ welcome?: never } & PostEditorProps | { welcome: WelcomeMode } & Partial<PostEditorProps>);

export function WelcomeEmailEditor({ publicationId, starter }: { publicationId: string; starter?: string }) {
  const path = "/publications/" + publicationId;
  const href = welcomeEmailSettingsHref(publicationId);
  const [loaded, setLoaded] = useState<{ publication: ApiPublication; settings: WelcomeSettings }>();
  const [error, setError] = useState("");
  const revision = useRef<number>(undefined);
  useEffect(() => {
    let active = true;
    Promise.all([api<ApiPublication>(path), api<WelcomeSettings>(path + "/welcome-email/design")])
      .then(([publication, settings]) => {
        if (!active) return;
        setLoaded({ publication, settings });
      })
      .catch((problem: Error) => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, [path]);
  const design = useMemo(
    () => loaded ? openWelcomeDesign(loaded.settings, loaded.publication.name, starter) : null,
    [loaded, starter],
  );

  if (error) return (
    <main className={shell.recoveryScreen}>
      <h1>Welcome email couldn’t be opened</h1>
      <p role="alert">{error}</p>
      <Link href={href}>Back to welcome email settings</Link>
    </main>
  );
  if (!loaded) return <EditorLoading />;
  if (!design) return (
    <main className={shell.recoveryScreen}>
      <h1>Choose a welcome email template</h1>
      <Link href={href}>View welcome email templates</Link>
    </main>
  );
  return (
    <WelcomeWorkspace href={href} design={design} publication={loaded.publication} labels={welcomeLabels}
      save={async (value) => {
        const result = await api<WelcomeSettings>(path + "/welcome-email/design", {
          method: "PUT",
          body: { revision: revision.current ?? loaded.settings.revision, design: { ...value, starter: design.starter } },
        });
        revision.current = result.revision;
      }} />
  );
}
const welcomeLabels: WelcomeLabels = {
  back: "Back to welcome email settings", trail: ["Settings", "Welcome email"], start: "Start your welcome email",
  save: "Save welcome email", name: "Welcome email",
};

export function WelcomeWorkspace({ href, publication, design, labels, picker, save: saveDesign }: {
  href: string;
  publication: ApiPublication;
  design: NewsletterDesign;
  labels: WelcomeLabels;
  picker?: (canLeave: () => boolean) => ReactNode;
  save: (design: NewsletterDesign) => Promise<void>;
}) {
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<NewsletterDesign & { onFixHeader?: () => void }>();
  const edits = useRef(0);
  const [article] = useState(() => newArticleRecord("welcome-draft", "").draft);
  const emailPublication = {
    name: publication.name,
    logoUrl: publication.logoUrl,
    mailingAddress: publication.mailingAddress,
  };
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function markEdited() {
    edits.current++;
    setDirty(true);
    setSaved(false);
  }
  async function save(value: NewsletterDesign) {
    if (saving) return;
    const savingEdit = edits.current;
    setSaving(true);
    setError("");
    try {
      await saveDesign(value);
      if (savingEdit === edits.current) {
        setDirty(false);
        setSaved(true);
      }
    } catch (problem) {
      setError(problem instanceof ApiError
        ? problem.fieldErrors[0]?.message ?? problem.message
        : problem instanceof Error ? problem.message : "Couldn’t save the email.");
    } finally {
      setSaving(false);
    }
  }

  const canLeave = () => !saving && (!dirty || window.confirm("Leave without saving changes to this email?"));
  return (
    <>
      <NewsletterDocument scope="layout" config={emailEditorConfig as Config}
        session={{ data: design.email, ui: {} }} writable onChange={markEdited}>
        <NewsletterSurface
          welcome={{
            publicationId: publication.id,
            siteOrigin: siteUrl(publication.slug),
            publication: emailPublication,
            href,
            saving,
            canLeave,
            labels,
            picker: picker?.(canLeave),
          }}
          contentSession={{ data: design.body, ui: {} }}
          onBodyChange={markEdited}
          view="email"
          design={design}
          article={article}
          saveLabel={saving ? "Saving…" : saved ? labels.name + " saved" : dirty ? "Unsaved changes" : labels.name}
          error={error}
          message={saved ? labels.name + " saved." : ""}
          writable
          onPreview={(_, value, actions) => setPreview({ ...value, onFixHeader: actions?.onFixHeader })}
          onPrimary={(value) => void save(value)}
        />
      </NewsletterDocument>
      {preview && <EmailPreview data={preview.email} welcomeBody={preview.body}
        publication={emailPublication} linkUrl={siteUrl(publication.slug)} onClose={() => setPreview(undefined)} onFixHeader={preview.onFixHeader} />}
    </>
  );
}

type LayoutControls = {
  api: PuckApi;
  drag: ReturnType<typeof useLayerDrag>;
  canvasOutlet: React.ReactElement;
  bodyHost: HTMLDivElement | null;
  scope: EditorScope;
  onScope: (scope: EditorScope) => void;
  headerField: ArticleHeaderField | null;
  onHeaderField: (field: ArticleHeaderField | null) => void;
};

function NewsletterSurface({
  contentSession,
  onBodyChange,
  ...props
}: InterfaceProps & {
  contentSession: EditorSession;
  onBodyChange: (data: Data) => void;
}) {
  const api = useNewsletterPuck((state) => state);
  const drag = useLayerDrag();
  const [scope, setScope] = useState<EditorScope>("content");
  const [headerField, setHeaderField] = useState<ArticleHeaderField | null>(null);
  const [canvas, mountCanvas] = useState<HTMLDivElement | null>(null);
  const { target: bodyHost, attach } = useArticleBodyHost();
  const email = api.appState.data as NewsletterData;
  const marker = emailArticleSections(email).body;
  const header = emailArticleHeader(email, !!props.welcome);
  const publication = props.welcome?.publication ?? props.remote?.emailPublication;
  const footer = publication ? {
    publication,
    copy: new Map(email.content.flatMap((block) => block.type === "EmailFooter"
      ? [[block.props.id, String(block.props.text)] as const] : [])),
  } : null;
  const mount = <div ref={attach} />;
  const origin = props.welcome?.siteOrigin ?? (props.remote?.publicationSlug ? siteUrl(props.remote.publicationSlug) : undefined);
  const usedFonts = useMemo(() => fontsInDocument([email, contentSession.data]), [email, contentSession.data]);
  const firstNameEnabled = props.view === "email" && !props.template && !props.welcome;
  const firstNameAdded = firstNameEnabled && postHasFirstName(props.design.body, email);
  return (
    <PublicationEditorMediaProvider publicationId={props.welcome?.publicationId ?? props.remote?.publicationId}>
      <UsedFontsContext.Provider value={usedFonts}>
      <LinkSiteContext.Provider value={{ origin, pages: props.webLayout?.environment.pages, email: props.view === "email" }}>
      <PostFirstNameContext.Provider value={{ enabled: firstNameEnabled, added: firstNameAdded }}>
      <NewsletterDocument
        scope="content"
        config={bodyConfig as Config}
        session={contentSession}
        onChange={onBodyChange}
        writable={props.writable}
      >
        <NewsletterInterface {...props} layoutEditor={{
          api, drag, canvasOutlet: <div ref={mountCanvas} />, bodyHost, scope, onScope: setScope,
          headerField, onHeaderField: setHeaderField,
        }} />
      </NewsletterDocument>
      {props.view === "email" && canvas && createPortal(
        <div
          data-editor-drag-scope="layout"
          onPointerDownCapture={(event) => {
            if (event.target instanceof Element && pressesEmailLayout(event.target, event.currentTarget, scope)) {
              const key = event.target.closest<HTMLElement>("[data-email-header-field]")?.dataset.emailHeaderField;
              setHeaderField(ARTICLE_HEADER_FIELDS.find((field) => field.key === key)?.key ?? null);
              setScope("layout");
            }
          }}
        >
          <EmailArticleContext.Provider value={props.article}>
            <ArticleHeaderContext.Provider value={header}>
              <EmailBodyMountContext.Provider value={marker ? { id: marker.props.id, mount } : null}>
                <EmailFooterContext.Provider value={footer}>
                  <Puck.Preview />
                </EmailFooterContext.Provider>
              </EmailBodyMountContext.Provider>
            </ArticleHeaderContext.Provider>
          </EmailArticleContext.Provider>
          {!marker && mount}
        </div>,
        canvas,
      )}
      </PostFirstNameContext.Provider>
      </LinkSiteContext.Provider>
      </UsedFontsContext.Provider>
    </PublicationEditorMediaProvider>
  );
}

function EmailLayerSection({
  title, icon, item, active, onSelect, children, hasChildren, initiallyOpen = false, drag, bodyDrop, bodyDrag,
}: {
  title: string;
  icon: IconName;
  item?: ComponentData;
  active: boolean;
  onSelect: () => void;
  children?: React.ReactNode;
  hasChildren: boolean;
  initiallyOpen?: boolean;
  drag: LayoutControls["drag"];
  bodyDrop?: number;
  bodyDrag?: LayoutControls["drag"];
}) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <li>
      <LayerRow
        id={item?.props.id}
        name={title}
        kind={icon}
        selected={active}
        open={open}
        onSelect={onSelect}
        onToggle={hasChildren ? () => setOpen(!open) : undefined}
        drag={drag}
        dropTarget={bodyDrop === undefined || !bodyDrag?.dragging ? undefined : {
          scope: "content", zone: "root:default-zone", index: bodyDrop, key: "email-body:inside",
          active: bodyDrag.target === "email-body:inside",
        }}
      />
      {hasChildren && open && children}
    </li>
  );
}

function revealBlock(id: string) {
  // Once the selection, and any view it opened, have rendered.
  setTimeout(() => showCanvasBlock(document, id), 100);
}

function NewsletterInterface(props: InterfaceProps & { layoutEditor: LayoutControls }) {
  const bodyApi = useNewsletterPuck((state) => state);
  const bodyDrag = useLayerDrag();
  const canvasViewport = useRef<HTMLDivElement>(null);
  const emailApi = props.layoutEditor.api;
  const firstNameDocument = useRef<EditorScope | null>(null);
  useLayoutEffect(() => {
    if (props.template || props.welcome) return;
    const inBody = postHasFirstName(bodyApi.appState.data);
    const inEmail = postHasFirstName(emailApi.appState.data);
    if (inBody && inEmail) {
      // The two editors have independent histories. Keep the field that existed before undo restored a second one.
      const other = firstNameDocument.current === "layout" ? bodyApi : emailApi;
      other.dispatch({ type: "set", state: { data: withoutPostFirstName(other.appState.data) }, recordHistory: false });
    } else {
      firstNameDocument.current = inBody ? "content" : inEmail ? "layout" : null;
    }
  }, [bodyApi, emailApi, props.template, props.welcome]);
  const web = props.view === "web";
  const postEmail = !web && !props.welcome && !props.template;
  const layout = !web && props.layoutEditor.scope === "layout";
  const api = layout ? emailApi : bodyApi;
  const { appState, selectedItem, dispatch, getSelectorForId, getItemById, history } = api;
  useEffect(() => {
    const inactive = layout ? bodyApi.dispatch : emailApi.dispatch;
    inactive({ type: "setUi", ui: { itemSelector: null, field: { focus: null } } });
  }, [layout, bodyApi.dispatch, emailApi.dispatch]);
  const moveHistory = useCallback((direction: "back" | "forward", retainTextFocus = false) => {
    const active = document.activeElement;
    const focus = appState.ui.field.focus;
    history[direction]();
    if (!retainTextFocus || !focus || !active?.matches(".ProseMirror[contenteditable=true]")) return;

    // Puck clears field focus on history navigation. Keep accepting edits when
    // the same rich-text surface still has browser focus after the change.
    requestAnimationFrame(() => {
      if (document.activeElement === active)
        dispatch({ type: "setUi", ui: { field: { focus } }, recordHistory: false });
    });
  }, [appState.ui.field.focus, dispatch, history]);
  useEffect(() => {
    function handleHistory(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.getModifierState("AltGraph")) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      // There are two Puck documents. Route shortcuts through the active editor.
      event.stopImmediatePropagation();
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select")) return;
      event.preventDefault();
      if (!props.writable) return;
      moveHistory(event.shiftKey || key === "y" ? "forward" : "back", true);
    }
    window.addEventListener("keydown", handleHistory, true);
    return () => window.removeEventListener("keydown", handleHistory, true);
  }, [moveHistory, props.writable]);
  const [tab, setTab] = useState<EditorTab>("pages");
  const [fullTemplates, setFullTemplates] = useState(false);
  const [sectionFilter, setSectionFilter] = useState<EmailSectionFilter>("All");
  const [sectionToSave, setSectionToSave] = useState<ReusableEmailSection>();
  const [lastSavedSection, setLastSavedSection] = useState<{ revision: number; name: string }>();
  const [inboxOpen, setInboxOpen] = useState(false);
  const [mastheadFocus, setMastheadFocus] = useState<{ panel: MastheadPanel }>();
  const [mastheadInspector, setMastheadInspector] = useState<{ id: string; panel: "design" | "block" }>();
  const panels = useEditorPanels();
  const [canvasDevice, setCanvasDevice] = useState<ColumnDevice>("desktop");
  const phone = canvasDevice === "mobile";
  const [zoom, setZoom] = useState("100%");
  const [column, setColumn] = useState<ColumnSlot>("left");
  const managedPost = props.remote?.postId && props.remote.canPublish && !props.template ? props.remote : undefined;
  // A post that has an email still needs the segment names, to say who that email is for.
  const audience = useCampaignAudience(managedPost?.publicationId,
    managedPost && (managedPost.email || postDestination(props.article) !== "web") ? managedPost.campaignAudience : null, saveRemoteCampaignAudience,
    managedPost?.canManageSegments);
  const pending = useRef<{ id: string; scope: EditorScope } | null>(null);
  const templateList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    templateList.current
      ?.querySelector<HTMLElement>('[data-active="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [props.template?.id]);
  const layoutBlocks = props.welcome ? NEWSLETTER_BLOCKS : POST_LAYOUT_BLOCKS;
  const blocks = layout ? layoutBlocks : BODY_BLOCKS;
  const current: NewsletterDesign = {
    name: props.design.name,
    email: emailApi.appState.data as NewsletterData,
    body: bodyApi.appState.data as BodyData,
  };
  const emailRoot = current.email.root.props;
  const appearance = useMemo(() => readEmailAppearance(emailRoot?.emailAppearance) ?? defaultEmailPalette(current.email, current.body),
    [emailRoot?.emailAppearance, current.email, current.body]);
  const sections = emailArticleSections(current.email);
  const hasBodyMarker = !!sections.body;
  const bodyIndex = sections.body ? current.email.content.indexOf(sections.body) :
    sections.footer ? current.email.content.indexOf(sections.footer) : current.email.content.length;
  const extra = (item: ComponentData) =>
    item !== sections.header && item !== sections.body && item !== sections.footer;
  const openingBlocks = current.email.content.slice(0, bodyIndex).filter(extra);
  const openingBodyLayers = props.welcome ? openingBlocks : [];
  const footerLayers = current.email.content.slice(bodyIndex).filter(extra);
  const footerSocial = sections.footer?.props.social ?? [];
  const { styles: headerStyles, image: headerImage } = emailArticleHeader(current.email, !!props.welcome);
  const primaryHeader = !!props.welcome && layout && (selectedItem
    ? selectedItem.props.id === sections.header?.props.id
    : props.layoutEditor.headerField === "cover");
  const inspectedHeader = primaryHeader ? { key: "cover" as const, label: "Email header" } : undefined;
  const headerSection = postEmail ? postHeaderSection(current.email) : undefined;
  const headerId = headerSection?.props.id;
  const headerVisible = !!headerSection && emailRoot?.showHeader !== false;
  const openingBanner = !web && !props.welcome && (!postEmail || headerVisible) ? emailHeaderBanner(current.email) : undefined;
  const selectedId = selectedItem?.props.id;
  const selectedBanner = layout && selectedId && selectedItem?.type === "EmailImage"
    ? selectedItem as Extract<NewsletterData["content"][number], { type: "EmailImage" }> : undefined;
  const selectedHeader = layout && headerVisible && selectsPostHeader(current.email, selectedId) ? headerSection : undefined;
  const mastheadTarget = primaryHeader ? sections.header :
    selectedBanner?.props.masthead ? selectedBanner :
    layout && selectedId && (selectedId === openingBanner?.banner.props.id || selectedId === openingBanner?.parentId)
      ? openingBanner?.banner : undefined;
  const mastheadPhoto = mastheadTarget?.type === "EmailImage"
    ? { src: mastheadTarget.props.src, alt: mastheadTarget.props.style.alt ?? "" }
    : headerImage ?? { src: "", alt: "" };
  const mastheadValue = readEmailMasthead(mastheadTarget?.props.masthead) ?? existingEmailMasthead;
  const showMasthead = mastheadTarget && (postEmail || (mastheadInspector?.id === mastheadTarget.props.id
    ? mastheadInspector.panel === "design"
    : primaryHeader || !selectedBanner || !!selectedBanner.props.masthead));
  const needsUnsubscribe = !props.welcome && (props.template || props.article.sendEmail !== false)
    && !hasUnsubscribe(visibleEmailBlocks(current.email));
  function focusEditor(scope: EditorScope) {
    props.layoutEditor.onHeaderField(null);
    props.layoutEditor.onScope(scope);
  }
  function togglePostHeader(visible: boolean, select = false) {
    if (!props.writable || !postEmail) return;
    if (visible && !headerSection && !emailApi.getPermissions({ type: "EmailSection" }).insert) return;
    const data = setPostHeaderVisible(current.email, visible);
    const index = data.content.findIndex((item) => item.props.id === data.root.props?.headerSectionId);
    focusEditor("layout");
    setMastheadFocus(undefined);
    setMastheadInspector(undefined);
    emailApi.dispatch({ type: "set", state: {
      data,
      ui: { ...emailApi.appState.ui, field: { focus: null },
        itemSelector: select && index >= 0 ? { zone: ROOT_ZONE, index } : null },
    }, recordHistory: true });
  }
  function openEmailHeader(panel?: MastheadPanel, id?: string) {
    if (web) return;
    if (postEmail && !headerVisible) {
      togglePostHeader(true, true);
      return;
    }
    const target = id ?? (props.welcome ? sections.header?.props.id :
      postEmail && (!panel || !openingBanner) ? headerId : openingBanner?.banner.props.id);
    if (!target && (!props.writable || props.welcome || !emailApi.getPermissions({ type: "EmailImage" }).insert)) return;
    focusEditor("layout");
    const imageId = target === headerId ? openingBanner?.banner.props.id : target;
    if (!postEmail) setMastheadInspector(imageId ? { id: imageId, panel: "design" } : undefined);
    setMastheadFocus(postEmail && target === headerId ? { panel: "header" } : panel ? { panel } : undefined);
    if (target) {
      emailApi.dispatch({ type: "setUi", ui: { itemSelector: emailApi.getSelectorForId(target), field: { focus: null } }, recordHistory: false });
      revealBlock(target);
      return;
    }
    const photo = MASTHEAD_PHOTOS[0];
    const header = banner(crypto.randomUUID(), photo.src, photo.alt, { paddingTop: 16, paddingLeft: 18, paddingRight: 18 });
    const { data, ui } = emailApi.appState;
    emailApi.dispatch({ type: "set", state: {
      data: { ...data, content: [{ ...header, props: { ...header.props, name: "Header", masthead: defaultEmailMasthead } }, ...data.content] },
      ui: { ...ui, itemSelector: { zone: ROOT_ZONE, index: 0 }, field: { focus: null } },
    }, recordHistory: true });
  }
  function updateHeaderBox(id: string, key: "style" | "bannerStyle", patch: Partial<BlockStyle>) {
    const item = emailApi.getItemById(id);
    const selector = emailApi.getSelectorForId(id);
    if (!props.writable || !item || !selector || !emailApi.getPermissions({ item }).edit) return;
    emailApi.dispatch({
      type: "replace", destinationZone: selector.zone, destinationIndex: selector.index,
      data: { ...item, props: { ...item.props, [key]: { ...item.props[key], ...patch } } },
    });
  }
  const headerControls = selectedHeader && {
    value: normalizedEmailStyle(selectedHeader.props.style),
    onChange: (patch: Partial<BlockStyle>) => updateHeaderBox(selectedHeader.props.id, "style", patch),
  };
  const backgroundControls = postEmail && mastheadTarget?.type === "EmailImage" ? {
    value: emailBannerStyle(mastheadTarget.props.style, mastheadTarget.props.bannerStyle, isPlainMasthead(mastheadValue)),
    onChange: (patch: Partial<BlockStyle>) => updateHeaderBox(mastheadTarget.props.id, "bannerStyle", patch),
  } : undefined;
  function updateMasthead(patch: Partial<EmailMasthead>, photo?: EmailHeaderImage) {
    if (!props.writable || !mastheadTarget) return;
    const id = mastheadTarget.props.id;
    const selector = emailApi.getSelectorForId(id);
    const item = emailApi.getItemById(id);
    if (!selector || !item) return;
    const masthead = { ...mastheadValue, ...patch };
    if (photo && mastheadTarget.type === "EmailHeader") {
      const data = emailApi.appState.data as NewsletterData;
      const next: NewsletterData = {
        ...data,
        root: { ...data.root, props: { subject: "", preheader: "", ...data.root.props, articleHeaderImage: photo } },
        content: data.content.map((block) => block.type === "EmailHeader" && block.props.id === id
          ? { ...block, props: { ...block.props, masthead } } : block),
      };
      emailApi.dispatch({ type: "set", state: { data: next }, recordHistory: true });
      return;
    }
    emailApi.dispatch({ type: "replace", destinationZone: selector.zone, destinationIndex: selector.index,
      data: { ...item, props: { ...item.props, masthead, ...(photo && headerPhotoPatch(item.props, photo)) } } });
  }
  function focusOnDrag(drag: LayoutControls["drag"], scope: EditorScope): LayoutControls["drag"] {
    if (!drag) return null;
    return {
      ...drag,
      begin(event, source, label, options) {
        focusEditor(scope);
        drag.begin(event, source, label, options);
      },
    };
  }
  const contentDrag = focusOnDrag(bodyDrag, "content");
  const emailDrag = focusOnDrag(props.layoutEditor.drag, "layout");
  const activeDrag = layout ? emailDrag : contentDrag;
  const useCommonElements = !web && !props.welcome;
  const paletteDrag = useCommonElements && bodyDrag && emailDrag ? {
    ...bodyDrag,
    begin(...args: Parameters<typeof bodyDrag.begin>) {
      const [event, source, label] = args;
      const emailType = "type" in source && commonPostElements[source.type];
      bodyDrag.begin(event, source, label, {
        onDrop: () => focusEditor("content"),
        alternate: emailType ? {
          type: emailType,
          destination: emailDrag.destination,
          onDrop: () => focusEditor("layout"),
        } : undefined,
      });
    },
  } : contentDrag;
  const emailGroup = web ? undefined : {
    title: props.welcome ? "Email layout blocks" : "Email layout",
    blocks: layoutBlocks.filter((block) =>
      !(hasBodyMarker && block.type === "EmailArticleBody") &&
      !(props.welcome && sections.header && block.type === "EmailHeader") &&
      !(useCommonElements && commonEmailTypes.has(block.type)),
    ),
    drag: emailDrag,
    commonTypes: useCommonElements ? commonTypes : undefined,
  };
  const selector = selectedItem ? getSelectorForId(selectedItem.props.id) : undefined;
  const canSaveSection = layout && !props.welcome && props.writable && (!props.remote || props.remote.canEditTemplates);
  const selectedSectionBlock = canSaveSection && selector?.zone === ROOT_ZONE ? current.email.content[selector.index] : undefined;
  const reusableSection = selectedSectionBlock ? reusableEmailSection(selectedSectionBlock) : undefined;
  const reuseAction = reusableSection && <SaveEmailSectionAction onClick={() => setSectionToSave(reusableSection)} />;
  const siblings = selector ? editorSlotContent(appState.data, selector.zone, getItemById) : [];
  const title = props.welcome || props.template ? current.name : props.article.title;
  const leave = (action: () => void) => {
    props.onDesign?.(current);
    props.onRemember?.({
      content: captureEditorSession(bodyApi),
      layout: captureEditorSession(emailApi),
    });
    action();
  };
  const chooseDocument = (next: Selection) =>
    leave(() => {
      props.onChoose?.(next);
    });
  useEffect(() => {
    if (!pending.current) return;
    const target = pending.current.scope === "layout" ? emailApi : bodyApi;
    const item = target.getSelectorForId(pending.current.id);
    if (item) {
      target.dispatch({ type: "setUi", ui: { itemSelector: item } });
      pending.current = null;
    }
  }, [bodyApi, emailApi]);
  function replace(patch: Record<string, unknown>) {
    if (!props.writable) return;
    if (!selectedItem || !selector) return;
    dispatch({
      type: "replace",
      destinationZone: selector.zone,
      destinationIndex: selector.index,
      data: { ...selectedItem, props: { ...selectedItem.props, ...patch } },
    });
  }
  function insert(type: string, append = false, intoStory = false) {
    props.layoutEditor.onHeaderField(null);
    if (!intoStory && useCommonElements && layout && selectedItem && selectedItem.type !== "EmailArticleBody") {
      type = commonPostElements[type] ?? type;
    }
    const inEmailLayout = layoutBlocks.some((block) => block.type === type);
    if (!props.writable || (inEmailLayout && web)) return;
    const { appState, selectedItem: targetItem, dispatch, getSelectorForId, config } = inEmailLayout ? emailApi : bodyApi;
    const selector = targetItem ? getSelectorForId(targetItem.props.id) : undefined;
    const scope = inEmailLayout ? "layout" : "content";
    props.layoutEditor.onScope(scope);
    let zone = ROOT_ZONE;
    let index = appState.data.content.length;
    if (inEmailLayout && type !== "EmailFooter") {
      const footer = appState.data.content.findIndex((item) => item.type === "EmailFooter");
      if (footer >= 0) index = footer;
    }
    if (!props.welcome && inEmailLayout && (append || !selector) && type !== "EmailSection") {
      const beforeStory = Object.hasOwn(postWidgets, type);
      const sections = beforeStory
        ? appState.data.content.slice(0, bodyIndex).reverse()
        : appState.data.content.slice(bodyIndex + 1);
      const section = sections.find((item) => item.type === "EmailSection" && (headerVisible || item.props.id !== headerId));
      if (section && Array.isArray(section.props.content)) {
        zone = section.props.id + ":content";
        index = section.props.content.length;
      } else if (beforeStory) index = bodyIndex;
    } else if (append || type === "EmailSection") {
      if (!append && selector?.zone === zone) index = selector.index + 1;
    } else if (targetItem && ["EmailSection", "EmailContainer"].includes(targetItem.type) && EMAIL_SECTION_TYPES.includes(type)) {
      zone = `${targetItem.props.id}:content`;
      index = targetItem.props.content.length;
    } else if (targetItem?.type === "BodyContainer") {
      zone = `${targetItem.props.id}:content`;
      index = targetItem.props.content.length;
    } else if (targetItem?.type === "EmailFooter" && type === "EmailSocialLinks") {
      zone = `${targetItem.props.id}:social`;
      index = targetItem.props.social?.length ?? 0;
    } else if (
      targetItem &&
      (targetItem.type === "BodyColumns" ||
        (targetItem.type === "EmailColumns" && EMAIL_COLUMN_TYPES.includes(type)))
    ) {
      const slots = newsletterColumnSlots(targetItem.props);
      const slot = slots.includes(column) ? column : slots[0];
      zone = `${targetItem.props.id}:${slot}`;
      index = targetItem.props[slot]?.length ?? 0;
    } else if (selector) {
      let sibling = selector;
      while (true) {
        const gap = sibling.index + 1;
        if (planElementDrop(appState.data, config, type, sibling.zone, gap)) {
          zone = sibling.zone;
          index = gap;
          break;
        }
        const parent = getSelectorForId(sibling.zone.slice(0, sibling.zone.lastIndexOf(":")));
        if (!parent) break;
        sibling = parent;
      }
    }
    const id = crypto.randomUUID();
    pending.current = { id, scope };
    dispatch({
      type: "insert",
      componentType: type,
      destinationZone: zone,
      destinationIndex: index,
      id,
    });
  }
  function addSection(preset: NewsletterSectionTemplate, position?: number) {
    if (!props.writable || web || props.welcome || !emailApi.getPermissions({ type: "EmailSection" }).insert) return;
    const { data, ui } = emailApi.appState;
    const selected = emailApi.selectedItem && emailApi.getSelectorForId(emailApi.selectedItem.props.id);
    const fallback = preset.category === "Footer" ? data.content.length : bodyIndex;
    const addsHeader = postEmail && !headerSection && preset.category === "Header";
    const index = addsHeader ? 0 : position ?? (selected?.zone === ROOT_ZONE ? selected.index + 1 : fallback);
    let next = insertNewsletterSection(data as NewsletterData, preset, index);
    const section = next.content[index];
    if (addsHeader && section.type === "EmailSection") {
      const image = section.props.content.find((item) => item.type === "EmailImage");
      next = setPostHeaderVisible(bindPostHeader(next, section, image?.props.id), true);
    }
    focusEditor("layout");
    emailApi.dispatch({
      type: "set",
      state: {
        data: next,
        ui: { ...ui, isDragging: false, itemSelector: { zone: ROOT_ZONE, index }, field: { focus: null } },
      },
      recordHistory: true,
    });
  }
  function showPanel(next: EditorTab) {
    setTab(next);
    panels.setSide(true);
    if (next === "templates") setFullTemplates(false);
  }
  async function saveReusableSection(snapshot: SavedEmailSection) {
    const saved = await saveEmailSection(snapshot, props.remote?.publicationId);
    setLastSavedSection((previous) => ({ revision: (previous?.revision ?? 0) + 1, name: saved.name }));
    setSectionToSave(undefined);
    setSectionFilter("Saved");
    showPanel("templates");
  }
  function clearSelection() {
    props.layoutEditor.onHeaderField(null);
    const ui = { itemSelector: null, field: { focus: null } };
    bodyApi.dispatch({ type: "setUi", ui, recordHistory: false });
    emailApi.dispatch({ type: "setUi", ui, recordHistory: false });
  }
  function fixDeliveryCheck(check: DeliveryCheck) {
    if (web) props.onView?.("email");
    const id = check.fix?.blockId;
    const layoutSelector = id && emailApi.getSelectorForId(id);
    const contentSelector = id && bodyApi.getSelectorForId(id);
    const target = layoutSelector || contentSelector;
    // On a phone, what needs fixing is behind the Settings button.
    if (target || check.kind !== "layout") panels.setSettings(true);
    if (id && target) {
      const editor = layoutSelector ? emailApi : bodyApi;
      focusEditor(layoutSelector ? "layout" : "content");
      editor.dispatch({ type: "setUi", ui: { itemSelector: target, field: { focus: null } }, recordHistory: false });
      revealBlock(id);
    } else {
      clearSelection();
      if (check.kind === "layout") showPanel("elements");
    }
  }
  function renderLayers(scope: EditorScope, content: ComponentData[], nested = false) {
    const layout = scope === "layout";
    const editor = layout ? emailApi : bodyApi;
    const { ui } = editor.appState;
    const topLevelEmail = layout && !nested;
    const List = topLevelEmail ? LayerRows : LayerTree;
    const header = postEmail && topLevelEmail ? headerId : undefined;
    const rows = editorLayers(content, layout ? layoutBlocks : BODY_BLOCKS)
      .filter((item) => item.id !== header || headerVisible)
      .map((item) => item.id === header ? { ...item, name: "Header" } : item);
    const layers = (
      <List
        layers={rows}
        renderLayer={header && openingBanner ? (layer, depth, drag) => {
          if (layer.id !== openingBanner.banner.props.id) return;
          // Keep the real image ID for drops above and below the banner, without a separate drag handle.
          return headerLayers.map(([panel, name, kind]) => (
            <LayerRow key={panel} name={name} kind={kind} depth={depth} open={false}
              id={panel === "background" ? layer.id : undefined} drag={drag} hideDragHandle
              selected={api === emailApi && selectedId === layer.id && (mastheadFocus?.panel ?? "background") === panel}
              onSelect={() => openEmailHeader(panel, layer.id)} />
          ));
        } : undefined}
        depth={nested ? 1 : 0}
        rootDropTarget={!layout}
        selectedId={api === editor ? editor.selectedItem?.props.id ?? "" : ""}
        onSelect={(layer) => {
          if (header && layer.id === header) {
            openEmailHeader();
            return;
          }
          setMastheadFocus(undefined);
          props.layoutEditor.onHeaderField(null);
          props.layoutEditor.onScope(scope);
          editor.dispatch({
            type: "setUi",
            ui: { itemSelector: editor.getSelectorForId(layer.id), field: { focus: null } },
          });
          revealBlock(layer.id);
        }}
        expandedItems={layout && !props.welcome
          ? { ...Object.fromEntries(content.filter((item) => item.type === "EmailSection").map((item) => [item.props.id, true])), ...ui.itemExpanded }
          : ui.itemExpanded ?? {}}
        onExpand={(id, open) =>
          editor.dispatch({
            type: "setUi",
            ui: { itemExpanded: { ...ui.itemExpanded, [id]: open } },
          })
        }
      />
    );
    return topLevelEmail ? layers : <div data-editor-drag-scope={scope}>{layers}</div>;
  }
  function selectSection(section: keyof typeof sections) {
    props.layoutEditor.onHeaderField(props.welcome && section === "header" ? "cover" : null);
    const item = sections[section];
    props.layoutEditor.onScope("layout");
    emailApi.dispatch({
      type: "setUi",
      ui: { itemSelector: item ? emailApi.getSelectorForId(item.props.id) : null },
    });
    if (item) revealBlock(item.props.id);
  }
  const isBodyMarker = selectedItem?.type === "EmailArticleBody";
  const moveSelected = ({ index, zone }: { index: number; zone: string }, by: 1 | -1) =>
    dispatch({ type: "reorder", sourceIndex: index, destinationIndex: index + by, destinationZone: zone });
  const actions = (
    <BlockActions
      onMoveUp={props.writable && selector && selector.index > 0 ? () => moveSelected(selector, -1) : undefined}
      onMoveDown={props.writable && selector && selector.index < siblings.length - 1 ? () => moveSelected(selector, 1) : undefined}
      onDuplicate={props.writable && selector && !isBodyMarker
        ? () => dispatch({ type: "duplicate", sourceZone: selector.zone, sourceIndex: selector.index }) : undefined}
      onDelete={props.writable && selector && !isBodyMarker
        ? () => dispatch({ type: "remove", zone: selector.zone, index: selector.index }) : undefined}
    />
  );
  const columnPicker =
    selectedItem && ["BodyColumns", "EmailColumns"].includes(selectedItem.type) ? (
      <div className={styles.columnPicker}>
        <span>Add to column</span>
        {newsletterColumnSlots(selectedItem.props).map((slot, index, slots) => (
          <button key={slot} type="button"
            aria-pressed={(slots.includes(column) ? column : slots[0]) === slot} onClick={() => setColumn(slot)}>
            {slots.length === 2 ? (index === 0 ? "Left" : "Right") : `Column ${index + 1}`}
          </button>
        ))}
      </div>
    ) : null;
  const parent = layout && selectedId ? api.getParentById(selectedId) : undefined;
  const parentLabel = headerId && parent?.props.id === headerId ? "Header" : parent?.props.name ?? "Email";
  const block = selectedItem
    ? {
        id: selectedItem.props.id,
        name: primaryHeader ? "Email header" : layout && selectedId === headerId ? "Header" :
          isBodyMarker ? (props.welcome ? "Email body" : "Article Content") :
          layout && selectedItem.props.id === sections.footer?.props.id ? "Email footer" :
          selectedItem.props.name ?? selectedItem.type,
        kind:
          blocks.find((block) => block.type === selectedItem.type)?.kind ?? ("section" as const),
      }
    : undefined;
  const article = { ...props.article, body: current.body };
  const automatic = props.welcome || props.template ? undefined : { subject: article.title, preheader: article.excerpt };
  const envelope = automatic
    ? { subject: emailRoot?.subjectOverride, preheader: emailRoot?.preheaderOverride }
    : { subject: emailRoot?.subject ?? "", preheader: emailRoot?.preheader ?? "" };
  const preheaderLimit = automatic ? EMAIL_PREHEADER_LIMIT : TEMPLATE_PREHEADER_LIMIT;
  const sender = props.welcome?.publication.name || props.remote?.emailPublication?.name || "Your publication";
  const post = !props.welcome && !props.template && props.remote?.postId ? props.remote : undefined;
  // Once the post has an email, the button shows how it is going, even in an editor that needs a reload.
  const canSend = !!post?.canPublish && (!!post.email || (props.writable && article.sendEmail !== false));
  /** Nothing left to send: the button only opens the email's status. */
  const emailPlanned = !!post?.email && post.email.state !== "failed";
  const canSendTest = canSend && props.writable;
  /** A sample audience can be reviewed, but never sent to. */
  const reviewOnly = canSend && !post.email && audience.sample;
  // A post that only goes out by email has nothing to publish here.
  const canPublishHere = !post?.canPublish || article.publishOnWeb !== false || post.onWeb || !canSend;
  const postAccess = post?.canPublish && <PostAccessField publicationId={post.publicationId} article={article}
    disabled={!props.writable} onChange={(webAccess) => props.onArticle?.({ webAccess })} />;
  function updateHeader(patch: Partial<EmailDetails>) {
    if (!props.writable) return;
    props.layoutEditor.onScope("layout");
    const root: NewsletterData["root"] = {
      ...current.email.root,
      props: { subject: "", preheader: "", ...current.email.root.props, ...patch },
    };
    emailApi.dispatch({ type: "replaceRoot", root });
  }
  function updateEnvelope(value: Partial<EmailEnvelope>) {
    updateHeader(automatic ? { subjectOverride: value.subject, preheaderOverride: value.preheader }
      : { subject: value.subject ?? "", preheader: value.preheader ?? "" });
  }
  function updateCanvasColor(canvasColor?: string) {
    updateHeader({ canvasColor });
  }
  function goToTarget(target: SampleTarget) {
    const colon = target.indexOf(":");
    const scope = target.slice(0, Math.max(0, colon));
    // The Posts list still says "banner" for posts saved before the banner became a block.
    const id = target === "banner" ? emailHeaderBanner(current.email)?.banner.props.id
      : colon < 0 ? undefined : target.slice(colon + 1);
    const email = scope === "layout" || ["banner", "subject", "preheader"].includes(target);
    // The post's own fields are open in the web view and folded away in the email view.
    const view = email ? "email" : id ? props.view : "web";
    if (view !== props.view) props.onView?.(view);
    setMastheadFocus(undefined);
    clearSelection();
    // On a phone, show the post's own fields, or the canvas for a block.
    panels.setSettings(!id);
    if (id) {
      const editor = email ? emailApi : bodyApi;
      focusEditor(email ? "layout" : "content");
      editor.dispatch({
        type: "setUi",
        ui: { itemSelector: editor.getSelectorForId(id) ?? null, field: { focus: null } },
        recordHistory: false,
      });
    }
    // Once the selected layout or panel has rendered.
    setTimeout(() => {
      const element = document.querySelector<HTMLElement>(
        id ? `[data-puck-component="${CSS.escape(id)}"]` : `[data-post-field="${CSS.escape(target)}"]`,
      );
      element?.scrollIntoView({ block: "center" });
      if (!id) element?.focus();
    }, 100);
  }
  // `?send=1` is how the Posts list opens the Send window.
  const sendRequested = useRef(false);
  const openRequested = useEffectEvent(() => {
    if (!canSend || !props.onDelivery) return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has("send")) return;
    params.delete("send");
    window.history.replaceState(null, "", window.location.pathname + "?" + params);
    props.onDelivery("review", current);
  });
  useEffect(() => {
    if (sendRequested.current) return;
    sendRequested.current = true;
    openRequested();
  }, []);
  const { goTo, onWent } = props;
  const arrive = useEffectEvent((target: SampleTarget) => {
    goToTarget(target);
    onWent?.();
  });
  useEffect(() => {
    if (!goTo) return;
    // Wait for the closed warning to hand focus back first.
    const timer = setTimeout(() => arrive(goTo));
    return () => clearTimeout(timer);
  }, [goTo]);
  const hasWelcomeLetter = props.welcome && current.email.content.some((block) => block.type === "EmailText");
  const canvasZoom = Number.parseInt(zoom) / 100;
  const zoomControl = (
    <div className={shell.zoomControl}>
      <select aria-label="Canvas zoom" value={zoom} onChange={(event) => setZoom(event.target.value)}>
        <option>75%</option>
        <option>100%</option>
        <option>125%</option>
      </select>
    </div>
  );
  const saved = /\bsaved\b/i.test(props.saveLabel) && !props.error && !/^not /i.test(props.saveLabel);
  const saveStatus = (
    <span className={shell.workspaceStatus} data-saved={saved || undefined} title={props.saveLabel} role="status">
      {saved ? <EditorIcon name="cloud-check" size={15} /> : <span className={shell.previewDot} />}
      <span>{saved ? "Saved" : props.saveLabel}</span>
    </span>
  );
  const viewSwitch = !props.welcome && (
    <div className={styles.railViews} role="group" aria-label="Post view">
      {(["web", "email"] as const).map((view) => (
        <button type="button" key={view} aria-pressed={props.view === view}
          onClick={() => {
            if (view === props.view) return;
            // Clear rich-text focus as the canvas moves between the two layouts.
            bodyApi.dispatch({ type: "setUi", ui: { field: { focus: null } } });
            emailApi.dispatch({ type: "setUi", ui: { field: { focus: null } } });
            props.layoutEditor.onHeaderField(null);
            if (view === "web") props.layoutEditor.onScope("content");
            if (view === "email" && canvasDevice === "tablet") setCanvasDevice("desktop");
            props.onView(view);
          }}>
          <EditorIcon name={view === "email" ? "mail" : "globe"} size={17} />
          {view === "email" ? "Email" : "Web"}
        </button>
      ))}
    </div>
  );
  const emptyBody = !current.body.content.length && !hasWelcomeLetter && (
    <div className={styles.emptyBody}>
      {!web && !props.welcome ? (
        <>
          <span className={styles.emptyEmailIcon}><EditorIcon name="mail" size={24} /></span>
          <h2>Start your email</h2>
          <p>Add a section or drag an element from the sidebar.</p>
          <div className={styles.emailStarters}>
            <button type="button" disabled={!props.writable} onClick={() => openEmailHeader("background")}>
              <EditorIcon name="section" size={18} /> Header
            </button>
            <button type="button" disabled={!props.writable} onClick={() => addSection(newsletterSectionTemplates[2], bodyIndex)}>
              <EditorIcon name="image" size={18} /> Story
            </button>
            <button type="button" disabled={!props.writable} onClick={() => insert("BodyText", true, true)}>
              <EditorIcon name="text" size={18} /> Text
            </button>
            <button type="button" disabled={!props.writable} onClick={() => insert("BodyButton", true, true)}>
              <EditorIcon name="button" size={18} /> Button
            </button>
          </div>
          <button type="button" className={styles.browseSections} onClick={() => showPanel("templates")}>Browse section templates</button>
        </>
      ) : (
        <>
          <h2>{props.welcome?.labels.start ?? "Start your newsletter"}</h2>
          <p>Add a text block, image or columns.</p>
          <button type="button" onClick={() => insert("BodyText")}>＋ Add text</button>
        </>
      )}
    </div>
  );
  return (
    <SiteAppearanceInspectorContext.Provider value={web ? readSiteAppearance(props.webLayout?.environment.parts?.header) ?? null : null}>
    <EmailAppearanceContext.Provider value={web ? undefined : appearance}>
    <NewsletterCanvasContext.Provider value={{
      article,
      target: web ? "web" : "email",
      columnDevice: canvasDevice,
      web: web ? props.webLayout : undefined,
      emailBodyHost: props.layoutEditor.bodyHost,
      onBodyPointerDown: () => {
        props.layoutEditor.onHeaderField(null);
        props.layoutEditor.onScope("content");
      },
      emptyBody,
    }}>
        <div
          className={`${shell.shell} ${styles.newsletterShell} ${shell.emailShell} ${!panels.phone && !panels.open.side ? shell.panelCollapsed : ""}`}
          data-phone-panel={panels.phonePanel}
        >
          <Link
            href={props.welcome?.href ?? (props.remote ? backHref(props.remote) : "/")}
            className={shell.homeButton}
            aria-label={
              props.welcome ? props.welcome.labels.back : props.remote
                ? props.remote.postId
                  ? "Back to your posts"
                  : "Back to your email templates"
                : "Back to Publinn"
            }
            onClick={(event) => {
              if (props.welcome) {
                if (!props.welcome.canLeave()) event.preventDefault();
                return;
              }
              const remote = props.remote;
              if (!remote) return;
              event.preventDefault();
              props.onLeave(backHref(remote));
            }}
          >
            <EditorIcon name="home" size={18} />
          </Link>
          <header className={shell.header}>
            {props.welcome?.picker && <div className={shell.templatePicker}>{props.welcome.picker}</div>}
            {!props.welcome && <div className={shell.templatePicker}>
              <select
                aria-label="Newsletter document"
                value={selectionKey(props.selected)}
                onChange={(event) =>
                  chooseDocument({
                    kind: event.target.value.startsWith("template:") ? "template" : "post",
                    id: event.target.value.slice(event.target.value.indexOf(":") + 1),
                  })
                }
              >
                <optgroup label="Posts">
                  {props.records.map((record) => (
                    <option key={record.id} value={`post:${record.id}`}>
                      {record.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="My templates">
                  {props.templates.map((template) => (
                    <option key={template.id} value={`template:${template.id}`}>
                      {template.name}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>}
            <button
              className={shell.panelToggle}
              aria-label={panels.open.side ? "Collapse side panel" : "Expand side panel"}
              aria-expanded={panels.open.side}
              aria-controls="editor-side-panel"
              onClick={() => panels.setSide(!panels.open.side)}
            >
              <EditorIcon name="panel" size={18} />
            </button>
            <div className={shell.headerBreadcrumb}>
              <span>{props.welcome?.labels.trail[0] ?? "Newsletter"}</span>
              <span>/</span>
              <span>{props.welcome ? props.welcome.labels.trail[1] : props.template ? "Template" : "Post"}</span>
              <span>/</span>
              <span>{title}</span>
            </div>
          </header>
          <div className={`${shell.publishToolbar} ${canSend ? styles.postToolbar : ""}`}>
            <button
              className={shell.previewButton}
              aria-label={web ? "Preview website" : "Preview email"}
              onClick={() => props.onPreview(props.view, current, {
                onFixHeader: !web && props.writable && (openingBanner || sections.header) ? () => openEmailHeader("logo") : undefined,
                onSendTest: canSendTest ? () => props.onDelivery?.("test", current) : undefined,
              })}
            >
              <EditorIcon name="play" size={18} />
            </button>
            {/* On a phone the audience in the inspector is behind the Settings button. */}
            {canSend && !emailPlanned && <div className={styles.phoneAudience}>
              <CampaignAudienceControl publicationId={post.publicationId} state={audience} disabled={!props.writable} iconClass={shell.previewButton} />
            </div>}
            {canPublishHere && <button
              className={canSend && !emailPlanned ? styles.publishAlongsideDelivery : shell.publishButton}
              disabled={
                !props.writable || !!props.welcome?.saving ||
                (!props.template &&
                  !!props.remote &&
                  !props.remote.canPublish &&
                  props.remote.inReview)
              }
              onClick={() => props.onPrimary(current)}
            >
              {props.welcome ? props.welcome.saving ? "Saving…" : props.welcome.labels.save : props.template
                ? "Save template"
                : props.remote
                  ? props.remote.viewOnly
                    ? "View only"
                    : !props.remote.canPublish
                    ? props.remote.inReview
                      ? "In review"
                      : "Send for review"
                    : props.remote.live
                      ? <>Publish{canSend ? <span className={styles.labelExtra}> changes</span> : " changes"}</>
                      : "Publish"
                  : props.recordPublished
                    ? "Update locally"
                    : "Publish locally"}
            </button>}
            {canSend && <button type="button" className={emailPlanned ? styles.publishAlongsideDelivery : shell.publishButton}
              // Turning it off would lose the keyboard's place, which the Send window gives back when it closes.
              aria-disabled={props.openingDelivery || undefined}
              onClick={() => { audience.refresh(); props.onDelivery?.("review", current); }}>
              {props.openingDelivery ? "Opening…" : reviewOnly ? "Review" : sendButtonLabel(post?.email)}
            </button>}
          </div>
          <NavigationRail
            emailOnly={!!props.welcome}
            newsletter={!web}
            footer={viewSwitch}
            tab={tab}
            panels={panels}
            onTab={(next) => {
              if (tab === next && panels.open.side) panels.setSide(false);
              else showPanel(next);
            }}
          />
          <PhonePanelBar panels={panels} />
          {panels.open.side && (
            <aside
              id="editor-side-panel"
              className={shell.sidebar}
              aria-label={!web ? "Email editor sidebar" : "Newsletter pages and layers panel"}
            >
              {tab === "pages" ? (
                <>
                  {web && !props.welcome && (
                    <div className={shell.websiteTools}>
                      <button disabled={!props.writable} onClick={() => leave(props.onStart)}>
                        ＋ New post
                      </button>
                      <button disabled={!props.writable} onClick={() => props.onSaveAs(current)}>
                        Save as template
                      </button>
                    </div>
                  )}
                  {!props.welcome && props.template && (
                    <section className={shell.pagesSection}>
                      <div className={shell.sectionHeading}>
                        <strong>My templates</strong>
                        <button
                          className={shell.addSmall}
                          aria-label="Create post"
                          disabled={!props.writable}
                          onClick={() => leave(props.onStart)}
                        >
                          <EditorIcon name="plus" size={14} />
                        </button>
                      </div>
                      <div ref={templateList} className={styles.templateList}>
                        {props.templates.map((item) => (
                          <button
                            key={item.id}
                            data-active={item.id === props.selected.id}
                            className={`${shell.pageRow} ${item.id === props.selected.id ? shell.pageActive : ""}`}
                            aria-pressed={item.id === props.selected.id && !selectedItem}
                            onClick={() => chooseDocument({ kind: "template", id: item.id })}
                          >
                            <EditorIcon name="templates" size={14} />
                            <span>{item.name}</span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                  {needsUnsubscribe && !web && (
                    <div className={styles.unsubscribeNotice} role="status">
                      <span>Include an unsubscribe link in this email.</span>
                      <button type="button" disabled={!props.writable} onClick={() => insert("EmailUnsubscribe", true)}>
                        ＋ Add unsubscribe link
                      </button>
                    </div>
                  )}
                  <section className={shell.layersSection}>
                    <div className={shell.sectionHeading}>
                      <strong>{web ? "Layers" : "Sections in this email"}</strong>
                      {!web && <button type="button" className={shell.addSmall} aria-label="Add email section"
                        disabled={!props.writable} onClick={() => insert("EmailSection")}>
                        <EditorIcon name="plus" size={14} />
                      </button>}
                    </div>
                    {!web && !postEmail && (!props.welcome || sections.header) && (
                      <div className={mastheadStyles.layerControls}>
                        <button type="button" disabled={!props.writable && !(openingBanner || sections.header)}
                          onClick={() => openEmailHeader()}>
                          <EditorIcon name="image" size={14} /> {openingBanner || sections.header ? "Edit email header" : "Add email header"}
                        </button>
                        {showMasthead && ([ ["background", "Background"], ["logo", "Logo"], ["line", "Line under the logo"] ] as const).map(([key, label]) => (
                          <button type="button" key={key} onClick={() => openEmailHeader(key, mastheadTarget.props.id)}>{label}</button>
                        ))}
                      </div>
                    )}
                    {web ? (
                      <EditorDragScope value={contentDrag}>
                        {renderLayers("content", current.body.content)}
                      </EditorDragScope>
                    ) : (
                      <ul className={shell.layerTree} aria-label="Email layers" data-editor-drag-scope="layout">
                        {props.welcome ? (
                          <EmailLayerSection title="Email header" icon="image" item={sections.header}
                            active={primaryHeader} onSelect={() => selectSection("header")}
                            hasChildren={false} drag={emailDrag} />
                        ) : (
                          <EditorDragScope value={emailDrag}>
                            {renderLayers("layout", current.email.content.slice(0, bodyIndex))}
                          </EditorDragScope>
                        )}
                        <EmailLayerSection
                          title={props.welcome ? "Email body" : "Article Content"}
                          icon="section"
                          item={sections.body}
                          active={layout && isBodyMarker}
                          onSelect={() => selectSection("body")}
                          hasChildren={!!(openingBodyLayers.length || current.body.content.length)}
                          initiallyOpen
                          drag={emailDrag}
                          bodyDrop={current.body.content.length}
                          bodyDrag={contentDrag}
                        >
                          {openingBodyLayers.length > 0 && (
                            <EditorDragScope value={emailDrag}>
                              {renderLayers("layout", openingBodyLayers, true)}
                            </EditorDragScope>
                          )}
                          <EditorDragScope value={contentDrag}>
                            {renderLayers("content", current.body.content, true)}
                          </EditorDragScope>
                        </EmailLayerSection>
                        {props.welcome ? <EmailLayerSection
                          title="Email footer"
                          icon="footer"
                          item={sections.footer}
                          active={layout && !!selectedItem && selectedItem.props.id === sections.footer?.props.id}
                          onSelect={() => selectSection("footer")}
                          hasChildren={!!(footerLayers.length || footerSocial.length)}
                          initiallyOpen
                          drag={emailDrag}
                        >
                          <EditorDragScope value={emailDrag}>
                            {renderLayers("layout", [...footerLayers, ...footerSocial], true)}
                          </EditorDragScope>
                        </EmailLayerSection> : (
                          <EditorDragScope value={emailDrag}>
                            {renderLayers("layout", current.email.content.slice(bodyIndex + 1))}
                          </EditorDragScope>
                        )}
                      </ul>
                    )}
                  </section>
                  {!web && !props.welcome && (
                    <div className={styles.emailDocumentActions}>
                      <button type="button" disabled={!props.writable} onClick={() => leave(props.onStart)}>
                        <EditorIcon name="plus" size={14} /> New post
                      </button>
                      <button type="button" disabled={!props.writable} onClick={() => props.onSaveAs(current)}>
                        <EditorIcon name="templates" size={14} /> Save as template
                      </button>
                    </div>
                  )}
                </>
              ) : tab === "templates" && !props.welcome ? (
                web || fullTemplates ? (
                  <>
                    {!web && <button type="button" className={styles.fullTemplatesLink} onClick={() => setFullTemplates(false)}>
                      ← Section templates
                    </button>}
                    <NewsletterTemplateLibrary compact templates={props.templates} disabled={!props.writable}
                      onUse={(design, id) => leave(() => props.onUse(design, id))}
                      onEdit={(item) => leave(() => props.onEdit(item))} onPreview={props.onTemplatePreview} />
                  </>
                ) : (
                  <EditorDragScope value={emailDrag}>
                    <EmailSectionTemplatesPanel key={lastSavedSection?.revision ?? 0} onInsert={addSection} onFullTemplates={() => setFullTemplates(true)}
                      filter={sectionFilter} onFilter={setSectionFilter} publicationId={props.remote?.publicationId}
                      savedName={lastSavedSection?.name} />
                  </EditorDragScope>
                )
              ) : tab === "elements" ? (
                <EditorDragScope value={paletteDrag}>
                  <ElementsPanel
                    blocks={BODY_BLOCKS}
                    newsletter={false}
                    emailPalette={!web}
                    onInsert={insert}
                    note={useCommonElements ? "Drag common elements into Article Content or an email section. Click to add to the selected area." : undefined}
                    additionalGroup={emailGroup}
                  />
                  {!web && !props.welcome && <button type="button" className={styles.fullTemplatesLink} onClick={() => showPanel("templates")}>Browse section templates</button>}
                  {!web && <button type="button" className={styles.fullTemplatesLink} onClick={() => showPanel("texts")}>Text elements</button>}
                </EditorDragScope>
              ) : tab === "texts" ? (
                <EditorDragScope value={paletteDrag}>
                  {!web && <button type="button" className={styles.fullTemplatesLink} onClick={() => showPanel("elements")}>← All elements</button>}
                  <TextsPanel blocks={BODY_BLOCKS} onInsert={insert} additionalGroup={emailGroup} />
                </EditorDragScope>
              ) : (
                <UploadsPanel onAsset={props.writable && selectedItem &&
                  (selectedItem.type === "EmailImage" || selectedItem.type === "BodyImage") &&
                  api.getPermissions({ item: selectedItem }).edit
                  ? (src) => replace(replaceImageSource(src)) : undefined} />
              )}
            </aside>
          )}
          <main className={shell.workspace} aria-label="Newsletter editor workspace">
            {(props.error || props.message) && (
              <div className={shell.saveNotice} role="status">
                <span>{props.error ?? props.message}</span>
                {props.error && props.remote && (props.conflict ? (
                  <>
                    <button onClick={props.onKeepCopy}>Save as a copy</button>
                    <button onClick={() => window.location.reload()}>Reload editor</button>
                  </>
                ) : <button onClick={() => void flushRemotePost()}>Try again</button>)}
                {props.error && <button onClick={props.onDownload}>Download draft</button>}
              </div>
            )}
            <div className={shell.workspaceTop}>
              <div className={shell.canvasTools} role="group" aria-label="Canvas controls">
                <div className={shell.historyControls}>
                  <button
                    aria-label="Undo"
                    title={layout ? "Undo email layout change" : "Undo content change"}
                    disabled={!history.hasPast || !props.writable}
                    onClick={() => moveHistory("back")}
                  >
                    <EditorIcon name="undo" size={15} />
                  </button>
                  <button
                    aria-label="Redo"
                    title={layout ? "Redo email layout change" : "Redo content change"}
                    disabled={!history.hasFuture || !props.writable}
                    onClick={() => moveHistory("forward")}
                  >
                    <EditorIcon name="redo" size={15} />
                  </button>
                </div>
                <div className={shell.deviceSwitch} role="group" aria-label="Canvas device">
                  <button
                    aria-label="Desktop canvas"
                    aria-pressed={canvasDevice === "desktop"}
                    onClick={() => setCanvasDevice("desktop")}
                  >
                    <EditorIcon name="desktop" size={14} />
                  </button>
                  {/* Switched off for emails, so the buttons stay in the same place in both views. */}
                  <button aria-label="Tablet canvas" aria-pressed={canvasDevice === "tablet"} disabled={!web}
                    title={web ? undefined : "Only for the web view"}
                    onClick={() => setCanvasDevice("tablet")}>
                    <EditorIcon name="tablet" size={14} />
                  </button>
                  <button
                    aria-label="Phone canvas"
                    aria-pressed={phone}
                    onClick={() => setCanvasDevice("mobile")}
                  >
                    <EditorIcon name="phone" size={14} />
                  </button>
                </div>
                <div className={shell.zoomStep}>
                  <button type="button" aria-label="Zoom out" disabled={zoom === "75%"}
                    onClick={() => setZoom(`${Number.parseInt(zoom) - 25}%`)}><EditorIcon name="minus" size={14} /></button>
                  {zoomControl}
                  <button type="button" aria-label="Zoom in" disabled={zoom === "125%"}
                    onClick={() => setZoom(`${Number.parseInt(zoom) + 25}%`)}><EditorIcon name="plus" size={14} /></button>
                </div>
                {saveStatus}
              </div>
            </div>
            {selectedItem && activeDrag?.canDrag(selectedItem.props.id) && (
              <PostCanvasDragHandle
                viewport={canvasViewport}
                scope={layout ? "layout" : "content"}
                componentId={selectedItem.props.id}
                componentType={selectedItem.type}
                drag={activeDrag}
              />
            )}
            <div ref={canvasViewport} className={shell.liveCanvasArea} data-budgetly-canvas-scroll
              onPointerDown={(event) => { if (!web && event.currentTarget === event.target) clearSelection(); }}>
              <div
                data-budgetly-canvas
                className={`${shell.liveCanvas} ${web ? "" : shell.newsletterArtboard} ${phone ? shell.phoneArtboard : canvasDevice === "tablet" ? shell.tabletArtboard : ""}`}
                style={{ zoom: canvasZoom, "--budgetly-overlay-zoom": 1 / canvasZoom } as CSSProperties}
              >
                {props.writable ? (
                  <>
                    {!web && props.layoutEditor.canvasOutlet}
                    <Puck.Preview />
                  </>
                ) : props.remote?.viewOnly ? (
                  <div className={styles.emptyBody}>
                    <h2>You can view this post, but not change it</h2>
                    <p>It has been published, so only a Member, an Admin or the Owner can edit it.</p>
                    <button onClick={() => props.onPreview(props.view, current)}>Preview the post</button>
                  </div>
                ) : (
                  <div className={styles.emptyBody}>
                    <h2>Editing is paused</h2>
                    <p>Download your draft before refreshing to load the latest saved version.</p>
                    {props.onDownload && <button onClick={props.onDownload}>Download draft</button>}
                  </div>
                )}
              </div>
            </div>
          </main>
          {showMasthead || headerControls ? (
            <aside className={shell.inspector} aria-label="Email header settings">
              <InspectorHeader title="Header" subtitle="Top of this email" icon={postEmail ? "section" : "image"} actions={selectedItem ? actions : undefined} />
              <div className={shell.inspectorScroll}>
                {showMasthead ? <EmailMastheadInspector key={mastheadTarget.props.id} value={mastheadValue} photo={mastheadPhoto}
                  disabled={!props.writable}
                  publicationLogo={props.welcome?.publication.logoUrl ?? props.remote?.emailPublication?.logoUrl}
                  header={headerControls} background={backgroundControls}
                  focus={mastheadFocus} onChange={updateMasthead} /> : headerControls && (
                    <fieldset className={mastheadStyles.controls} disabled={!props.writable}>
                      <Disclosure title="Header" initialOpen>
                        <HeaderBoxControls target="header" {...headerControls} />
                      </Disclosure>
                    </fieldset>
                  )}
                {!postEmail && mastheadTarget && <button type="button" className={mastheadStyles.settingsLink} onClick={() => {
                  setMastheadFocus(undefined);
                  setMastheadInspector({ id: mastheadTarget.props.id, panel: "block" });
                }}>
                  {props.welcome ? "Image settings" : "Block settings"}
                </button>}
                {reuseAction}
              </div>
              <footer className={shell.inspectorFoot}>{props.saveLabel}</footer>
            </aside>
          ) : inspectedHeader ? (
            <aside className={shell.inspector} aria-label={props.welcome ? "Email header image settings" : "Email header field styles"}>
              <InspectorHeader title={inspectedHeader.label} subtitle="In the email header" icon={inspectedHeader.key === "cover" ? "image" : "text"} />
              <div className={shell.inspectorScroll}>
                {!postEmail && mastheadTarget && <button type="button" className={mastheadStyles.settingsLink} onClick={() => setMastheadInspector({ id: mastheadTarget.props.id, panel: "design" })}>Header design</button>}
                <EmailHeaderFieldInspector
                  key={inspectedHeader.key}
                  field={inspectedHeader.key}
                  value={emailHeaderFieldStyle(
                    inspectedHeader.key,
                    (sections.header ?? sections.body)?.props.style,
                    headerStyles,
                  )}
                  disabled={!props.writable}
                  readOnlinePosition={current.email.root.props?.readOnlinePosition ?? "bottom"}
                  onReadOnlinePosition={(readOnlinePosition) => updateHeader({ readOnlinePosition })}
                  onChange={(patch: ArticleHeaderFieldStyle) => updateHeader({
                    articleHeaderStyles: {
                      ...headerStyles,
                      [inspectedHeader.key]: { ...headerStyles?.[inspectedHeader.key], ...patch },
                    },
                  })}
                  onHeaderText={(text) => replace({ text })}
                  welcome={!!props.welcome}
                  publicationId={props.welcome?.publicationId ?? props.remote?.publicationId}
                  image={headerImage ?? { src: "", alt: "" }}
                  onImage={(articleHeaderImage) => updateHeader({ articleHeaderImage })}
                />
              </div>
              <footer className={shell.inspectorFoot}>{props.saveLabel}</footer>
            </aside>
          ) : selectedItem?.type === "BodyButton" && block ? (
            <BodyButtonInspector
              key={block.id}
              saveLabel={props.saveLabel}
              block={block}
              contextLabel={`Button in ${web ? "Article" : "Email body"}`}
              value={selectedItem.props as BodyProps["BodyButton"]}
              onChange={replace}
              actions={actions}
            />
          ) : selectedItem && block && layout ? (
            <StyleInspector
              key={block.id}
              email
              saveLabel={props.saveLabel}
              block={block}
              blockType={selectedItem.type}
              contextLabel={`${selectedItem.type.replace(/^Email/, "").replace(/([a-z])([A-Z])/g, "$1 $2")} in ${parentLabel}`}
              value={selectedItem.props.style as BlockStyle}
              onChange={(patch) => replace({ style: { ...selectedItem.props.style, ...patch } })}
              content={isBodyMarker && !props.welcome ? undefined : {
                name: selectedItem.props.name ?? block.name,
                ...(selectedItem.type === "EmailDivider" ? { label: String(selectedItem.props.label ?? "") } : {}),
                ...("text" in selectedItem.props && !selectedItem.props.inlineContent
                  ? { text: String(selectedItem.props.text) } : {}),
                ...("src" in selectedItem.props ? { src: String(selectedItem.props.src) } : {}),
                ...(selectedItem.type === "EmailImage" ? { href: String(selectedItem.props.href ?? "") } : {}),
                ...("unsubscribeLabel" in selectedItem.props
                  ? {
                      unsubscribeLabel: String(selectedItem.props.unsubscribeLabel),
                      unsubscribeUrl: String(selectedItem.props.unsubscribeUrl),
                    }
                  : {}),
              }}
              onContentChange={replace}
              margin={selectedItem.type === "EmailButton" && (
                <EmailButtonMargin value={selectedItem.props.style as BlockStyle}
                  onChange={(patch) => replace({ style: { ...selectedItem.props.style, ...patch } })} />
              )}
              imageReadOnly={!props.writable || !api.getPermissions({ item: selectedItem }).edit}
              actions={actions}
              extra={
                <>
                  {!postEmail && mastheadTarget && <button type="button" className={mastheadStyles.settingsLink} onClick={() => setMastheadInspector({ id: mastheadTarget.props.id, panel: "design" })}>Header design</button>}
                  {columnPicker}
                  <EmailLayoutControls key={selectedItem.props.id} type={selectedItem.type} value={selectedItem.props} onChange={replace} />
                  {reuseAction}
                </>
              }
            />
          ) : (
            <aside
              className={shell.inspector}
              aria-label={selectedItem ? "Block properties" : "Newsletter details"}
            >
              {selectedItem && block ? (
                <InspectorHeader icon={block.kind} title={block.name}
                  subtitle={`${selectedItem.type.replace(/^Body/, "")} in ${web ? "Article" : "Email body"}`} actions={actions} />
              ) : (
                <div className={shell.selectionHeading}>
                  <EditorIcon name={!web ? "mail" : "settings"} size={15} />
                  <span>{!web ? title : "Post settings"}</span>
                </div>
              )}
              {selectedItem && columnPicker}
              <div className={shell.inspectorScroll}>
                {selectedItem?.type === "BodyImage" ? (
                  <BodyImageInspector
                    key={selectedItem.props.id}
                    value={selectedItem.props as BodyProps["BodyImage"]}
                    onChange={replace}
                    disabled={!props.writable}
                    web={web}
                    device={canvasDevice}
                    setDevice={setCanvasDevice}
                  />
                ) : selectedItem ? (
                  <BodyInspector
                    key={selectedItem.props.id}
                    type={selectedItem.type as Exclude<keyof BodyProps, "BodyButton">}
                    value={selectedItem.props}
                    onChange={replace}
                    disabled={!props.writable}
                  />
                ) : !web ? (
                  <div className={styles.emailInspector}>
                    <InspectorGroup title="In the inbox">
                      <div className={styles.inboxFields}>
                        {managedPost && !emailPlanned && <CampaignAudienceControl publicationId={managedPost.publicationId}
                          state={audience} disabled={!props.writable} />}
                        <EmailEnvelopeFields value={envelope} automatic={automatic} preheaderLimit={preheaderLimit}
                          onChange={updateEnvelope} disabled={!props.writable} />
                        <button type="button" className={styles.inboxPreview} onClick={() => setInboxOpen(true)}>
                          <EditorIcon name="eye" size={13} /> Preview in inbox
                        </button>
                        <div className={styles.inboxFrom}><span>From</span><strong>{sender}</strong></div>
                      </div>
                    </InspectorGroup>
                    {postAccess && <InspectorGroup title="Who can read it">{postAccess}</InspectorGroup>}
                    <PaletteColors scope="email" appearance={appearance} disabled={!props.writable}
                      onChange={(colors) => updateHeader({ emailAppearance: { ...appearance, colors } })} />
                    <InspectorGroup title="Email style">
                      <fieldset className={styles.bodyInspectorFields} disabled={!props.writable}>
                        {postEmail && <label className={switchStyles.row}>
                          <span>Show header</span>
                          <span className={switchStyles.switch}>
                            <input type="checkbox" role="switch" checked={headerVisible}
                              onChange={(event) => togglePostHeader(event.target.checked)} />
                            <span aria-hidden="true" className={switchStyles.track} />
                          </span>
                        </label>}
                        <div className={styles.emailFonts}>
                          {([ ["headingFont", "Headings"], ["bodyFont", "Body text"] ] as const).map(([role, label]) => (
                            <FontField key={role} scope="email" label={`Email font for ${label.toLowerCase()}`} fieldLabel={label}
                              disabled={!props.writable} value={appearance[role] ?? ""} fonts={EMAIL_FONTS}
                              defaultOption={{ value: "", label: "Template default" }}
                              onChange={(font) => updateHeader({ emailAppearance: { ...appearance, [role]: isEmailFont(font) ? font : undefined } })} />
                          ))}
                        </div>
                        <ColorField label="Canvas color" value={emailRoot?.canvasColor ?? "#FFFFFF"} onChange={updateCanvasColor} />
                        {emailRoot?.canvasColor !== undefined && (
                          <button type="button" className={styles.mediaAction} onClick={() => updateCanvasColor()}>Reset canvas color</button>
                        )}
                      </fieldset>
                    </InspectorGroup>
                    {props.welcome ? (
                      <p className={styles.emailInspectorHint}>Use {"{{first_name}}"} in the message for a personal greeting. Preview uses a sample reader.</p>
                    ) : (
                      <InspectorGroup title={props.template ? "Template settings" : "Post settings"} initiallyOpen={false}>
                        <NewsletterDetails {...props} design={current} />
                      </InspectorGroup>
                    )}
                  </div>
                ) : !props.welcome && <>
                  {postAccess && <InspectorGroup title="Who can read it">{postAccess}</InspectorGroup>}
                  <NewsletterDetails {...props} design={current} />
                </>}
              </div>
              <footer className={shell.inspectorFoot}>{props.saveLabel}</footer>
            </aside>
          )}
          {!web && inboxOpen && <EmailInboxPreview value={envelope} automatic={automatic} preheaderLimit={preheaderLimit}
            sender={sender} disabled={!props.writable} fallbackSubject={props.template ? current.name : undefined}
            personalize={props.welcome ? welcomePersonalization("Sara") : undefined}
            onClose={() => setInboxOpen(false)} onSave={(value) => { updateEnvelope(value); setInboxOpen(false); }} />}
          {sectionToSave && <SaveEmailSectionDialog section={sectionToSave} appearance={appearance}
            onClose={() => setSectionToSave(undefined)} onSave={saveReusableSection} />}
          {post && props.delivery && <EmailDeliveryDialog initial={props.delivery.entry} design={current} article={props.article}
            publication={post.emailPublication} timeZone={post.timeZone} testAddress={props.delivery.testAddress}
            writable={props.writable} saveError={props.error} saving={props.saving}
            post={{
              publicationId: post.publicationId,
              audience,
              live: post.onWeb,
              emailed: !!post.email,
              onDestination: (next) => props.onArticle?.(next),
              onAccess: (webAccess) => props.onArticle?.({ webAccess }),
              onPublish: () => { props.onDeliveryClose?.(); props.onPrimary(current); },
              onRetrySave: () => void flushRemotePost(),
            }}
            initialStatus={props.delivery.status} actions={deliveryActions}
            notes={<>
              {article.publishOnWeb !== false && (!post.live || post.changesNotLive || !post.onWeb) && <p>
                {post.onWeb ? "Your latest changes go live on your website at the same time." : "The post goes on your website at the same time."}
              </p>}
              {post.canEditSettings && <MissingReplyNote publicationId={post.publicationId} sendEmail emailed={false} />}
            </>}
            onClose={() => props.onDeliveryClose?.()} onFix={fixDeliveryCheck}
            onWriteAnother={props.onStart ? () => leave(props.onStart!) : undefined} />}
        </div>
    </NewsletterCanvasContext.Provider>
    </EmailAppearanceContext.Provider>
    </SiteAppearanceInspectorContext.Provider>
  );
}
function NewsletterDetails(props: Extract<InterfaceProps, { welcome?: never }>) {
  const article = props.article;
  return (
    <div className={styles.details}>
      {props.template ? (
        <>
          <label>
            Template name
            <input
              value={props.design.name}
              maxLength={80}
              disabled={!props.writable}
              onChange={(event) => props.onDesign({ ...props.design, name: event.target.value })}
            />
          </label>
          <p>
            Save template applies these changes to My templates. Existing posts retain their own
            copies.
          </p>
        </>
      ) : (
        <>
          <label>
            Post title
            <input
              data-post-field="title"
              value={article.title}
              maxLength={200}
              disabled={!props.writable}
              onChange={(event) => props.onArticle({ title: event.target.value })}
            />
          </label>
          <label>
            Slug
            <input
              value={article.slug}
              disabled={!props.writable}
              onChange={(event) => props.onArticle({ slug: event.target.value })}
            />
          </label>
          <AuthorPicker
            article={article}
            profiles={props.authors}
            disabled={!props.writable}
            onChange={(next) =>
              props.onArticle({
                authorIds: next.authorIds,
                authors: next.authors,
                author: next.author,
              })
            }
            onSave={props.onSaveAuthor}
            remotePublicationId={props.remote?.publicationId}
          />
          {props.remote?.postId && (
            <CategoryPicker
              selected={article.categories ?? []}
              directory={props.postCategories}
              canCreate={props.remote.canCreateCategories}
              disabled={!props.writable}
              onSelect={selectRemoteCategory}
              onCreate={createRemoteCategory}
              onRetry={loadRemoteCategories}
            />
          )}
          {props.remote ? (
            <fieldset className={styles.channels}>
              <legend>Where this post goes</legend>
              <label>
                <input
                  type="checkbox"
                  checked={article.publishOnWeb ?? true}
                  disabled={
                    !props.writable ||
                    (article.publishOnWeb !== false && article.sendEmail === false)
                  }
                  onChange={(event) => props.onArticle({ publishOnWeb: event.target.checked })}
                />
                Website
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={article.sendEmail ?? true}
                  disabled={
                    !props.writable ||
                    !!props.remote.email ||
                    (article.sendEmail !== false && article.publishOnWeb === false)
                  }
                  onChange={(event) => props.onArticle({ sendEmail: event.target.checked })}
                />
                Email
              </label>
              {props.remote.postId && (!!props.remote.email || article.sendEmail !== false) && (
                <PostEmailNote
                  key={props.remote.postId}
                  publicationId={props.remote.publicationId}
                  postId={props.remote.postId}
                  emailed={!!props.remote.email}
                  canSend={props.remote.canPublish}
                  canReadResults={props.remote.canReadResults}
                />
              )}
              {props.remote.postId && props.remote.canEditSettings && (
                <MissingReplyNote
                  publicationId={props.remote.publicationId}
                  sendEmail={article.sendEmail}
                  emailed={!!props.remote.email && props.remote.email.state !== "scheduled"}
                />
              )}
            </fieldset>
          ) : (
            <label>
              Category
              <input
                value={article.category}
                disabled={!props.writable}
                onChange={(event) => props.onArticle({ category: event.target.value })}
              />
            </label>
          )}
          <label>
            Cover image URL
            <input
              data-post-field="cover"
              value={article.image}
              disabled={!props.writable}
              onChange={(event) => props.onArticle({ image: event.target.value })}
            />
          </label>
          <label>
            Excerpt
            <textarea
              data-post-field="excerpt"
              value={article.excerpt}
              disabled={!props.writable}
              onChange={(event) => props.onArticle({ excerpt: event.target.value })}
            />
          </label>
          {!props.remote && (
            <label>
              Publication date
              <input
                type="date"
                value={article.publishedAt.slice(0, 10)}
                disabled={!props.writable}
                onChange={(event) => props.onArticle({ publishedAt: event.target.value })}
              />
            </label>
          )}
          <label>
            Reading time (minutes)
            <input
              type="number"
              min={1}
              max={120}
              value={article.readingMinutes}
              disabled={!props.writable}
              onChange={(event) =>
                props.onArticle({
                  readingMinutes: Math.max(1, Math.min(120, Number(event.target.value) || 1)),
                })
              }
            />
          </label>
          {props.publishedSlug && !props.remote && (
            <Link href={`/articles/${props.publishedSlug}`}>Open published article ↗</Link>
          )}
        </>
      )}
      <button disabled={!props.writable} onClick={() => props.onSaveAs(props.design)}>
        Save as template
      </button>
      <button onClick={() => props.onPreview("web", props.design)}>Preview website</button>
      <button onClick={() => props.onPreview("email", props.design)}>Preview email</button>
      <button onClick={props.onDownload}>Download draft</button>
      <p>
        {props.remote
          ? "Changes save to your publication as you type."
          : "Drafts save on this browser. Publishing and delivery will use the backend when connected."}
      </p>
    </div>
  );
}
