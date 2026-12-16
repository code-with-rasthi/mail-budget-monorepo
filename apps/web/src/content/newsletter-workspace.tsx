"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Puck, createUsePuck, type Config, type Data } from "@puckeditor/core";
import { EditorDragProvider, editorDragOverrides } from "@/components/editor/editor-drag";
import "@puckeditor/core/puck.css";
import { bodyConfig, BODY_BLOCKS } from "./config";
import type { ArticleDocument, BodyData, NewsletterDesign, SavedNewsletterTemplate } from "./model";
import { articlePreviewRecord, newArticleRecord } from "./fixtures";
import { publishArticle, updateArticleDraft } from "./library";
import { saveAuthorProfile, upgradeAuthors, withArticleAuthors } from "./authors";
import { AuthorPicker } from "./author-picker";
import type { AuthorProfile } from "./model";
import {
  changeContent,
  createRemotePost,
  createRemoteTemplate,
  flushRemotePost,
  publishRemotePost,
  saveRemoteAuthor,
  useContentLibrary,
  type RemotePost,
} from "./store";
import { postEditorHref, usePosts, websiteArticles } from "@/dashboard/posts-api";
import { publicationPostsHref } from "@/lib/editor-routes";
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
import { NewsletterCanvasContext } from "./canvas";
import { EmailArticleContext } from "./email-context";
import { BodyInspector } from "./body-inspector";
import type { BodyProps } from "./model";
import { useWorkspace, changeWorkspace } from "../components/editor/workspace-store";
import { WebsitePreview } from "../components/editor/website-preview";
import { EmailPreview } from "../components/editor/email-preview";
import { EditorLoading } from "../components/editor/editor-loading";
import type { NewsletterData } from "../puck/newsletter/model";
import { newsletterConfig, NEWSLETTER_BLOCKS } from "../puck/newsletter/config";
import { EMAIL_COLUMN_TYPES } from "../puck/newsletter/render";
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
import { EditorIcon } from "../components/editor/editor-icon";
import { StyleInspector } from "../components/editor/style-inspector";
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
type Pane = "body" | "email";
const useNewsletterPuck = createUsePuck();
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
}: {
  session: EditorSession;
  config: Config;
  onChange: (data: Data) => void;
  children: React.ReactNode;
  writable: boolean;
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
      <EditorDragProvider disabled={!writable}>{children}</EditorDragProvider>
    </Puck>
  );
}

