"use client";
/* eslint-disable @next/next/no-img-element */
import { createContext, useContext, useSyncExternalStore, type ComponentProps, type ReactElement } from "react";
import { BlockFrame } from "../puck/website/widgets";
import { imageObjectFit } from "../puck/website/widget-style";
import { templatePagePath } from "../puck/website/page-links";
import { useWebsiteEnvironment } from "../puck/website/environment";
import { templateWebImage } from "../lib/template-images";
import { articlePreviewRecord } from "./article-record";
import { contentUrl } from "./render";
import { WebArticleBody, type ArticleBodyLayout } from "./web-body";
import { LivePaywall } from "@/sites/live-paywall";
import { ArticlePaywallPreview } from "./article-paywall-preview";
import { withArticleAuthors } from "./authors";
import { AuthorAvatar } from "./author-avatar";
import { articleShareLinks } from "./article-links";
import { isDemoArticle } from "./demo/articles";
import styles from "./article-header.module.css";
import websiteStyles from "../puck/website/website-blocks.module.css";
const subscribeOrigin = () => () => {};
const browserOrigin = () => window.location.origin;
const serverOrigin = () => "";
type Props = Omit<ComponentProps<typeof BlockFrame>, "children">;

export const WebArticleEditorMountContext = createContext<{
  id: string;
  mount: ReactElement;
} | null>(null);

function ArticleBody({ id, ...props }: ComponentProps<typeof WebArticleBody> & { id: string }) {
  const editor = useContext(WebArticleEditorMountContext);
  if (editor?.id === id) return editor.mount;
  return <WebArticleBody {...props} />;
}
export function ArticleWidget({
  kind,
  archivePage = "newsletter",
  layout,
  showCategory = true,
  showTitle = true,
  showImages = true,
  showDate = true,
  showReadingTime = false,
  avatarSize = 32,
  showX = true,
  showLinkedIn = true,
  showFacebook = true,
  ...props
}: Props & {
  kind: "title" | "meta" | "cover" | "body" | "breadcrumbs" | "excerpt" | "authors" | "share";
  archivePage?: "newsletter" | "journal";
  layout?: ArticleBodyLayout;
  showCategory?: boolean;
  showTitle?: boolean;
  showImages?: boolean;
  showDate?: boolean;
  showReadingTime?: boolean;
  avatarSize?: number;
  showX?: boolean;
  showLinkedIn?: boolean;
  showFacebook?: boolean;
}) {
  const env = useWebsiteEnvironment();
  const pageLink = (id: "home" | "newsletter" | "journal") => {
    const href = templatePagePath(id, env.pages);
    return env.resolveHref?.(href) ?? href;
  };
  const origin = useSyncExternalStore(subscribeOrigin, browserOrigin, serverOrigin);
  const source = env.article ?? (env.editing ? articlePreviewRecord.draft : undefined);
  const article = source ? withArticleAuthors(source, env.authorProfiles) : undefined;
  if (!article)
    return (
      <BlockFrame {...props}>
        <p>Select an article to preview this block.</p>
      </BlockFrame>
    );
  const date = Number.isFinite(Date.parse(article.publishedAt))
    ? new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(article.publishedAt))
    : "Unscheduled";
  return (
    <BlockFrame {...props}>
      {kind === "title" && (
        <h1
          className={websiteStyles.gradientCopy}
          style={{
            fontSize: "inherit",
            lineHeight: "inherit",
            fontWeight: "inherit",
            margin: 0,
          }}
        >
          {article.title}
        </h1>
      )}
      {kind === "breadcrumbs" && (
        <nav aria-label="Article breadcrumbs">
          <ol className={styles.breadcrumbs}>
            {archivePage === "newsletter" && (
              <li>
                <a href={pageLink("home")}>{env.publicationName ?? "Your Publication"}</a>
                <span aria-hidden="true">/</span>
              </li>
            )}
            <li>
              <a href={pageLink(archivePage)}>{archivePage === "journal" ? "Journal" : "Newsletter"}</a>
              {((showCategory && article.category) || showTitle) && (
                <span aria-hidden="true">/</span>
              )}
            </li>
            {showCategory && article.category && (
              <li>
                <span>{article.category}</span>
                {showTitle && <span aria-hidden="true">/</span>}
              </li>
            )}
            {showTitle && (
              <li>
                <span aria-current="page">{article.title}</span>
              </li>
            )}
          </ol>
        </nav>
      )}
      {kind === "excerpt" && article.excerpt && (
        <p className={websiteStyles.gradientCopy} style={{ margin: 0 }}>{article.excerpt}</p>
      )}
      {kind === "authors" && (
        <div className={styles.authors}>
          {showImages && (
            <div className={styles.avatars}>
              {article.authors?.map((profile) => (
                <AuthorAvatar
                  key={`${profile.id}:${profile.avatarUrl}`}
                  profile={profile}
                  size={Math.min(80, Math.max(20, avatarSize))}
                />
              ))}
            </div>
          )}
          <div>
            <p className={styles.authorNames}>{article.author || "No author selected"}</p>
            {(showDate || showReadingTime) && (
              <span className={styles.date}>
                {showDate && <time dateTime={article.publishedAt}>{date}</time>}
                {showDate && showReadingTime && " · "}
                {showReadingTime && `${article.readingMinutes} min read`}
              </span>
            )}
          </div>
        </div>
      )}
      {kind === "share" && (
        <nav aria-label="Share article" className={styles.shares}>
          {articleShareLinks(
            (isDemoArticle(article) ? env.demoArticleHref?.(article) : undefined) ??
              env.articleHref?.(article) ?? `/articles/${article.slug}`,
            env.publicationUrl ?? origin,
            article.title,
          )
            .filter((link) =>
              link.label === "X" ? showX : link.label === "LinkedIn" ? showLinkedIn : showFacebook,
            )
            .map((link) => (
              <a
                key={link.label}
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Share on ${link.label}`}
              >
                <span aria-hidden="true">
                  {link.label === "LinkedIn" ? "in" : link.label === "Facebook" ? "f" : "𝕏"}
                </span>
              </a>
            ))}
        </nav>
      )}
      {kind === "meta" && (
        <p style={{ margin: 0 }}>
          {showCategory && article.category && `${article.category} · `}
          {article.author}{showDate && ` · ${date}`} · {article.readingMinutes} min read
        </p>
      )}
      {kind === "cover" && contentUrl(article.image, { web: true, image: true }) && (
        <img
          data-responsive-image
          loading="eager"
          fetchPriority="high"
          src={templateWebImage(contentUrl(article.image, { web: true, image: true })!)}
          alt={article.title}
          style={{
            display: "block",
            width: "100%",
            height: ["Fixed", "Fill"].includes(props.style.heightMode) ? "100%" : "auto",
            objectFit: imageObjectFit(props.style.fit),
            borderRadius: "inherit",
          }}
        />
      )}
      {kind === "body" && (env.paywallPreview ? (
        <ArticlePaywallPreview preview={env.paywallPreview} />
      ) : env.paywall ? (
        <LivePaywall paywall={env.paywall}>
          <ArticleBody id={props.id} data={article.body} resolveHref={env.resolveHref} layout={layout} />
        </LivePaywall>
      ) : (
        <ArticleBody id={props.id} data={article.body} resolveHref={env.resolveHref} layout={layout} />
      ))}
    </BlockFrame>
  );
}
