"use client";
import Link from "next/link";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Puck, createUsePuck, type ComponentData, type Config, type Data, type PuckApi } from "@puckeditor/core";
import { createPortal } from "react-dom";
import {
  EditorDragProvider,
  EditorDragScope,
  editorDragOverrides,
  useLayerDrag,
} from "@/components/editor/editor-drag";
import "@puckeditor/core/puck.css";
import { bodyConfig, BODY_BLOCKS } from "./config";
import type { ArticleDocument, BodyData, NewsletterDesign, SavedNewsletterTemplate } from "./model";
import { articlePreviewRecord, newArticleRecord } from "./fixtures";
import { publishArticle, updateArticleDraft } from "./library";
import { saveAuthorProfile, upgradeAuthors, withArticleAuthors } from "./authors";
import { AuthorPicker } from "./author-picker";
import { CategoryPicker } from "./category-picker";
import { MissingReplyNote } from "./missing-reply-note";
import { PostEmailNote } from "./post-email-note";
import { publishWarning, type PublishWarning, type SampleTarget } from "./sample-content";
import { SampleContentDialog } from "./sample-content-dialog";
import type { AuthorProfile } from "./model";
import {
  changeContent,
  createRemoteCategory,
  createRemotePost,
  createRemoteTemplate,
  loadRemoteCategories,
  flushRemotePost,
  publishRemotePost,
  saveRemoteAuthor,
  selectRemoteCategory,
  useContentLibrary,
  type CategoryDirectory,
  type RemotePost,
} from "./store";
import { postEditorHref, usePosts, websiteArticles, type PostRow } from "@/dashboard/posts-api";
import { publicationPostsHref, welcomeEmailSettingsHref } from "@/lib/editor-routes";
import { articleEmailTemplate } from "./email-template";
import {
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
import type { BodyProps } from "./model";
import { useWorkspace } from "../components/editor/workspace-store";
import { loadArticleWebsite, loadRemoteWorkspace, type RemoteLoad } from "../components/editor/remote-workspace";
import { WebsitePreview } from "../components/editor/website-preview";
import { EmailPreview } from "../components/editor/email-preview";
import { EditorLoading } from "../components/editor/editor-loading";
import type { ArticleHeaderField, ArticleHeaderFieldStyle, EmailDetails, NewsletterData } from "../puck/newsletter/model";
import { EmailHeaderFieldInspector } from "./email-header-field-inspector";
import { ARTICLE_HEADER_FIELDS, emailArticleHeader, emailArticleSections, emailHeaderFieldStyle } from "../puck/newsletter/article-header";
import { api, ApiError } from "@/lib/api";
import { siteUrl, type ApiPublication } from "@/lib/publication";
import type { EmailFooterPublication } from "../puck/newsletter/footer";
import { openWelcomeDesign, type WelcomeDesign, type WelcomeSettings } from "./welcome-email";
import { initialNewsletter } from "../puck/newsletter/document";
import { newsletterConfig, NEWSLETTER_BLOCKS } from "../puck/newsletter/config";
import { EMAIL_COLUMN_TYPES } from "../puck/newsletter/render";
import { EmailLayoutControls } from "./email-layout-controls";
import { NewsletterLinkProvider } from "./newsletter-rich-text";
import { newsletterColumnSlots } from "./columns";
import { PostColumnsControls } from "./post-columns-controls";
import type { ColumnDevice, ColumnSlot } from "../puck/shared/columns";
import { websiteTemplates } from "../puck/website/templates/registry";
import { fallbackArticleLayout } from "../puck/website/defaults";
import { logoipsumSampleIssue } from "../puck/website/templates/logoipsum/article-preview";
import { logoipsumNewsletterTemplate } from "./logoipsum-newsletter";
import {
  NavigationRail,
  LayerTree,
  ElementsPanel,
  TextsPanel,
  UploadsPanel,
} from "../components/editor/editor-sidebar";
import { EditorIcon, type IconName } from "../components/editor/editor-icon";
import { ColorField, StyleInspector } from "../components/editor/style-inspector";
import type { BlockStyle, EditorTab } from "../components/editor/mock-data";
import {
  captureEditorSession,
  editorLayers,
  editorSlotContent,
} from "../components/editor/editor-document";
import type { EditorSession } from "../components/editor/editor-model";
import shell from "../components/editor/editor-shell.module.css";
import styles from "./newsletter-editor.module.css";

type Selection = { kind: "post" | "template"; id: string };
type EditorScope = "content" | "layout";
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
  return (
    <Puck
      config={config}
      data={seed.data}
      initialHistory={seed.history}
      ui={seed.ui ?? { itemSelector: null, itemExpanded: {} }}
      onChange={onChange}
      iframe={{ enabled: false }}
      dnd={{ enableDragHandle: false, behavior: "static" }}
      overrides={editorDragOverrides}
      permissions={
        writable
          ? undefined
          : { drag: false, insert: false, edit: false, delete: false, duplicate: false }
      }
      height="100dvh"
    >
      <NewsletterLinkProvider>
        <EditorDragProvider disabled={!writable} scope={scope}>{children}</EditorDragProvider>
      </NewsletterLinkProvider>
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
  } | null>(null);
  const [message, setMessage] = useState("");
  const [sampleWarning, setSampleWarning] = useState<(PublishWarning & { publish: () => void }) | null>(null);
  // `?goto=` is how the Posts list opens the block or field its own warning points at.
  const [goTo, setGoTo] = useState<SampleTarget | null>(() =>
    typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("goto"),
  );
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
  const sidebarRecords = remote?.postId ? [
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
          ...(remote?.live && !remote.changesNotLive && publicationSlug &&
              remoteSite?.state === "ready" && remoteSite.published && record.draft.publishOnWeb
            ? { publicHref: siteUrl(publicationSlug) + "/articles/" + encodeURIComponent(record.draft.slug) }
            : {}),
        },
    library.authors,
  );
  const design: NewsletterDesign = template
    ? (template.draft ?? template)
    : {
        name: article.templateName ?? "Newsletter",
        body: article.body,
        email:
          article.emailTemplate ?? articleEmailTemplate((workspace?.newsletter ?? initialNewsletter) as NewsletterData),
      };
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
      return updateArticleDraft(current, record.id, {
        ...draft,
        ...(next.body ? { body: next.body } : {}),
        ...(next.email ? { emailTemplate: next.email } : {}),
        ...(next.name !== undefined ? { templateName: next.name } : {}),
      });
    });
  }
  function choose(next: Selection) {
    if (remote) {
      if (selectionKey(next) === selectionKey(currentSelection)) return;
      const href = next.kind === "post"
        ? postEditorHref(remote.publicationId, next.id)
        : "/content?" + new URLSearchParams({ publication: remote.publicationId, template: next.id });
      void flushRemotePost().then(() => window.location.assign(href));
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
    if (remote) {
      setMessage("");
      createRemotePost(design, id)
        .then((postId) => window.location.assign(postEditorHref(remote.publicationId, postId)))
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
          design,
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
  function openPreview(kind: "web" | "email", value: NewsletterDesign) {
    setPreview({
      kind,
      article: { ...article, body: value.body, emailTemplate: value.email },
      email: value.email,
    });
  }
  function previewTemplate(value: NewsletterDesign, id: string) {
    const sample = id === logoipsumNewsletterTemplate.id ? logoipsumSampleIssue : undefined;
    setPreview({
      kind: "email",
      article: sample ?? {
        ...article,
        title: value.name,
        emailSubject: value.name,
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
    // Publishing with leftover template text is allowed, but only on purpose.
    const publishes = !template && (!remote || (!!remote.postId && remote.canPublish));
    if (publishes) {
      const warning = publishWarning(
        { ...article, body: value.body, emailTemplate: value.email },
        remote ? remote.everPublished : !!record.published,
      );
      if (warning) {
        setSampleWarning({ ...warning, publish: () => publish(value) });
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
        const emails = article.sendEmail !== false && !remote.everPublished;
        publishRemotePost()
          .then((result) =>
            setMessage(
              result === "review"
                ? "Sent for review. A Member can publish it."
                : "Post published." +
                    (emails ? " It’s now being emailed to your active subscribers." : ""),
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
          records={sidebarRecords}
          templates={saved}
          selected={currentSelection}
          saveLabel={state.status}
          error={state.error ?? (remote ? undefined : workspaceState?.error)}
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
              },
              customize: false,
            })
          }
          onPrimary={primary}
          onDownload={download}
          onRemember={remember}
          onView={setView}
          goTo={goTo}
          onWent={() => setGoTo(null)}
        />
      </NewsletterDocument>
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
            sampleWarning.publish();
          }}
          onClose={() => setSampleWarning(null)}
        />
      )}
      {startOpen && (
        <NewsletterStartDialog
          templates={saved}
          disabled={!state.writable}
          onUse={start}
          onEdit={edit}
          onClose={() => setStartOpen(false)}
          onPreview={previewTemplate}
        />
      )}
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
          publication={remote?.emailPublication}
          onClose={() => setPreview(null)}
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
  onStart: () => void;
  onUse: (design: NewsletterDesign, id?: string) => void;
  onEdit: (template: SavedNewsletterTemplate) => void;
  onTemplatePreview: (design: NewsletterDesign, id: string) => void;
  onSaveAs: (design: NewsletterDesign) => void;
  onDownload: () => void;
  onRemember: (sessions: DocumentSessions) => void;
  onView: (view: PostView) => void;
  /** A field or block to select, from the sample content warning. */
  goTo: SampleTarget | null;
  onWent: () => void;
};
type WelcomeMode = {
  publicationId: string;
  publication: EmailFooterPublication;
  href: string;
  saving: boolean;
  canLeave: () => boolean;
};
type InterfaceProps = {
  view: PostView;
  design: NewsletterDesign;
  article: ArticleDocument;
  saveLabel: string;
  error?: string;
  message: string;
  writable: boolean;
  onPreview: (kind: "web" | "email", design: NewsletterDesign) => void;
  onPrimary: (design: NewsletterDesign) => void;
} & ({ welcome?: never } & PostEditorProps | { welcome: WelcomeMode } & Partial<PostEditorProps>);

export function WelcomeEmailEditor({ publicationId, starter }: { publicationId: string; starter?: string }) {
  const path = "/publications/" + publicationId;
  const href = welcomeEmailSettingsHref(publicationId);
  const [loaded, setLoaded] = useState<{ publication: ApiPublication; settings: WelcomeSettings }>();
  const [error, setError] = useState("");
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
  return <WelcomeWorkspace path={path + "/welcome-email/design"} href={href} design={design} {...loaded} />;
}

function WelcomeWorkspace({ path, href, publication, settings, design }: {
  path: string;
  href: string;
  publication: ApiPublication;
  settings: WelcomeSettings;
  design: WelcomeDesign;
}) {
  const [revision, setRevision] = useState(settings.revision);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<NewsletterDesign>();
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
      const result = await api<WelcomeSettings>(path, {
        method: "PUT",
        body: { revision, design: { ...value, starter: design.starter } },
      });
      setRevision(result.revision);
      if (savingEdit === edits.current) {
        setDirty(false);
        setSaved(true);
      }
    } catch (problem) {
      setError(problem instanceof ApiError
        ? problem.fieldErrors[0]?.message ?? problem.message
        : problem instanceof Error ? problem.message : "Couldn’t save the welcome email.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <NewsletterDocument scope="layout" config={emailEditorConfig as Config}
        session={{ data: design.email, ui: {} }} writable onChange={markEdited}>
        <NewsletterSurface
          welcome={{
            publicationId: publication.id,
            publication: emailPublication,
            href,
            saving,
            canLeave: () => !saving && (!dirty || window.confirm("Leave without saving changes to the welcome email?")),
          }}
          contentSession={{ data: design.body, ui: {} }}
          onBodyChange={markEdited}
          view="email"
          design={design}
          article={article}
          saveLabel={saving ? "Saving…" : saved ? "Welcome email saved" : dirty ? "Unsaved changes" : "Welcome email"}
          error={error}
          message={saved ? "Welcome email saved." : ""}
          writable
          onPreview={(_, value) => setPreview(value)}
          onPrimary={(value) => void save(value)}
        />
      </NewsletterDocument>
      {preview && <EmailPreview data={preview.email} welcomeBody={preview.body}
        publication={emailPublication} onClose={() => setPreview(undefined)} />}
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
  return (
    <>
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
            if (event.target instanceof Element &&
                event.target.closest("[data-editor-drag-scope]") === event.currentTarget) {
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
    </>
  );
}

function EmailLayerSection({
  title, icon, item, active, onSelect, children, hasChildren, initiallyOpen = false, drag, bodyDrop,
}: {
  title: string;
  icon: IconName;
  item?: ComponentData;
  active: boolean;
  onSelect: () => void;
  children: React.ReactNode;
  hasChildren: boolean;
  initiallyOpen?: boolean;
  drag: LayoutControls["drag"];
  bodyDrop?: number;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const id = item?.props.id;
  return (
    <li>
      <div
        className={`${shell.layerRow} ${active ? shell.layerSelected : ""} ${open && hasChildren ? shell.layerOpen : ""}`}
        data-editor-drag-scope={bodyDrop === undefined ? "layout" : "content"}
        data-layer-id={bodyDrop === undefined ? id : undefined}
        data-layer-zone={bodyDrop === undefined ? undefined : "root:default-zone"}
        data-layer-index={bodyDrop}
        data-layer-target={bodyDrop === undefined ? undefined : "email-body:inside"}
      >
        {id && drag && !drag.disabled && (
          <button
            type="button"
            className={shell.layerDragHandle}
            aria-label={`Drag ${title}`}
            disabled={!drag.canDrag(id)}
            onPointerDownCapture={(event) => drag.begin(event, { id }, title)}
          >
            ⠿
          </button>
        )}
        <button
          type="button"
          className={shell.layerSelect}
          aria-label={`Select ${title}`}
          aria-pressed={active}
          onClick={onSelect}
        >
          <EditorIcon name={icon} size={15} />
          <span>{title}</span>
        </button>
        {hasChildren && (
          <button
            type="button"
            className={`${shell.layerExpand} ${open ? shell.chevronOpen : ""}`}
            aria-label={`${open ? "Collapse" : "Expand"} ${title}`}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <EditorIcon name="chevron" size={13} />
          </button>
        )}
      </div>
      {hasChildren && open && children}
    </li>
  );
}

function NewsletterInterface(props: InterfaceProps & { layoutEditor: LayoutControls }) {
  const bodyApi = useNewsletterPuck((state) => state);
  const bodyDrag = useLayerDrag();
  const emailApi = props.layoutEditor.api;
  const web = props.view === "web";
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
  const [panelOpen, setPanelOpen] = useState(true);
  const [canvasDevice, setCanvasDevice] = useState<ColumnDevice>("desktop");
  const phone = canvasDevice === "mobile";
  const [zoom, setZoom] = useState("100%");
  const [column, setColumn] = useState<ColumnSlot>("left");
  const [virtualHeader, setVirtualHeader] = useState(false);
  const pending = useRef<{ id: string; scope: EditorScope } | null>(null);
  const postList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    postList.current
      ?.querySelector<HTMLElement>('[data-active="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [props.selected?.id]);
  const blocks = layout ? NEWSLETTER_BLOCKS : BODY_BLOCKS;
  const current: NewsletterDesign = {
    name: props.design.name,
    email: emailApi.appState.data as NewsletterData,
    body: bodyApi.appState.data as BodyData,
  };
  const sections = emailArticleSections(current.email);
  const hasBodyMarker = !!sections.body;
  const bodyIndex = sections.body ? current.email.content.indexOf(sections.body) :
    sections.footer ? current.email.content.indexOf(sections.footer) : current.email.content.length;
  const extra = (item: ComponentData) =>
    item !== sections.header && item !== sections.body && item !== sections.footer;
  const openingBlocks = current.email.content.slice(0, bodyIndex).filter(extra);
  const headerLayers = props.welcome ? [] : openingBlocks;
  const openingBodyLayers = props.welcome ? openingBlocks : [];
  const footerLayers = current.email.content.slice(bodyIndex).filter(extra);
  const footerSocial = sections.footer?.props.social ?? [];
  const { visibility, styles: headerStyles, targetId, image: headerImage } = emailArticleHeader(current.email, !!props.welcome);
  const enabledHeaderFields = ARTICLE_HEADER_FIELDS.filter(
    ({ key }) => !props.welcome && visibility[key] && (key !== "headerText" || !!sections.header),
  );
  const fieldSelection = props.layoutEditor.headerField;
  const activeHeaderField = layout && fieldSelection &&
    (!selectedItem || selectedItem.props.id === targetId)
    ? enabledHeaderFields.find(({ key }) => key === fieldSelection)
    : undefined;
  const welcomeHeaderSelected = !!props.welcome && layout && fieldSelection === "cover" &&
    (!selectedItem || selectedItem.props.id === targetId);
  const primaryHeader = welcomeHeaderSelected || (layout && !activeHeaderField && (selectedItem
    ? selectedItem.props.id === sections.header?.props.id
    : virtualHeader));
  const inspectedHeader = props.welcome && primaryHeader
    ? { key: "cover" as const, label: "Email header" }
    : activeHeaderField;
  function focusOnDrag(drag: LayoutControls["drag"], scope: EditorScope): LayoutControls["drag"] {
    if (!drag) return null;
    return {
      ...drag,
      begin(event, source, label) {
        props.layoutEditor.onHeaderField(null);
        props.layoutEditor.onScope(scope);
        drag.begin(event, source, label);
      },
    };
  }
  const contentDrag = focusOnDrag(bodyDrag, "content");
  const emailDrag = focusOnDrag(props.layoutEditor.drag, "layout");
  const emailGroup = web ? undefined : {
    title: "Email layout blocks",
    blocks: NEWSLETTER_BLOCKS.filter((block) =>
      !(hasBodyMarker && block.type === "EmailArticleBody") &&
      !(props.welcome && sections.header && block.type === "EmailHeader"),
    ),
    drag: emailDrag,
  };
  const selector = selectedItem ? getSelectorForId(selectedItem.props.id) : undefined;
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
  function insert(type: string) {
    props.layoutEditor.onHeaderField(null);
    const layout = NEWSLETTER_BLOCKS.some((block) => block.type === type);
    if (!props.writable || (layout && web)) return;
    const { appState, selectedItem, dispatch, getSelectorForId } = layout ? emailApi : bodyApi;
    const selector = selectedItem ? getSelectorForId(selectedItem.props.id) : undefined;
    const scope = layout ? "layout" : "content";
    props.layoutEditor.onScope(scope);
    let zone = "root:default-zone";
    let index = appState.data.content.length;
    if (layout && type !== "EmailFooter") {
      const footer = appState.data.content.findIndex((item) => item.type === "EmailFooter");
      if (footer >= 0) index = footer;
    }
    if (selectedItem?.type === "BodyContainer") {
      zone = `${selectedItem.props.id}:content`;
      index = selectedItem.props.content.length;
    } else if (selectedItem?.type === "EmailFooter" && type === "EmailSocialLinks") {
      zone = `${selectedItem.props.id}:social`;
      index = selectedItem.props.social?.length ?? 0;
    } else if (
      selectedItem &&
      (selectedItem.type === "BodyColumns" ||
        (selectedItem.type === "EmailColumns" && EMAIL_COLUMN_TYPES.includes(type)))
    ) {
      const slots = newsletterColumnSlots(selectedItem.props);
      const slot = slots.includes(column) ? column : slots[0];
      zone = `${selectedItem.props.id}:${slot}`;
      index = selectedItem.props[slot]?.length ?? 0;
    } else if (
      selector &&
      (!layout || selector.zone === "root:default-zone" ||
        (selector.zone.endsWith(":social") ? type === "EmailSocialLinks" : EMAIL_COLUMN_TYPES.includes(type)))
    ) {
      zone = selector.zone;
      index = selector.index + 1;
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
  function renderLayers(scope: EditorScope, content: ComponentData[], nested = false) {
    const layout = scope === "layout";
    const editor = layout ? emailApi : bodyApi;
    const { ui } = editor.appState;
    return (
      <div data-editor-drag-scope={scope}>
        <LayerTree
          layers={editorLayers(content, layout ? NEWSLETTER_BLOCKS : BODY_BLOCKS)}
          depth={nested ? 1 : 0}
          rootDropTarget={!layout}
          selectedId={api === editor ? editor.selectedItem?.props.id ?? "" : ""}
          onSelect={(layer) => {
            setVirtualHeader(false);
            props.layoutEditor.onHeaderField(null);
            props.layoutEditor.onScope(scope);
            editor.dispatch({
              type: "setUi",
              ui: { itemSelector: editor.getSelectorForId(layer.id), field: { focus: null } },
            });
          }}
          expandedItems={ui.itemExpanded ?? {}}
          onExpand={(id, open) =>
            editor.dispatch({
              type: "setUi",
              ui: { itemExpanded: { ...ui.itemExpanded, [id]: open } },
            })
          }
        />
      </div>
    );
  }
  function selectSection(section: keyof typeof sections) {
    props.layoutEditor.onHeaderField(props.welcome && section === "header" ? "cover" : null);
    const item = sections[section];
    setVirtualHeader(section === "header" && !item);
    props.layoutEditor.onScope("layout");
    emailApi.dispatch({
      type: "setUi",
      ui: { itemSelector: item ? emailApi.getSelectorForId(item.props.id) : null },
    });
  }
  const isBodyMarker = selectedItem?.type === "EmailArticleBody";
  const actions = (
    <div className={shell.blockActions} aria-label="Selected block actions">
      <button
        disabled={!props.writable || !selector || selector.index === 0}
        aria-label="Move block up"
        onClick={() =>
          selector &&
          dispatch({
            type: "reorder",
            sourceIndex: selector.index,
            destinationIndex: selector.index - 1,
            destinationZone: selector.zone,
          })
        }
      >
        ↑
      </button>
      <button
        disabled={!props.writable || !selector || selector.index === siblings.length - 1}
        aria-label="Move block down"
        onClick={() =>
          selector &&
          dispatch({
            type: "reorder",
            sourceIndex: selector.index,
            destinationIndex: selector.index + 1,
            destinationZone: selector.zone,
          })
        }
      >
        ↓
      </button>
      <button
        disabled={!props.writable || isBodyMarker}
        onClick={() =>
          selector &&
          dispatch({
            type: "duplicate",
            sourceZone: selector.zone,
            sourceIndex: selector.index,
          })
        }
      >
        Duplicate
      </button>
      <button
        disabled={!props.writable || isBodyMarker}
        className={shell.deleteAction}
        onClick={() =>
          selector &&
          dispatch({
            type: "remove",
            zone: selector.zone,
            index: selector.index,
          })
        }
      >
        Delete
      </button>
    </div>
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
  const block = selectedItem
    ? {
        id: selectedItem.props.id,
        name: primaryHeader ? "Email header" : isBodyMarker ? "Email body" :
          layout && selectedItem.props.id === sections.footer?.props.id ? "Email footer" :
          selectedItem.props.name ?? selectedItem.type,
        kind:
          blocks.find((block) => block.type === selectedItem.type)?.kind ?? ("section" as const),
      }
    : undefined;
  const article = { ...props.article, body: current.body };
  function updateHeader(patch: Partial<EmailDetails>) {
    if (!props.writable) return;
    const root: NewsletterData["root"] = {
      ...current.email.root,
      props: { subject: "", preheader: "", ...current.email.root.props, ...patch },
    };
    emailApi.dispatch({ type: "replaceRoot", root });
  }
  function updateCanvasColor(canvasColor?: string) {
    props.layoutEditor.onScope("layout");
    updateHeader({ canvasColor });
  }
  function selectHeaderField(field: ArticleHeaderField) {
    props.layoutEditor.onHeaderField(field);
    props.layoutEditor.onScope("layout");
    emailApi.dispatch({
      type: "setUi",
      ui: { itemSelector: targetId ? emailApi.getSelectorForId(targetId) : null },
    });
  }
  function goToTarget(target: SampleTarget) {
    const colon = target.indexOf(":");
    const scope = target.slice(0, Math.max(0, colon));
    const id = colon < 0 ? "" : target.slice(colon + 1);
    const email = scope === "layout" || target === "banner";
    if (email && web) props.onView?.("email");
    setVirtualHeader(false);
    if (target === "banner") selectHeaderField("cover");
    else {
      const editor = email ? emailApi : bodyApi;
      props.layoutEditor.onHeaderField(null);
      props.layoutEditor.onScope(email ? "layout" : "content");
      editor.dispatch({
        type: "setUi",
        ui: { itemSelector: (id && editor.getSelectorForId(id)) || null, field: { focus: null } },
      });
      if (!id) {
        setTab("pages");
        setPanelOpen(true);
      }
    }
    // Once the selected layout or panel has rendered.
    setTimeout(() => {
      const element = document.querySelector<HTMLElement>(
        target === "banner" ? '[data-email-header-field="cover"]'
          : id ? `[data-puck-component="${CSS.escape(id)}"]` : `[data-post-field="${CSS.escape(target)}"]`,
      );
      element?.scrollIntoView({ block: "center" });
      if (!id) element?.focus();
    }, 100);
  }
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
  const metadataControls = (
    <fieldset className={styles.articleVisibility}>
      <legend>Show in email header</legend>
      {ARTICLE_HEADER_FIELDS.filter(({ key }) => key !== "headerText" || !!sections.header).map(({ key, label }) => (
        <label key={key}>
          <input
            type="checkbox"
            checked={visibility[key]}
            disabled={!props.writable}
            onChange={(event) => updateHeader({
              articleHeader: { ...current.email.root.props?.articleHeader, [key]: event.target.checked },
            })}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
  const hasWelcomeLetter = props.welcome && current.email.content.some((block) => block.type === "EmailText");
  const emptyBody = !current.body.content.length && !hasWelcomeLetter && (
    <div className={styles.emptyBody}>
      <h2>{props.welcome ? "Start your welcome email" : "Start your newsletter"}</h2>
      <p>Add a text block, image or columns.</p>
      <button onClick={() => insert("BodyText")}>
        ＋ Add text
      </button>
    </div>
  );
  return (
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
          className={`${shell.shell} ${styles.newsletterShell} ${!panelOpen ? shell.panelCollapsed : ""}`}
        >
          <Link
            href={props.welcome?.href ?? (props.remote ? backHref(props.remote) : "/")}
            className={shell.homeButton}
            aria-label={
              props.welcome ? "Back to welcome email settings" : props.remote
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
              void flushRemotePost().finally(() => window.location.assign(backHref(remote)));
            }}
          >
            <EditorIcon name="home" size={18} />
          </Link>
          <header className={shell.header}>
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
              aria-label={panelOpen ? "Collapse side panel" : "Expand side panel"}
              aria-expanded={panelOpen}
              aria-controls="editor-side-panel"
              onClick={() => setPanelOpen(!panelOpen)}
            >
              <EditorIcon name="panel" size={18} />
            </button>
            <div className={shell.headerBreadcrumb}>
              <span>{props.welcome ? "Settings" : "Newsletter"}</span>
              <span>/</span>
              <span>{props.welcome ? "Welcome email" : props.template ? "Template" : "Post"}</span>
              <span>/</span>
              <span>{title}</span>
            </div>
          </header>
          <div className={shell.publishToolbar}>
            <button
              className={shell.previewButton}
              aria-label={web ? "Preview website" : "Preview email"}
              onClick={() => props.onPreview(props.view, current)}
            >
              <EditorIcon name="play" size={18} />
            </button>
            <button
              className={shell.publishButton}
              disabled={
                !props.writable || !!props.welcome?.saving ||
                (!props.template &&
                  !!props.remote &&
                  !props.remote.canPublish &&
                  props.remote.inReview)
              }
              onClick={() => props.onPrimary(current)}
            >
              {props.welcome ? props.welcome.saving ? "Saving…" : "Save welcome email" : props.template
                ? "Save template"
                : props.remote
                  ? props.remote.viewOnly
                    ? "View only"
                    : !props.remote.canPublish
                    ? props.remote.inReview
                      ? "In review"
                      : "Send for review"
                    : props.remote.live
                      ? "Publish changes"
                      : !props.remote.everPublished && article.sendEmail !== false
                        ? "Publish and email"
                        : "Publish"
                  : props.recordPublished
                    ? "Update locally"
                    : "Publish locally"}
            </button>
          </div>
          <NavigationRail
            emailOnly={!!props.welcome}
            tab={tab}
            panelOpen={panelOpen}
            onTab={(next) => {
              if (tab === next && panelOpen) setPanelOpen(false);
              else {
                setTab(next);
                setPanelOpen(true);
              }
            }}
          />
          {panelOpen && (
            <aside
              id="editor-side-panel"
              className={shell.sidebar}
              aria-label="Newsletter pages and layers panel"
            >
              {tab === "pages" ? (
                <>
                  {!props.welcome && <>
                  <div className={shell.websiteTools}>
                    <button disabled={!props.writable} onClick={() => leave(props.onStart)}>
                      ＋ New post
                    </button>
                    <button disabled={!props.writable} onClick={() => props.onSaveAs(current)}>
                      Save as template
                    </button>
                  </div>
                  <section className={shell.pagesSection}>
                    <div className={shell.sectionHeading}>
                      <strong>{props.template ? "My templates" : "Posts"}</strong>
                      <button
                        className={shell.addSmall}
                        aria-label="Create post"
                        disabled={!props.writable}
                        onClick={() => leave(props.onStart)}
                      >
                        <EditorIcon name="plus" size={14} />
                      </button>
                    </div>
                    <div ref={postList} className={styles.postList}>
                      {(props.template
                        ? props.templates.map((item) => ({
                            id: item.id,
                            name: item.name,
                          }))
                        : props.records
                      ).map((item) => (
                        <button
                          key={item.id}
                          data-active={item.id === props.selected.id}
                          className={`${shell.pageRow} ${item.id === props.selected.id ? shell.pageActive : ""}`}
                          aria-pressed={item.id === props.selected.id && !selectedItem}
                          onClick={() =>
                            chooseDocument({
                              kind: props.template ? "template" : "post",
                              id: item.id,
                            })
                          }
                        >
                          <EditorIcon name={props.template ? "templates" : "mail"} size={14} />
                          <span>{item.name}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                  </>}
                  {!web && !props.template && (
                    <section className={shell.emailDetails}>
                      <h2>Email details</h2>
                      <label>
                        Subject
                        <input
                          data-post-field="subject"
                          value={props.welcome ? current.email.root.props?.subject ?? "" : props.article.emailSubject}
                          placeholder={props.welcome ? "Welcome to " + props.welcome.publication.name : props.article.title}
                          maxLength={200}
                          disabled={!props.writable}
                          onChange={(event) => props.welcome
                            ? updateHeader({ subject: event.target.value })
                            : props.onArticle({ emailSubject: event.target.value })}
                        />
                      </label>
                      <label>
                        Preview text
                        <textarea
                          data-post-field="preheader"
                          value={props.welcome ? current.email.root.props?.preheader ?? "" : props.article.emailPreheader}
                          disabled={!props.writable}
                          maxLength={300}
                          onChange={(event) => props.welcome
                            ? updateHeader({ preheader: event.target.value })
                            : props.onArticle({ emailPreheader: event.target.value })}
                        />
                      </label>
                    </section>
                  )}
                  {!web && (
                    <section className={shell.emailDetails} aria-label="Canvas styling">
                      <h2>Canvas styling</h2>
                      <fieldset className={styles.bodyInspectorFields} disabled={!props.writable}>
                        <ColorField label="Canvas color" value={current.email.root.props?.canvasColor ?? "#FFFFFF"}
                          onChange={updateCanvasColor} />
                        {current.email.root.props?.canvasColor !== undefined && (
                          <button type="button" className={styles.mediaAction}
                            onClick={() => updateCanvasColor()}>Reset canvas color</button>
                        )}
                      </fieldset>
                    </section>
                  )}
                  <section className={shell.layersSection}>
                    <div className={shell.sectionHeading}>
                      <strong>Layers</strong>
                    </div>
                    {web ? (
                      <EditorDragScope value={contentDrag}>
                        {renderLayers("content", current.body.content)}
                      </EditorDragScope>
                    ) : (
                      <ul className={shell.layerTree} aria-label="Email layers">
                        <EmailLayerSection
                          title="Email header"
                          icon={props.welcome ? "image" : "text"}
                          item={sections.header}
                          active={primaryHeader}
                          onSelect={() => selectSection("header")}
                          hasChildren={!!(enabledHeaderFields.length || headerLayers.length)}
                          initiallyOpen
                          drag={emailDrag}
                        >
                          {!!enabledHeaderFields.length && (
                            <ul className={shell.layerTree} aria-label="Email header fields">
                              {enabledHeaderFields.map(({ key, label }) => (
                                <li key={key}>
                                  <div
                                    className={`${shell.layerRow} ${activeHeaderField?.key === key ? shell.layerSelected : ""}`}
                                    style={{ paddingLeft: 26 }}
                                  >
                                    <button
                                      type="button"
                                      className={shell.layerSelect}
                                      aria-label={`Select ${label}`}
                                      aria-pressed={activeHeaderField?.key === key}
                                      onClick={() => selectHeaderField(key)}
                                    >
                                      <EditorIcon name={key === "cover" ? "image" : "text"} size={15} />
                                      <span>{label}</span>
                                    </button>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}
                          <EditorDragScope value={emailDrag}>
                            {renderLayers("layout", headerLayers, true)}
                          </EditorDragScope>
                        </EmailLayerSection>
                        <EmailLayerSection
                          title="Email body"
                          icon="section"
                          item={sections.body}
                          active={layout && isBodyMarker}
                          onSelect={() => selectSection("body")}
                          hasChildren={!!(openingBodyLayers.length || current.body.content.length)}
                          initiallyOpen
                          drag={emailDrag}
                          bodyDrop={contentDrag?.dragging ? current.body.content.length : undefined}
                        >
                          <EditorDragScope value={emailDrag}>
                            {renderLayers("layout", openingBodyLayers, true)}
                          </EditorDragScope>
                          <EditorDragScope value={contentDrag}>
                            {renderLayers("content", current.body.content, true)}
                          </EditorDragScope>
                        </EmailLayerSection>
                        <EmailLayerSection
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
                        </EmailLayerSection>
                      </ul>
                    )}
                  </section>
                </>
              ) : tab === "templates" && !props.welcome ? (
                <NewsletterTemplateLibrary
                  compact
                  templates={props.templates}
                  disabled={!props.writable}
                  onUse={(design, id) => leave(() => props.onUse(design, id))}
                  onEdit={(item) => leave(() => props.onEdit(item))}
                  onPreview={props.onTemplatePreview}
                />
              ) : tab === "elements" ? (
                <EditorDragScope value={contentDrag}>
                  <ElementsPanel
                    blocks={BODY_BLOCKS}
                    newsletter={false}
                    onInsert={insert}
                    additionalGroup={emailGroup}
                  />
                </EditorDragScope>
              ) : tab === "texts" ? (
                <EditorDragScope value={contentDrag}>
                  <TextsPanel blocks={BODY_BLOCKS} onInsert={insert} additionalGroup={emailGroup} />
                </EditorDragScope>
              ) : (
                <UploadsPanel website={false} />
              )}
            </aside>
          )}
          <main className={shell.workspace} aria-label="Newsletter editor workspace">
            {(props.error || props.message) && (
              <div className={shell.saveNotice} role="status">
                <span>{props.error ?? props.message}</span>
                {props.error && <button onClick={props.onDownload}>Download draft</button>}
              </div>
            )}
            <div className={shell.workspaceTop}>
              {!props.welcome && <div className={styles.paneSwitch} role="group" aria-label="Post view">
                {(["email", "web"] as const).map((view) => (
                  <button
                    type="button"
                    key={view}
                    aria-pressed={props.view === view}
                    onClick={() => {
                      if (view === props.view) return;
                      // The rich-text canvas moves between layouts. Clear its old field focus
                      // so initialising the new inline editor doesn't add a history entry.
                      bodyApi.dispatch({ type: "setUi", ui: { field: { focus: null } } });
                      emailApi.dispatch({ type: "setUi", ui: { field: { focus: null } } });
                      setVirtualHeader(false);
                      props.layoutEditor.onHeaderField(null);
                      if (view === "web") props.layoutEditor.onScope("content");
                      if (view === "email" && canvasDevice === "tablet") setCanvasDevice("desktop");
                      props.onView(view);
                    }}
                  >
                    {view === "email" ? "Email" : "Web"}
                  </button>
                ))}
              </div>}
              <div className={shell.canvasTools}>
                <div className={shell.historyControls}>
                  <button
                    aria-label="Undo"
                    title={layout ? "Undo email layout change" : "Undo content change"}
                    disabled={!history.hasPast || !props.writable}
                    onClick={() => moveHistory("back")}
                  >
                    ↶
                  </button>
                  <button
                    aria-label="Redo"
                    title={layout ? "Redo email layout change" : "Redo content change"}
                    disabled={!history.hasFuture || !props.writable}
                    onClick={() => moveHistory("forward")}
                  >
                    ↷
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
                  {web && (
                    <button aria-label="Tablet canvas" aria-pressed={canvasDevice === "tablet"}
                      onClick={() => setCanvasDevice("tablet")}>
                      <EditorIcon name="tablet" size={14} />
                    </button>
                  )}
                  <button
                    aria-label="Phone canvas"
                    aria-pressed={phone}
                    onClick={() => setCanvasDevice("mobile")}
                  >
                    <EditorIcon name="phone" size={14} />
                  </button>
                </div>
              </div>
            </div>
            <div className={shell.liveCanvasArea} data-budgetly-canvas-scroll>
              <div
                data-budgetly-canvas
                className={`${shell.liveCanvas} ${web ? "" : shell.newsletterArtboard} ${phone ? shell.phoneArtboard : canvasDevice === "tablet" ? shell.tabletArtboard : ""}`}
                style={{ zoom: Number.parseInt(zoom) / 100 }}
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
            <footer className={shell.workspaceFooter}>
              <span className={shell.workspaceStatus}>
                <span className={shell.previewDot} />
                {props.saveLabel}
              </span>
              <span className={shell.workspaceFooterPage}>
                {props.welcome ? "Welcome email" : props.template ? "Template draft" : "Post draft"}
              </span>
              <div className={shell.zoomControl}>
                <select
                  aria-label="Canvas zoom"
                  value={zoom}
                  onChange={(event) => setZoom(event.target.value)}
                >
                  <option>75%</option>
                  <option>100%</option>
                  <option>125%</option>
                </select>
              </div>
            </footer>
          </main>
          {inspectedHeader ? (
            <aside className={shell.inspector} aria-label={props.welcome ? "Email header image settings" : "Email header field styles"}>
              <div className={shell.selectionHeading}>
                <EditorIcon name={inspectedHeader.key === "cover" ? "image" : "text"} size={15} />
                <span>{inspectedHeader.label}</span>
              </div>
              <div className={shell.inspectorScroll}>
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
                  headerText={inspectedHeader.key === "headerText" ? String(sections.header?.props.text ?? "") : undefined}
                  onHeaderText={(text) => replace({ text })}
                  welcome={!!props.welcome}
                  publicationId={props.welcome?.publicationId ?? props.remote?.publicationId}
                  image={headerImage ?? {
                    src: visibility.cover ? article.image : "",
                    alt: visibility.cover && article.image ? article.title : "",
                  }}
                  onImage={(articleHeaderImage) => updateHeader({ articleHeaderImage })}
                />
              </div>
              <footer className={shell.inspectorFoot}>{props.saveLabel}</footer>
            </aside>
          ) : selectedItem && block && layout ? (
            <StyleInspector
              key={block.id}
              live
              email
              saveLabel={props.saveLabel}
              block={block}
              blockType={selectedItem.type}
              value={selectedItem.props.style as BlockStyle}
              onChange={(patch) => replace({ style: { ...selectedItem.props.style, ...patch } })}
              content={primaryHeader && !props.welcome ? undefined : {
                name: selectedItem.props.name ?? block.name,
                ...("text" in selectedItem.props && !selectedItem.props.inlineContent
                  ? { text: String(selectedItem.props.text) } : {}),
                ...("src" in selectedItem.props ? { src: String(selectedItem.props.src) } : {}),
                ...("unsubscribeLabel" in selectedItem.props
                  ? {
                      unsubscribeLabel: String(selectedItem.props.unsubscribeLabel),
                      unsubscribeUrl: String(selectedItem.props.unsubscribeUrl),
                    }
                  : {}),
              }}
              onContentChange={replace}
              actions={actions}
              extra={
                <>
                  {columnPicker}
                  <EmailLayoutControls type={selectedItem.type} value={selectedItem.props} onChange={replace} />
                  {primaryHeader && !props.welcome && metadataControls}
                </>
              }
            />
          ) : (
            <aside
              className={shell.inspector}
              aria-label={selectedItem ? "Block properties" : "Newsletter details"}
            >
              <div className={shell.selectionHeading}>
                <EditorIcon name={block?.kind ?? "settings"} size={15} />
                <span>
                  {primaryHeader ? "Email header" : block?.name ?? (props.welcome ? "Welcome email" : props.template ? "Template settings" : "Post settings")}
                </span>
              </div>
              {selectedItem && (
                <>
                  {actions}
                  {columnPicker}
                </>
              )}
              <div className={shell.inspectorScroll}>
                {selectedItem ? (
                  <>
                  {selectedItem.type === "BodyColumns" && (
                    <fieldset className={styles.bodyInspectorFields} disabled={!props.writable}>
                      <PostColumnsControls key={selectedItem.props.id} value={selectedItem.props} onChange={replace} />
                    </fieldset>
                  )}
                  <BodyInspector
                    key={selectedItem.props.id}
                    type={selectedItem.type as keyof BodyProps}
                    value={selectedItem.props}
                    onChange={replace}
                    disabled={!props.writable}
                  />
                  </>
                ) : (
                  props.welcome ? <div className={styles.details}>
                    <p>Use {"{{first_name}}"} in the message for a personal greeting. Preview uses a sample reader.</p>
                  </div> : primaryHeader ? metadataControls : <NewsletterDetails {...props} design={current} />
                )}
              </div>
              <footer className={shell.inspectorFoot}>{props.saveLabel}</footer>
            </aside>
          )}
        </div>
    </NewsletterCanvasContext.Provider>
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
                    (article.sendEmail !== false && article.publishOnWeb === false)
                  }
                  onChange={(event) => props.onArticle({ sendEmail: event.target.checked })}
                />
                Email
              </label>
              {props.remote.postId && (props.remote.everPublished || article.sendEmail !== false) && (
                <PostEmailNote
                  key={props.remote.postId}
                  publicationId={props.remote.publicationId}
                  postId={props.remote.postId}
                  published={props.remote.everPublished}
                  canReadResults={props.remote.canReadResults}
                />
              )}
              {props.remote.postId && props.remote.canEditSettings && (
                <MissingReplyNote
                  publicationId={props.remote.publicationId}
                  sendEmail={article.sendEmail}
                  everPublished={props.remote.everPublished}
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