export function ContentEditor({ onWebsite }: { onWebsite?: () => void }) {
  const router = useRouter();
  const state = useContentLibrary();
  const { load: publicationPosts } = usePosts(state?.remote?.publicationId, !!state?.remote?.postId);
  const workspaceState = useWorkspace();
  const workspace = workspaceState?.workspace;
  const [selection, setSelection] = useState<Selection | null>(null);
  const [pane, setPane] = useState<Pane>("body");
  const [sessions, setSessions] = useState<Record<string, EditorSession>>({});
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
  useEffect(() => {
    if (!state?.writable) return;
    try {
      changeContent(upgradeAuthors);
    } catch {
      /* Storage state exposes recovery instructions. */
    }
  }, [state?.writable, state?.library]);
  useEffect(() => {
    if (!workspace || !state?.writable || state.library.templates !== undefined) return;
    try {
      changeContent((library) =>
        upgradeNewsletterTemplates(library, workspace.newsletter as NewsletterData),
      );
    } catch {
      /* The repository reports storage failures without discarding the draft. */
    }
  }, [workspace, state?.writable, state?.library.templates]);
  if (!state || !workspaceState || state.blocked === "loading") return <EditorLoading />;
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
  const remote = state.remote;
  if (!workspace)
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
  const realPosts = publicationPosts.state === "ready" ? publicationPosts.rows : [];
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
  const remotePreviewPosts = remote ? {
    publicationId: remote.publicationId,
    articles: websiteArticles(realPosts, remote.publicationId),
  } : undefined;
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
      : record.draft,
    library.authors,
  );
  const design: NewsletterDesign = template
    ? (template.draft ?? template)
    : {
        name: article.templateName ?? "Newsletter",
        body: article.body,
        email:
          article.emailTemplate ?? articleEmailTemplate(workspace.newsletter as NewsletterData),
      };
  const documentKey = `${selectionKey(currentSelection)}:${pane}`;
  const act = (action: () => void) => {
    setMessage("");
    try {
      action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The change could not be saved.");
    }
  };
  function updateDesign(next: NewsletterDesign) {
    changeContent((current) =>
      template
        ? updateNewsletterTemplateDraft(current, template.id, next)
        : updateArticleDraft(current, record.id, {
            ...current.records.find((item) => item.id === record.id)!.draft,
            body: next.body,
            emailTemplate: next.email,
            templateName: next.name,
          }),
    );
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
    setPane("body");
    setMessage("");
  }
  function remember(session: EditorSession) {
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
      setPane("body");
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
    link.download = "budgetly-newsletters.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function primary(value: NewsletterDesign) {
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
                ? "Sent to an editor for review."
                : "Post published." +
                    (article.sendEmail
                      ? " Email sending isn’t connected yet, so no email was sent."
                      : ""),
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
  function openWebsite() {
    if (remote) {
      void flushRemotePost().finally(() =>
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load: the editors keep their state per page load
        window.location.assign("/editor?publication=" + remote.publicationId),
      );
      return;
    }
    if (onWebsite) {
      onWebsite();
      return;
    }
    changeWorkspace(
      (current) =>
        current.activeView === "newsletter" ? { ...current, activeView: "page:home" } : current,
      true,
    );
    router.push("/editor?local=1");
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
        <button type="button" disabled={!state.writable} onClick={() => start(blankNewsletterDesign())}>
          New local draft
        </button>
        {message && <p role="alert">{message}</p>}
        <Link href="/dashboard/posts">Publication posts</Link>
        <button type="button" onClick={openWebsite}>Local website drafts</button>
      </main>
    );
  }
  return (
    <>
      <NewsletterDocument
        key={documentKey}
        writable={state.writable}
        config={(pane === "body" ? bodyConfig : newsletterConfig) as Config}
        session={
          sessions[documentKey] ?? {
            data: pane === "body" ? design.body : design.email,
            ui: { itemSelector: null, itemExpanded: {} },
          }
        }
        onChange={(data) => {
          try {
            updateDesign(
              pane === "body"
                ? { ...design, body: data as BodyData }
                : { ...design, email: data as NewsletterData },
            );
          } catch (error) {
            setMessage(error instanceof Error ? error.message : "Draft could not be saved.");
          }
        }}
      >
        <NewsletterInterface
          key={`${documentKey}-ui`}
          pane={pane}
          design={design}
          article={article}
          authors={library.authors ?? []}
          onSaveAuthor={(profile) =>
            remote
              ? void saveRemoteAuthor(profile).catch((error: Error) => setMessage(error.message))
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
          error={state.error ?? workspaceState.error}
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
          onWebsite={openWebsite}
          onRemember={remember}
          onPane={setPane}
        />
      </NewsletterDocument>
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
                  setPane("body");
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
            setPane("body");
            setNameDialog(null);
            setMessage("Saved to My templates.");
          }}
        />
      )}
      {preview?.kind === "email" && (
        <EmailPreview
          data={preview.email}
          article={preview.article}
          onClose={() => setPreview(null)}
        />
      )}
      {preview?.kind === "web" && (
        <WebsitePreview
          data={
            workspace.articleTemplate ??
            websiteTemplates.get(workspace.templateId)?.articleTemplate ??
            fallbackArticleLayout
          }
          articleTemplate={
            workspace.articleTemplate ??
            websiteTemplates.get(workspace.templateId)?.articleTemplate ??
            fallbackArticleLayout
          }
          article={preview.article}
          publicationPosts={remotePreviewPosts}
          parts={workspace.parts}
          pages={workspace.pages}
          onClose={() => setPreview(null)}
        />
      )}
    </>
  );
}

