"use client";
import { createContext, memo, Suspense, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Render, walkTree, type Data } from "@puckeditor/core";
import { websiteConfig } from "../puck/website/config";
import { WebArticleEditorMountContext } from "./website-blocks";
import { WebsiteEnvironmentContext, type WebsiteEnvironment } from "../puck/website/environment";
import type { ArticleDocument } from "./model";
import styles from "./newsletter-editor.module.css";

export type WebArticleLayout = {
  data: Data;
  environment: WebsiteEnvironment;
  loading: boolean;
  warning?: string;
};

type WebsiteFrameProps = {
  article: ArticleDocument;
  data: Data;
  bodyId?: string;
  environment: WebsiteEnvironment;
  attach: (element: HTMLDivElement | null) => void;
};

const articlePresentation = (article: ArticleDocument) =>
  JSON.stringify({ ...article, body: undefined, emailTemplate: undefined });

// The website layout only reads post metadata. Keep it mounted while the editor
// changes the body so Puck's nested website slots don't interrupt typing.
const WebsiteArticleFrame = memo(function WebsiteArticleFrame({
  article, data, bodyId, environment, attach,
}: WebsiteFrameProps) {
  return (
    <WebsiteEnvironmentContext.Provider value={{
      ...environment,
      article,
      pagePath: "/articles/" + article.slug,
    }}>
      <Suspense fallback={<p className={styles.canvasStatus} role="status">Loading article layout…</p>}>
        <WebArticleEditorMountContext.Provider value={bodyId ? { id: bodyId, mount: <div ref={attach} /> } : null}>
          <Render config={websiteConfig} data={data} />
        </WebArticleEditorMountContext.Provider>
      </Suspense>
    </WebsiteEnvironmentContext.Provider>
  );
}, (previous, next) =>
  previous.data === next.data &&
  previous.bodyId === next.bodyId &&
  previous.environment === next.environment &&
  previous.attach === next.attach &&
  articlePresentation(previous.article) === articlePresentation(next.article)
);

export function useArticleBodyHost() {
  const host = useRef<HTMLDivElement | null>(null);
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  const attach = useCallback((mount: HTMLDivElement | null) => {
    if (!mount) return;
    // Puck can recreate the layout slot. Reattach the host without remounting its editor.
    const existing = host.current;
    if (existing) {
      if (existing.parentElement !== mount) mount.appendChild(existing);
      return;
    }
    const node = mount.ownerDocument.createElement("div");
    host.current = node;
    mount.appendChild(node);
    setTarget(node);
  }, []);
  return { target, attach };
}

function WebsiteBodyCanvas({
  layout,
  article,
  children,
}: { layout: WebArticleLayout; article: ArticleDocument; children: ReactNode }) {
  const { target, attach } = useArticleBodyHost();
  const { data, bodyId } = useMemo(() => {
    let bodyId: string | undefined;
    walkTree<Data>(layout.data, websiteConfig, (items) => {
      bodyId ??= items.find((item) => item.type === "ArticleBody")?.props.id;
    });
    return {
      bodyId,
      data: {
        ...layout.data,
        root: { ...layout.data.root, props: { ...layout.data.root.props, showHeader: false, showFooter: false } },
      },
    };
  }, [layout.data]);

  if (layout.loading) return <p className={styles.canvasStatus} role="status">Loading article layout…</p>;

  return (
    <>
      {layout.warning && <p className={styles.canvasStatus} role="status">{layout.warning}</p>}
      <WebsiteArticleFrame
        article={article}
        data={data}
        bodyId={bodyId}
        environment={layout.environment}
        attach={attach}
      />
      {/* The portal keeps the body in the editor's Puck context. Website Render provides its own read-only context. */}
      {bodyId ? target && createPortal(children, target) : (
        <div className={styles.webBodyFallback}>
          <p className={styles.canvasStatus}>
            Add an Article body block in the Website editor to show this content in the article layout.
          </p>
          {children}
        </div>
      )}
    </>
  );
}

export const NewsletterCanvasContext = createContext<{
  article: ArticleDocument;
  web?: WebArticleLayout;
  target: "web" | "email";
  columnDevice?: "desktop" | "tablet" | "mobile";
  emailBodyHost: HTMLDivElement | null;
  onBodyPointerDown: () => void;
  emptyBody?: ReactNode;
} | null>(null);
export function useNewsletterBodyTarget() {
  const context = useContext(NewsletterCanvasContext);
  return context?.target ?? "web";
}
export function useNewsletterColumnDevice() {
  return useContext(NewsletterCanvasContext)?.columnDevice ?? "desktop";
}

export function NewsletterBodyCanvas({ children }: { children: ReactNode }) {
  const context = useContext(NewsletterCanvasContext);
  if (!context) return <>{children}</>;
  const { article, web, emailBodyHost, onBodyPointerDown, emptyBody } = context;
  const bodyContent = (
    <div
      className={styles.bodyCanvas}
      data-editor-drag-scope="content"
      onPointerDownCapture={onBodyPointerDown}
    >
      {children}
      {emptyBody}
    </div>
  );
  if (web) return <WebsiteBodyCanvas layout={web} article={article}>{bodyContent}</WebsiteBodyCanvas>;
  return emailBodyHost ? createPortal(bodyContent, emailBodyHost) : null;
}