type InterfaceProps = {
  pane: Pane;
  design: NewsletterDesign;
  article: ArticleDocument;
  authors: AuthorProfile[];
  onSaveAuthor: (profile: AuthorProfile) => void;
  template?: SavedNewsletterTemplate;
  /** Set when the post comes from the API. */
  remote?: RemotePost;
  recordPublished: boolean;
  publishedSlug?: string;
  records: { id: string; name: string; published: boolean }[];
  templates: SavedNewsletterTemplate[];
  selected: Selection;
  saveLabel: string;
  error?: string;
  message: string;
  writable: boolean;
  onDesign: (design: NewsletterDesign) => void;
  onArticle: (patch: Partial<ArticleDocument>) => void;
  onChoose: (selection: Selection) => void;
  onStart: () => void;
  onUse: (design: NewsletterDesign, id?: string) => void;
  onEdit: (template: SavedNewsletterTemplate) => void;
  onPreview: (kind: "web" | "email", design: NewsletterDesign) => void;
  onTemplatePreview: (design: NewsletterDesign, id: string) => void;
  onSaveAs: (design: NewsletterDesign) => void;
  onPrimary: (design: NewsletterDesign) => void;
  onDownload: () => void;
  onWebsite: () => void;
  onRemember: (session: EditorSession) => void;
  onPane: (pane: Pane) => void;
};
function NewsletterInterface(props: InterfaceProps) {
  const api = useNewsletterPuck((state) => state);
  const { appState, selectedItem, dispatch, getSelectorForId, getItemById, history } = api;
  const [tab, setTab] = useState<EditorTab>("pages");
  const [panelOpen, setPanelOpen] = useState(true);
  const [phone, setPhone] = useState(false);
  const [zoom, setZoom] = useState("100%");
  const [column, setColumn] = useState<"left" | "right">("left");
  const pending = useRef<string | null>(null);
  const postList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    postList.current
      ?.querySelector<HTMLElement>('[data-active="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [props.selected.id]);
  const layout = props.pane === "email";
  const blocks = layout ? NEWSLETTER_BLOCKS : BODY_BLOCKS;
  const current: NewsletterDesign = layout
    ? { ...props.design, email: appState.data as NewsletterData }
    : { ...props.design, body: appState.data as BodyData };
  const selector = selectedItem ? getSelectorForId(selectedItem.props.id) : undefined;
  const siblings = selector ? editorSlotContent(appState.data, selector.zone, getItemById) : [];
  const layers = editorLayers(appState.data.content, blocks);
  const title = props.template ? current.name : props.article.title;
  const leave = (action: () => void) => {
    props.onDesign(current);
    props.onRemember(captureEditorSession(api));
    action();
  };
  const chooseDocument = (next: Selection) =>
    leave(() => {
      dispatch({ type: "setUi", ui: { itemSelector: null } });
      props.onChoose(next);
    });
  useEffect(() => {
    if (!pending.current) return;
    const item = getSelectorForId(pending.current);
    if (item) {
      dispatch({ type: "setUi", ui: { itemSelector: item } });
      pending.current = null;
    }
  }, [appState.data, getSelectorForId, dispatch]);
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
    if (!props.writable) return;
    let zone = "root:default-zone";
    let index = appState.data.content.length;
    if (layout && type !== "EmailFooter") {
      const footer = appState.data.content.findIndex((item) => item.type === "EmailFooter");
      if (footer >= 0) index = footer;
    }
    if (selectedItem?.type === "BodyContainer") {
      zone = `${selectedItem.props.id}:content`;
      index = selectedItem.props.content.length;
    } else if (
      selectedItem &&
      (selectedItem.type === "BodyColumns" ||
        (selectedItem.type === "EmailColumns" && EMAIL_COLUMN_TYPES.includes(type)))
    ) {
      zone = `${selectedItem.props.id}:${column}`;
      index = selectedItem.props[column].length;
    } else if (
      selector &&
      (!layout || selector.zone === "root:default-zone" || EMAIL_COLUMN_TYPES.includes(type))
    ) {
      zone = selector.zone;
      index = selector.index + 1;
    }
    const id = crypto.randomUUID();
    pending.current = id;
    dispatch({
      type: "insert",
      componentType: type,
      destinationZone: zone,
      destinationIndex: index,
      id,
    });
  }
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
        disabled={!props.writable}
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
        disabled={!props.writable}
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
        {(["left", "right"] as const).map((side) => (
          <button key={side} aria-pressed={column === side} onClick={() => setColumn(side)}>
            {side === "left" ? "Left" : "Right"}
          </button>
        ))}
      </div>
    ) : null;
  const block = selectedItem
    ? {
        id: selectedItem.props.id,
        name: selectedItem.props.name ?? selectedItem.type,
        kind:
          blocks.find((block) => block.type === selectedItem.type)?.kind ?? ("section" as const),
      }
    : undefined;
  return (
    <EmailArticleContext.Provider value={{ ...props.article, body: current.body }}>
      <NewsletterCanvasContext.Provider value={{ email: current.email, article: props.article }}>
        <div
          className={`${shell.shell} ${styles.newsletterShell} ${!panelOpen ? shell.panelCollapsed : ""}`}
        >
          <Link
            href={props.remote ? backHref(props.remote) : "/"}
            className={shell.homeButton}
            aria-label={
              props.remote
                ? props.remote.postId
                  ? "Back to your posts"
                  : "Back to your email templates"
                : "Back to Budgetly"
            }
            onClick={(event) => {
              const remote = props.remote;
              if (!remote) return;
              event.preventDefault();
              void flushRemotePost().finally(() => window.location.assign(backHref(remote)));
            }}
          >
            <EditorIcon name="home" size={18} />
          </Link>
          <header className={shell.header}>
            <div className={shell.templatePicker}>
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
              <EditorIcon name="chevron" size={13} />
            </div>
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
              <span>Newsletter</span>
              <span>/</span>
              <span>{props.template ? "Template" : "Post"}</span>
              <span>/</span>
              <span>{title}</span>
            </div>
          </header>
          <div className={shell.publishToolbar}>
            <button
              className={shell.previewButton}
              aria-label="Preview email"
              onClick={() => props.onPreview("email", current)}
            >
              <EditorIcon name="play" size={18} />
            </button>
            <button
              className={shell.publishButton}
              disabled={
                !props.writable ||
                (!props.template &&
                  !!props.remote &&
                  !props.remote.canPublish &&
                  props.remote.inReview)
              }
              onClick={() => props.onPrimary(current)}
            >
              {props.template
                ? "Save template"
                : props.remote
                  ? !props.remote.canPublish
                    ? props.remote.inReview
                      ? "In review"
                      : "Send for review"
                    : props.remote.live
                      ? "Publish changes"
                      : "Publish"
                  : props.recordPublished
                    ? "Update locally"
                    : "Publish locally"}
            </button>
          </div>
          <NavigationRail
            mode="newsletter"
            tab={tab}
            panelOpen={panelOpen}
            onTab={(next) => {
              if (tab === next && panelOpen) setPanelOpen(false);
              else {
                setTab(next);
                setPanelOpen(true);
              }
            }}
            onMode={(mode) => {
              if (mode === "website") leave(props.onWebsite);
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
                  {!props.template && (
                    <section className={shell.emailDetails}>
                      <h2>Email details</h2>
                      <label>
                        Subject
                        <input
                          value={props.article.emailSubject}
                          placeholder={props.article.title}
                          disabled={!props.writable}
                          onChange={(event) =>
                            props.onArticle({
                              emailSubject: event.target.value,
                            })
                          }
                        />
                      </label>
                      <label>
                        Preview text
                        <textarea
                          value={props.article.emailPreheader}
                          disabled={!props.writable}
                          onChange={(event) =>
                            props.onArticle({
                              emailPreheader: event.target.value,
                            })
                          }
                        />
                      </label>
                    </section>
                  )}
                  <section className={shell.layersSection}>
                    <div className={shell.sectionHeading}>
                      <strong>Layers</strong>
                      <span>{layers.length}</span>
                    </div>
                    <LayerTree
                      layers={layers}
                      selectedId={selectedItem?.props.id ?? ""}
                      onSelect={(layer) =>
                        dispatch({
                          type: "setUi",
                          ui: { itemSelector: getSelectorForId(layer.id) },
                        })
                      }
                      expandedItems={appState.ui.itemExpanded ?? {}}
                      onExpand={(id, open) =>
                        dispatch({
                          type: "setUi",
                          ui: {
                            itemExpanded: {
                              ...appState.ui.itemExpanded,
                              [id]: open,
                            },
                          },
                        })
                      }
                    />
                  </section>
                </>
              ) : tab === "templates" ? (
                <NewsletterTemplateLibrary
                  compact
                  templates={props.templates}
                  disabled={!props.writable}
                  onUse={(design, id) => leave(() => props.onUse(design, id))}
                  onEdit={(item) => leave(() => props.onEdit(item))}
                  onPreview={props.onTemplatePreview}
                />
              ) : tab === "elements" ? (
                <ElementsPanel
                  blocks={blocks}
                  newsletter={layout}
                  onInsert={insert}
                  note="Select a container or column to insert inside it. Otherwise, add after the selected block."
                />
              ) : tab === "texts" ? (
                <TextsPanel blocks={blocks} onInsert={insert} />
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
              <div className={styles.paneSwitch} role="group" aria-label="Newsletter editing area">
                {(["body", "email"] as const).map((pane) => (
                  <button
                    key={pane}
                    aria-pressed={props.pane === pane}
                    onClick={() => leave(() => props.onPane(pane))}
                  >
                    {pane === "body" ? "Content" : "Email layout"}
                  </button>
                ))}
              </div>
              <div className={shell.canvasTools}>
                <div className={shell.historyControls}>
                  <button
                    aria-label="Undo"
                    disabled={!history.hasPast || !props.writable}
                    onClick={history.back}
                  >
                    ↶
                  </button>
                  <button
                    aria-label="Redo"
                    disabled={!history.hasFuture || !props.writable}
                    onClick={history.forward}
                  >
                    ↷
                  </button>
                </div>
                <div className={shell.deviceSwitch} role="group" aria-label="Canvas device">
                  <button
                    aria-label="Desktop canvas"
                    aria-pressed={!phone}
                    onClick={() => setPhone(false)}
                  >
                    <EditorIcon name="desktop" size={14} />
                  </button>
                  <button
                    aria-label="Phone canvas"
                    aria-pressed={phone}
                    onClick={() => setPhone(true)}
                  >
                    <EditorIcon name="phone" size={14} />
                  </button>
                </div>
              </div>
            </div>
            <div className={shell.liveCanvasArea} data-budgetly-canvas-scroll>
              <div
                data-budgetly-canvas
                className={`${shell.liveCanvas} ${shell.newsletterArtboard} ${phone ? shell.phoneArtboard : ""}`}
                style={{ zoom: Number.parseInt(zoom) / 100 }}
              >
                {props.writable ? (
                  <>
                    <Puck.Preview />
                    {!appState.data.content.length && (
                      <div className={styles.emptyBody}>
                        <h2>Start your newsletter</h2>
                        <p>Add a text block, image or columns.</p>
                        <button onClick={() => insert(layout ? "EmailText" : "BodyText")}>
                          ＋ Add text
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className={styles.emptyBody}>
                    <h2>Editing is paused</h2>
                    <p>Download your draft before refreshing to load the latest saved version.</p>
                    <button onClick={props.onDownload}>Download draft</button>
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
                {props.template ? "Template draft" : "Post draft"}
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
                <EditorIcon name="chevron" size={11} />
              </div>
            </footer>
          </main>
          {selectedItem && block && layout ? (
            <StyleInspector
              key={block.id}
              live
              email
              saveLabel={props.saveLabel}
              block={block}
              blockType={selectedItem.type}
              value={selectedItem.props.style as BlockStyle}
              onChange={(patch) => replace({ style: { ...selectedItem.props.style, ...patch } })}
              content={{
                name: block.name,
                ...("text" in selectedItem.props ? { text: String(selectedItem.props.text) } : {}),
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
                  {selectedItem.type === "EmailArticleBody" && (
                    <div className={shell.widgetFields}>
                      <Puck.Fields />
                    </div>
                  )}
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
                  {block?.name ?? (props.template ? "Template settings" : "Post settings")}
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
                  <BodyInspector
                    type={selectedItem.type as keyof BodyProps}
                    value={selectedItem.props}
                    onChange={replace}
                    disabled={!props.writable}
                  />
                ) : (
                  <NewsletterDetails {...props} design={current} />
                )}
              </div>
              <footer className={shell.inspectorFoot}>{props.saveLabel}</footer>
            </aside>
          )}
        </div>
      </NewsletterCanvasContext.Provider>
    </EmailArticleContext.Provider>
  );
}
function NewsletterDetails(props: InterfaceProps) {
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
          />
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
              {article.sendEmail !== false && (
                <small>
                  Email sending isn’t connected yet, so publishing won’t email subscribers for now.
                </small>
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
              value={article.image}
              disabled={!props.writable}
              onChange={(event) => props.onArticle({ image: event.target.value })}
            />
          </label>
          <label>
            Excerpt
            <textarea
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
