"use client";
/* Images are user-editable URLs and bundled SVG/PNG assets. */
/* eslint-disable @next/next/no-img-element */
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";
import type { PuckContext } from "@puckeditor/core";
import { API_URL } from "@/lib/api";
import { templateWebImage } from "../../lib/template-images";
import { rememberOnboardingSignup } from "@/lib/subscriber-onboarding";
import { PLAN_PATH, rememberSignup } from "@/lib/reader-checkout";
import { formCompletionResult, type FormCompletion } from "./form-completion";
import { SITE_FONTS, siteFontStack } from "./site-appearance";
import type { BlockStyle } from "@/components/editor/mock-data";
import {
  usesLegacyWidgetStyles,
  menuThemeVariables,
  subscribeThemeVariables,
  resolveSubscribeLayout,
  type MenuTheme,
} from "./widget-style";
import { responsivePresentation } from "./responsive-presentation";
import { safeClasses } from "../shared/responsive-style";
import { hasPhonePadding, paddingStyles } from "../shared/padding";
import { hasPhoneMargin, marginStyles } from "../shared/margin";
import { useHiddenLink, useSiteAppearance, useWebsiteEnvironment } from "./environment";
import { SIGN_IN_MODAL_HREF } from "./modal-link";
import { WebsiteLink } from "./website-link";
import { boxStyle, websiteStyle, type CarouselSettings, type EmailFormStyle, type VideoItem, type WebsiteProps } from "./model";
import {
  articleCardByline,
  carouselCenteredOrder,
  carouselIndex,
  carouselMoveCount,
  carouselStartIndex,
  carouselWindow,
  safeWebsiteLink,
  youtubeId,
  type Article,
} from "./queries";
import {
  archivePage,
  defaultArchive,
  archiveSearchOptions,
  createArchiveView,
  reduceArchiveView,
  type ArchiveSettings,
  type ArchiveView,
  type ArchiveViewAction,
} from "./archive";
import styles from "./website-blocks.module.css";
import { backgroundImageVariables } from "./background";
import { responsiveLayoutVariables } from "../shared/responsive-layout";
import { isDemoArticle } from "../../content/demo/articles";
import { WebArticleBody } from "../../content/web-body";
import {
  buttonEdgeVariables,
  buttonHoverPresentation,
  subscribeButtonPresentation,
  type ButtonHoverStyle,
} from "./button-style";

export function BlockFrame({
  id,
  name,
  anchor,
  style: authoredStyle,
  puck,
  children,
  className = "",
  button = false,
  buttonHover,
  sitePart,
}: {
  id: string;
  name: string;
  anchor?: string;
  style: BlockStyle;
  puck: PuckContext;
  children: ReactNode;
  className?: string;
  button?: boolean;
  buttonHover?: Partial<ButtonHoverStyle>;
  sitePart?: "header" | "footer";
}) {
  // Starter documents may store only the settings they override.
  const style = typeof authoredStyle.fontUnit === "string"
    ? authoredStyle
    : websiteStyle("Section", { ...authoredStyle, styleVersion: authoredStyle.styleVersion });
  const env = useWebsiteEnvironment();
  const ref = useRef<HTMLDivElement>(null);
  // Inline Puck blocks need this root ref. Keep it stable across editor updates:
  // a fresh callback detaches/re-registers the draggable during a drag.
  const dragRef = puck.dragRef;
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      ref.current = node;
      dragRef?.(node);
    },
    [dragRef],
  );
  const [visible, setVisible] = useState(false);
  const editing = puck.isEditing || env.editing;
  const responsive = responsivePresentation(style);
  const hover = buttonHoverPresentation(buttonHover);
  const hasBackgroundImage =
    style.backgroundType === "image" ||
    style.responsive?.tablet?.backgroundType === "image" ||
    style.responsive?.mobile?.backgroundType === "image";
  useEffect(() => {
    if (editing || !style.animation || style.animation === "none") return;
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.08 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [editing, style.animation]);
  return (
    <div
      ref={attach}
      id={`${env.idPrefix || ""}${anchor || id}`}
      data-website-anchor={anchor || id}
      data-budgetly-block-id={id}
      data-site-part={sitePart}
      data-widget-legacy={usesLegacyWidgetStyles(style) || undefined}
      aria-label={name}
      {...responsive.attributes}
      {...hover.attributes}
      data-desktop-hidden={style.hideDesktop || undefined}
      data-tablet-hidden={style.hideTablet || undefined}
      data-position={
        style.backgroundType === "image" && style.position === "static"
          ? "relative"
          : style.position || "relative"
      }
      data-background-image={hasBackgroundImage || undefined}
      data-phone-min-height={style.minHeightMobile !== undefined || undefined}
      data-phone-width={style.widthModeMobile || undefined}
      data-phone-max-width={
        style.maxWidthMobile !== undefined || style.widthModeMobile || undefined
      }
      data-phone-justify={style.verticalAlignMobile || undefined}
      data-phone-direction={style.directionMobile || undefined}
      data-width={style.widthMode}
      data-auto-margin-left={marginStyles(style).marginLeft === "auto" || undefined}
      data-auto-margin-right={marginStyles(style).marginRight === "auto" || undefined}
      data-grid-span={style.columnSpan || style.rowSpan || undefined}
      data-mobile-hidden={style.hideMobile || undefined}
      data-mobile-margin-top={hasPhoneMargin(style, "Top") || undefined}
      data-mobile-margin-right={hasPhoneMargin(style, "Right") || undefined}
      data-mobile-margin-bottom={hasPhoneMargin(style, "Bottom") || undefined}
      data-mobile-margin-left={hasPhoneMargin(style, "Left") || undefined}
      data-mobile-padding-top={hasPhonePadding(style, "Top") || undefined}
      data-mobile-padding-right={hasPhonePadding(style, "Right") || undefined}
      data-mobile-padding-bottom={hasPhonePadding(style, "Bottom") || undefined}
      data-mobile-padding-left={hasPhonePadding(style, "Left") || undefined}
      data-animation={!editing ? style.animation : undefined}
      data-visible={visible || undefined}
      onClickCapture={(event) => {
        const link = event.target instanceof Element ? event.target.closest("a") : null;
        if (!link) return;
        if (editing) {
          event.preventDefault();
          return;
        }
        // Leave new-tab and modified clicks to the browser instead of the in-page preview router.
        if (
          link.target === "_blank" ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        const href = link.getAttribute("href");
        if (href === SIGN_IN_MODAL_HREF) return;
        if (!event.defaultPrevented && href && env.onNavigate?.(href)) {
          event.preventDefault();
          return;
        }
        if (!event.defaultPrevented && href?.startsWith("#") && href.length > 1) {
          const page = event.currentTarget.closest(`.${styles.page}`);
          const target = page?.querySelector<HTMLElement>(
            `[data-website-anchor="${CSS.escape(href.slice(1))}"]`,
          );
          if (target) {
            event.preventDefault();
            target.scrollIntoView({
              block: "start",
              behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
                ? "instant"
                : "smooth",
            });
          }
        }
      }}
      className={`${styles.block} ${button ? styles.buttonFrame : className} ${safeClasses(style.cssClass)}`}
      style={
        {
          ...boxStyle(style),
          ...responsive.variables,
          ...hover.variables,
          ...(button ? buttonEdgeVariables(style) : {}),
          ...backgroundImageVariables(style),
          ...responsiveLayoutVariables(style),
          ...(style.backgroundType === "image" && style.position === "static"
            ? { position: "relative" }
            : {}),
          "--item-column-span": Math.max(1, Math.min(4, Math.round(style.columnSpan || 1))),
          "--item-row-span": Math.max(1, Math.min(4, Math.round(style.rowSpan || 1))),
          opacity:
            !editing && style.animation && style.animation !== "none"
              ? undefined
              : style.opacity / 100,
          "--block-opacity": style.opacity / 100,
          "--motion-duration": `${style.animationDuration || 700}ms`,
          "--motion-delay": `${style.animationDelay || 0}ms`,
          "--block-mobile-margin-top": marginStyles(style, "phone").marginTop,
          "--block-mobile-margin-right": marginStyles(style, "phone").marginRight,
          "--block-mobile-margin-bottom": marginStyles(style, "phone").marginBottom,
          "--block-mobile-margin-left": marginStyles(style, "phone").marginLeft,
          "--block-mobile-padding-top": paddingStyles(style, "phone").paddingTop,
          "--block-mobile-padding-right": paddingStyles(style, "phone").paddingRight,
          "--block-mobile-padding-bottom": paddingStyles(style, "phone").paddingBottom,
          "--block-mobile-padding-left": paddingStyles(style, "phone").paddingLeft,
        } as CSSProperties
      }
    >
      {hasBackgroundImage && (
        <span
          aria-hidden="true"
          className={styles.backgroundMedia}
          style={style.backgroundType !== "image" ? { display: "none" } : undefined}
        />
      )}
      {children}
      {(style.overlayOpacity > 0 ||
        Number(style.responsive?.tablet?.overlayOpacity) > 0 ||
        Number(style.responsive?.mobile?.overlayOpacity) > 0) && (
        <span
          aria-hidden
          className={styles.overlay}
          style={{
            background: style.overlay,
            opacity: style.overlayOpacity / 100,
            borderRadius: "inherit",
          }}
        />
      )}
    </div>
  );
}

export function MenuWidget({
  items,
  layout,
  theme,
  legacy = false,
}: {
  theme?: Partial<MenuTheme>;
  legacy?: boolean;
  items: { label: string; href: string; pageId?: string }[];
  layout: "horizontal" | "vertical";
}) {
  const { editing } = useWebsiteEnvironment();
  const hidden = useHiddenLink();
  const appearance = useSiteAppearance();
  const [open, setOpen] = useState(false);
  return (
    <nav
      className={styles.menu}
      data-layout={layout}
      data-legacy={legacy || undefined}
      style={menuThemeVariables(theme, legacy, appearance) as CSSProperties}
      aria-label="Publication navigation"
    >
      {layout === "horizontal" && (
        <button
          className={styles.menuToggle}
          type="button"
          aria-label="Toggle navigation"
          aria-expanded={open}
          onClick={() => !editing && setOpen(!open)}
        >
          ☰
        </button>
      )}
      <div className={styles.menuLinks} data-open={open || undefined}>
        {items.filter((item) => !hidden(item)).map((item, index) => (
          <WebsiteLink key={index} href={item.href || "#"} pageId={item.pageId} checkCurrent onFollow={() => setOpen(false)}>
            {item.label}
          </WebsiteLink>
        ))}
      </div>
    </nav>
  );
}
export function EmailForm({
  placeholder,
  label,
  compact,
  icon,
  showIcon,
  hover,
  theme,
  layout,
  font,
  legacy = false,
  formLabel,
  showEmailLabel = false,
  fallbackLabel,
  readOnly = false,
  submitting = false,
  message,
  onSubmit,
}: EmailFormStyle & {
  legacy?: boolean;
  formLabel?: string;
  showEmailLabel?: boolean;
  fallbackLabel?: string;
  readOnly?: boolean;
  submitting?: boolean;
  message?: string;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const appearance = useSiteAppearance();
  const emailId = useId();
  const button = subscribeButtonPresentation(compact, showIcon, label, fallbackLabel);
  const interaction = buttonHoverPresentation(hover);

  return (
    <div
      className={styles.subscribe}
      data-compact={button.compact || undefined}
      data-legacy={legacy || undefined}
      data-form-layout={resolveSubscribeLayout(layout, legacy, button.compact)}
      style={{ ...subscribeThemeVariables(theme, button.compact, legacy, appearance),
        ...(font && SITE_FONTS.includes(font) && { fontFamily: siteFontStack(font) }) } as CSSProperties}
    >
      {showEmailLabel && <label className={styles.emailFormLabel} htmlFor={emailId}>Email address</label>}
      <form method="post" onSubmit={onSubmit ?? ((event) => event.preventDefault())} aria-busy={submitting} aria-label={formLabel}>
        <input
          id={showEmailLabel ? emailId : undefined}
          aria-label="Email address"
          name="email"
          type="email"
          required
          placeholder={placeholder}
          readOnly={readOnly || submitting || !onSubmit}
          maxLength={254}
          autoComplete="email"
        />
        <button
          type={onSubmit ? "submit" : "button"}
          aria-label={button.ariaLabel}
          disabled={submitting}
          {...interaction.attributes}
          style={interaction.variables as CSSProperties}
        >
          {button.label}
          {button.showIcon && (
            <span aria-hidden className={styles.subscribeIcon}>
              {icon && /^(https?:\/\/|\/(?!\/))/i.test(icon) ? (
                <img src={icon} alt="" width={20} height={20} />
              ) : (
                "→"
              )}
            </span>
          )}
        </button>
      </form>
      {message && (
        <p className={styles.formMessage} role="status">
          {message}
        </p>
      )}
    </div>
  );
}

export function SubscribeWidget({
  afterSubmit,
  ...style
}: EmailFormStyle & { afterSubmit?: FormCompletion; legacy?: boolean }) {
  const { editing, published, publicationSlug, pages } = useWebsiteEnvironment();
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function subscribe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editing || submitting) return;
    if (!publicationSlug) {
      setMessage("Demo only — no subscription was saved.");
      return;
    }

    const form = event.currentTarget;
    const email = new FormData(form).get("email");
    setSubmitting(true);
    setMessage("Subscribing…");
    try {
      const response = await fetch(
        API_URL + "/v1/public/sites/" + encodeURIComponent(publicationSlug) + "/subscribe",
        {
          method: "POST",
          credentials: "omit",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email }),
        },
      );

      if (response.status === 400) {
        setMessage("Enter a valid email address and try again.");
      } else if (response.status === 429) {
        setMessage("Too many attempts. Wait a minute and try again.");
      } else if (response.ok) {
        form.reset();
        let onboardingPath = response.headers.get("X-Subscriber-Onboarding-Path");
        if (onboardingPath && /^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(onboardingPath))
          rememberOnboardingSignup(publicationSlug, response.headers.get("X-Subscriber-Onboarding-Token"));
        else onboardingPath = null;
        const result = formCompletionResult(afterSubmit, pages, { message: "Thanks for signing up." });
        // Only when there is a plan to buy. The website continues at `next` afterwards.
        const token = published && response.headers.get("X-Subscriber-Checkout-Token");
        let destination = onboardingPath ?? result.path;
        const next = destination ?? window.location.pathname;
        if (token && rememberSignup(publicationSlug, { email: String(email).trim().toLowerCase(), token, next }))
          destination = PLAN_PATH;
        if (destination) window.location.assign(destination);
        else setMessage(result.message);
      } else {
        setMessage("We couldn’t save your signup. Please try again.");
      }
    } catch {
      setMessage("We couldn’t connect. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return <EmailForm {...style} readOnly={editing} submitting={submitting} message={message} onSubmit={subscribe} />;
}
function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={styles.mediaDialog}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <button
        type="button"
        className={styles.closeDialog}
        onClick={onClose}
        aria-label="Close media"
      >
        ×
      </button>
      {children}
    </dialog>
  );
}
function dateLabel(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(value));
}
export function PostCard({
  post,
  variant = "standard",
  showMeta = true,
  radius = 10,
  showCategory,
  loading,
}: {
  post: Article;
  variant?: "standard" | "compact" | "lead" | "archive" | "image-reveal" | "editorial" | "overlay";
  showMeta?: boolean;
  radius?: number;
  showCategory?: boolean;
  loading?: "eager" | "lazy";
}) {
  const env = useWebsiteEnvironment();
  const { editing } = env;
  const demo = isDemoArticle(post);
  const articleHref = demo ? env.demoArticleHref?.(post) : env.articleHref?.(post);
  const [open, setOpen] = useState(false);
  const overlay = variant === "overlay";
  const reveal = variant === "image-reveal" || overlay;
  return (
    <>
      <article
        className={styles.postCard}
        data-variant={overlay ? "image-reveal" : variant}
        data-overlay={overlay || undefined}
        data-editor-card={editing || undefined}
        style={{ "--card-radius": `${radius}px` } as CSSProperties}
      >
        <a
          href={safeWebsiteLink(articleHref ?? post.href)}
          aria-label={reveal ? `View article: ${post.title}` : undefined}
          onPointerMove={
            reveal && !overlay && !editing
              ? (event) => {
                  if (event.pointerType === "touch") return;
                  const { currentTarget, clientX, clientY } = event;
                  const { left, top } = currentTarget.getBoundingClientRect();
                  currentTarget.style.setProperty("--article-pointer-x", `${clientX - left}px`);
                  currentTarget.style.setProperty("--article-pointer-y", `${clientY - top}px`);
                }
              : undefined
          }
          onPointerLeave={
            reveal && !overlay && !editing
              ? ({ currentTarget }) => {
                  currentTarget.style.removeProperty("--article-pointer-x");
                  currentTarget.style.removeProperty("--article-pointer-y");
                }
              : undefined
          }
          onClick={(event) => {
            if (event.defaultPrevented) return;
            if (!editing && articleHref) return;
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            if (!editing) setOpen(true);
          }}
        >
          {reveal ? (
            <>
              {post.image && (
                <img loading={loading ?? "lazy"} src={templateWebImage(post.image)} alt={loading && demo ? post.imageAlt : ""} className={styles.postImage} />
              )}
              <div className={styles.revealDetails}>
                {showMeta && (
                  <div className={styles.revealMeta}>
                    {showCategory !== false && <span>{post.category}</span>}
                    {post.readingMinutes > 0 && <span>{post.readingMinutes} min</span>}
                  </div>
                )}
                <div className={styles.revealStory}>
                  <h3>{post.title}</h3>
                  {!overlay && post.excerpt && <p>{post.excerpt}</p>}
                </div>
              </div>
              {!editing && !overlay && (
                <span className={styles.articlePointer} aria-hidden="true">
                  View
                  <br />
                  article
                </span>
              )}
            </>
          ) : variant === "editorial" ? (
            <>
              {post.image && (
                <img loading="lazy" src={templateWebImage(post.image)} alt={demo ? post.imageAlt : ""} className={styles.postImage} />
              )}
              <div className={styles.postBody}>
                {(showCategory ?? showMeta) && post.category && (
                  <p className={styles.postMeta}>{post.category}</p>
                )}
                <h3>{post.title}</h3>
                {post.excerpt && <p className={styles.editorialExcerpt}>{post.excerpt}</p>}
                <span className={styles.editorialReadMore} aria-hidden="true">Read more</span>
              </div>
            </>
          ) : (
            <>
              {variant === "archive" ? (
                <div className={styles.archiveImage}>
                  {post.image && (
                    <img
                      loading="lazy"
                      src={templateWebImage(post.image)}
                      alt={demo ? post.imageAlt : post.title}
                      className={styles.postImage}
                    />
                  )}
                  {showCategory && post.category && (
                    <span className={styles.categoryBadge} data-category={post.category}>
                      {post.category}
                    </span>
                  )}
                </div>
              ) : post.image ? (
                <img
                  loading={loading ?? "lazy"}
                  src={templateWebImage(post.image)}
                  alt={demo ? post.imageAlt : post.title}
                  className={styles.postImage}
                />
              ) : null}
              <div className={styles.postBody}>
                {showMeta && variant === "compact" && (
                  <p className={styles.postMeta}>
                    {dateLabel(post.publishedAt)} · {post.readingMinutes} min read
                  </p>
                )}
                <h3>{post.title}</h3>
                {showMeta && (
                  <p className={styles.postByline}>
                    {articleCardByline(post, variant, dateLabel(post.publishedAt))}
                  </p>
                )}
              </div>
            </>
          )}
        </a>
      </article>
      {open && (
        <Modal title={post.title} onClose={() => setOpen(false)}>
          <div className={styles.articlePreview}>
            <img src={templateWebImage(post.image)} alt={demo ? post.imageAlt : post.title} />
            <p>
              {dateLabel(post.publishedAt)} · {post.readingMinutes} min read
            </p>
            <h2>{post.title}</h2>
            {demo ? (
              <>
                <p>Demo article · Fictional sample content</p>
                <p>{post.subtitle}</p>
                <p>{post.excerpt}</p>
                <p>By {post.author}</p>
                <p>Categories: {post.categories.map((item) => item.name).join(", ")}</p>
                <p>Tags: {post.tags.map((item) => item.name).join(", ")}</p>
                <WebArticleBody data={post.body} />
              </>
            ) : (
              <p>
                Sample article for the Cloudline template. Published article content will come from
                your publication when the backend is connected.
              </p>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
export function PostsWidget({
  posts,
  layout,
  showMeta,
  radius,
  archive = defaultArchive,
  placeholder = false,
  cardAppearance,
}: {
  posts: Article[];
  layout: string;
  showMeta: boolean;
  radius: number;
  archive?: ArchiveSettings;
  placeholder?: boolean;
  cardAppearance?: WebsiteProps["Posts"]["cardAppearance"];
}) {
  const { published } = useWebsiteEnvironment();
  if (layout === "alternating" || layout === "archive-grid")
    return (
      <ArchivePosts
        posts={posts}
        radius={radius}
        showMeta={showMeta}
        settings={archive}
        placeholder={placeholder}
        editorial={cardAppearance === "editorial"}
        overlay={cardAppearance === "overlay"}
        uniform={layout === "archive-grid"}
      />
    );
  if (!posts.length) return <p className={styles.empty}>{published ? "No posts yet." : "No articles match this query."}</p>;
  if (layout === "lead-list" && cardAppearance === "editorial")
    return (
      <div className={styles.editorialPosts} data-layout={layout}>
        {[0, 1].map((column) => (
          <div className={styles.editorialColumn} key={column}>
            {posts.filter((_, index) => index % 2 === column).map((post) => (
              <PostCard key={post.id} post={post} variant="editorial" showMeta={showMeta} radius={radius} />
            ))}
          </div>
        ))}
      </div>
    );
  return (
    <div className={styles.posts} data-layout={layout}>
      {layout === "lead-list" ? (
        <>
          <PostCard post={posts[0]} variant={cardAppearance === "overlay" ? "overlay" : "lead"} showMeta={showMeta} radius={radius} />
          <div className={styles.postList}>
            {posts.slice(1).map((post) => (
              <PostCard
                key={post.id}
                post={post}
                variant="compact"
                showMeta={showMeta}
                radius={radius}
              />
            ))}
          </div>
        </>
      ) : (
        posts.map((post) => (
          <PostCard
            key={post.id}
            post={post}
            variant={
              layout === "image-reveal"
                ? "image-reveal"
                : layout === "list"
                  ? "compact"
                  : layout === "grid" && cardAppearance !== "standard"
                    ? cardAppearance
                    : "standard"
            }
            showMeta={showMeta}
            radius={radius}
          />
        ))
      )}
    </div>
  );
}

function ArchivePosts({
  posts,
  radius,
  showMeta,
  settings,
  placeholder,
  editorial,
  overlay,
  uniform,
}: {
  posts: Article[];
  radius: number;
  showMeta: boolean;
  settings: ArchiveSettings;
  placeholder: boolean;
  editorial: boolean;
  overlay: boolean;
  uniform: boolean;
}) {
  const { editing } = useWebsiteEnvironment();
  const searchInput = useRef<HTMLInputElement>(null);
  const [view, dispatch] = useReducer(
    (view: ArchiveView, action: ArchiveViewAction) => reduceArchiveView(view, action, settings),
    settings.initialCount,
    createArchiveView,
  );
  const { enabled: showSearch, placeholder: searchPlaceholder } = archiveSearchOptions(settings);
  const page = archivePage(
    posts,
    settings.showCategoryFilter ? view.category : "",
    view.limit,
    showSearch ? view.search : "",
    uniform,
  );
  return (
    <section
      className={styles.archive}
      aria-label="Article archive"
      data-editorial-archive={editorial || undefined}
      data-grid-archive={uniform || undefined}
      style={{ "--archive-gap": `${settings.gap}px` } as CSSProperties}
    >
      <div className={styles.archiveToolbar}>
        {placeholder && !editorial && (
          <span className={styles.demoLabel}>Sample articles · placeholder images</span>
        )}
        <div className={styles.archiveControls}>
          {showSearch && (
            <div className={styles.archiveSearch} role="search" aria-label="Archive search">
              <label>
                <span className={styles.srOnly}>Search articles</span>
                <input
                  ref={searchInput}
                  type="search"
                  aria-label="Search articles"
                  placeholder={searchPlaceholder}
                  value={view.search}
                  disabled={editing}
                  autoComplete="off"
                  onChange={(event) => dispatch({ type: "search", value: event.target.value })}
                />
              </label>
              {view.search && (
                <button
                  type="button"
                  disabled={editing}
                  aria-label="Clear search"
                  onClick={() => {
                    dispatch({ type: "search", value: "" });
                    searchInput.current?.focus();
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          )}
          {settings.showCategoryFilter && editorial && (
            <div className={styles.archiveTabs} role="group" aria-label="Filter articles by category">
              {["", ...page.categories].map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={view.category === name}
                  disabled={editing}
                  onClick={() => dispatch({ type: "category", value: name })}
                >
                  {name || "All"}
                </button>
              ))}
            </div>
          )}
          {settings.showCategoryFilter && !editorial && (
            <label className={styles.archiveFilter}>
              <span className={styles.srOnly}>Filter articles by category</span>
              <select
                aria-label="Filter articles by category"
                value={view.category}
                disabled={editing}
                onChange={(event) => {
                  dispatch({ type: "category", value: event.target.value });
                }}
              >
                <option value="">All categories</option>
                {page.categories.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {editorial && (
          <span className={styles.archiveCount}>
            {page.total} {page.total === 1 ? "article" : "articles"}
          </span>
        )}
      </div>
      {page.rows.length ? (
        <div className={styles.archiveRows}>
          {page.rows.map((row, index) => (
            <div
              className={styles.archiveRow}
              data-columns={uniform || index % 2 !== 0 ? 3 : 2}
              key={row[0].id}
            >
              {row.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  variant={overlay ? "overlay" : editorial ? "editorial" : "archive"}
                  radius={radius}
                  showMeta={showMeta}
                  showCategory={settings.showCategories}
                />
              ))}
            </div>
          ))}
        </div>
      ) : (
        <p className={styles.empty}>
          No articles found.
          {showSearch || settings.showCategoryFilter ? " Try another search or category." : ""}
        </p>
      )}
      <div className={styles.archiveMore}>
        {settings.showLoadMore && page.hasMore && (
          <button
            type="button"
            disabled={editing}
            onClick={() => dispatch({ type: "more", total: page.total })}
          >
            Load more
          </button>
        )}
        <p role="status" className={editorial ? styles.srOnly : undefined}>
          Showing {page.shown} of {page.total} articles
        </p>
      </div>
    </section>
  );
}
export function VideoCard({
  video,
  radius,
  onPlaying,
}: {
  video: VideoItem;
  radius: number;
  onPlaying: (playing: boolean) => void;
}) {
  const { editing } = useWebsiteEnvironment();
  const [playing, setPlaying] = useState(false);
  const id = youtubeId(video.url);
  const close = () => {
    setPlaying(false);
    onPlaying(false);
  };
  return (
    <div className={styles.videoCard}>
      <button
        type="button"
        className={styles.videoThumb}
        style={{ borderRadius: radius }}
        aria-label={`Play ${video.title}`}
        disabled={!id}
        onClick={() => {
          if (!editing) {
            setPlaying(true);
            onPlaying(true);
          }
        }}
      >
        {video.thumbnail ? (
          <img loading="lazy" src={templateWebImage(video.thumbnail)} alt="" />
        ) : (
          <span className={styles.geminiThumb}>
            <small>✦ Gemini 4 Argon</small>
            <strong>4</strong>
          </span>
        )}
        {!video.thumbnail && (
          <span className={styles.playIcon} aria-hidden>
            ▶
          </span>
        )}
      </button>
      <h3>{video.title}</h3>
      <div className={styles.videoMeta}>
        <span>{video.date}</span>
        <span>{video.duration}</span>
      </div>
      {playing && id && (
        <Modal title={video.title} onClose={close}>
          <iframe
            className={styles.videoPlayer}
            src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1`}
            title={video.title}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </Modal>
      )}
    </div>
  );
}
const slideAlignment = { top: "flex-start", center: "center", bottom: "flex-end" } as const;

export function CarouselWidget({
  source,
  name,
  posts,
  videos,
  settings,
  children,
}: {
  source: string;
  name?: string;
  posts: Article[];
  videos: VideoItem[];
  settings: CarouselSettings;
  children?: ReactNode;
}) {
  const { editing, published } = useWebsiteEnvironment();
  const length = source === "posts" ? posts.length : videos.length;
  const arc = source === "posts" && settings.layout === "arc";
  const [index, setIndex] = useState<number>();
  const startIndex = arc ? carouselStartIndex(settings.startingSlide, length) : 0;
  const [paused, setPaused] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [mobile, setMobile] = useState(false);
  const carousel = useRef<HTMLDivElement>(null);
  const touch = useRef<number | null>(null);
  const center = settings.layout === "center" && length >= 3;
  const {
    start: indexSafe,
    stops,
    count,
    order,
  } = carouselWindow(
    length,
    arc ? 1 : mobile ? settings.mobileVisible : center ? 3 : settings.visible,
    index ?? startIndex,
    settings.loop,
  );
  const slides = arc
    ? [0, -1, 1, -2, 2, -3, 3]
        .filter((offset) =>
          settings.loop
            ? offset >= -Math.floor((length - 1) / 2) && offset <= Math.floor(length / 2)
            : indexSafe + offset >= 0 && indexSafe + offset < length,
        )
        .map((offset) => ({ item: carouselIndex(indexSafe, offset, length, settings.loop), offset }))
    : order.map((item, offset) => ({ item, offset }));
  const move = (direction: number, requestedCount = 1) => {
    if (editing || playing) return;
    const delta = direction * carouselMoveCount(requestedCount, stops);
    setIndex((current) => carouselIndex(current ?? startIndex, delta, stops, settings.loop));
  };
  const moveByArrow = (direction: number) => move(direction, settings.slidesToMove);
  useEffect(() => {
    const element = carousel.current?.closest(`.${styles.page}`) || carousel.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) =>
      setMobile(entries[0].contentRect.width <= 620),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [source]);
  useEffect(() => {
    if (
      source === "custom" ||
      editing ||
      paused ||
      playing ||
      !settings.autoplay ||
      stops < 2 ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const timer = window.setInterval(
      () => {
        if (
          document.visibilityState === "visible" &&
          !window.matchMedia("(prefers-reduced-motion: reduce)").matches
        )
          setIndex((current) => carouselIndex(current ?? startIndex, 1, stops, settings.loop));
      },
      Math.max(1000, settings.interval),
    );
    return () => window.clearInterval(timer);
  }, [
    source,
    editing,
    paused,
    playing,
    settings.autoplay,
    settings.interval,
    settings.loop,
    startIndex,
    stops,
  ]);
  if (source === "custom")
    return (
      <CustomCarousel settings={settings} label={name || "Custom slides carousel"}>
        {children}
      </CustomCarousel>
    );
  if (!length)
    return (
      <p className={styles.empty}>
        {published ? "Nothing here yet." : "No carousel items. Add videos or adjust the post query."}
      </p>
    );
  return (
    <div
      ref={carousel}
      className={styles.carousel}
      role="region"
      aria-roledescription="carousel"
      aria-label={source === "posts" ? "Featured stories carousel" : "AI Academy carousel"}
      data-carousel-layout={arc ? "arc" : undefined}
      data-editorial-carousel={source === "posts" && settings.articleCard === "editorial" || undefined}
      tabIndex={editing ? -1 : 0}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false);
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "ArrowRight") {
          event.preventDefault();
          moveByArrow(1);
        }
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          moveByArrow(-1);
        }
      }}
      onTouchStart={(event) => {
        touch.current = event.touches[0].clientX;
      }}
      onTouchEnd={(event) => {
        if (
          touch.current !== null &&
          Math.abs(event.changedTouches[0].clientX - touch.current) > 40
        )
          move(event.changedTouches[0].clientX < touch.current ? 1 : -1);
        touch.current = null;
      }}
      style={
        {
          "--visible": Math.min(settings.visible, length),
          "--mobile-visible": Math.min(settings.mobileVisible, length),
          "--carousel-gap": `${settings.gap}px`,
          "--transition": `${settings.transition}ms`,
          "--carousel-align": slideAlignment[settings.slideAlignment ?? "top"],
        } as CSSProperties
      }
    >
      {settings.arrows && (
        <div className={styles.carouselControls} data-placement={settings.arrowPlacement}>
          <button
            type="button"
            aria-label={`Previous ${source === "posts" ? "story" : "video"}`}
            disabled={playing || (!settings.loop && indexSafe === 0)}
            onClick={() => moveByArrow(-1)}
          >
            ⟵
          </button>
          <button
            type="button"
            aria-label={`Next ${source === "posts" ? "story" : "video"}`}
            disabled={playing || (!settings.loop && indexSafe === stops - 1)}
            onClick={() => moveByArrow(1)}
          >
            ⟶
          </button>
        </div>
      )}
      <div className={styles.carouselWindow}>
        <div
          key={indexSafe}
          className={`${styles.carouselTrack} ${center ? styles.centerTrack : ""}`}
        >
          {slides.map(({ item, offset }) => (
            <div
              key={source === "posts" ? posts[item].id : item}
              className={styles.carouselItem}
              inert={(!arc && !editing && offset >= count) || undefined}
              aria-hidden={(!arc && !editing && offset >= count) || undefined}
              data-active={(arc ? offset === 0 : center && offset === 1) || undefined}
              data-arc-position={arc ? offset : undefined}
            >
              {source === "posts" ? (
                <PostCard
                  post={posts[item]}
                  radius={settings.cardRadius}
                  variant={arc ? "overlay" : settings.articleCard}
                  showMeta={!arc}
                  loading={arc ? offset === 0 ? "eager" : "lazy" : undefined}
                />
              ) : (
                <VideoCard
                  video={videos[item]}
                  radius={settings.cardRadius}
                  onPlaying={setPlaying}
                />
              )}
            </div>
          ))}
        </div>
      </div>
      {settings.dots && (
        <div className={styles.carouselDots}>
          {Array.from({ length: stops }, (_, item) => (
            <button
              key={item}
              type="button"
              aria-label={`Go to slide ${item + 1}`}
              aria-current={indexSafe === item ? "true" : undefined}
              onClick={() => !editing && !playing && setIndex(item)}
            />
          ))}
        </div>
      )}
      <span className={styles.srOnly} aria-live={settings.autoplay ? "off" : "polite"}>
        Slide {indexSafe + 1} of {stops}
      </span>
    </div>
  );
}

function carouselSlides(track: HTMLElement) {
  return Array.from(track.children).filter(
    (child): child is HTMLElement =>
      child instanceof HTMLElement &&
      (child.hasAttribute("data-budgetly-block-id") || child.classList.contains(styles.customSlide)) &&
      child.offsetWidth > 0,
  );
}

function slideDistance(trackBox: DOMRect, slide: HTMLElement, center: boolean) {
  const box = slide.getBoundingClientRect();
  return box.left - trackBox.left + (center ? (box.width - trackBox.width) / 2 : 0);
}

function clearCarouselOrder(track: HTMLElement) {
  if (!track.hasAttribute("data-infinite")) return;
  track.removeAttribute("data-infinite");
  track.style.removeProperty("--carousel-end-order");
  for (const child of track.children) {
    if (child instanceof HTMLElement) child.style.removeProperty("--carousel-order");
  }
}

export function CustomCarousel({
  settings,
  children,
  label = "Custom slides carousel",
  itemLabel = "custom slide",
  controlsClassName = "",
}: {
  settings: CarouselSettings;
  children: ReactNode;
  label?: string;
  itemLabel?: string;
  controlsClassName?: string;
}) {
  const { editing } = useWebsiteEnvironment();
  const viewport = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLElement | null>(null);
  const animation = useRef(0);
  const slideAnimations = useRef<Animation[]>([]);
  const [paused, setPaused] = useState(false);
  const [position, setPosition] = useState({ index: 0, count: 0, atEnd: false });
  const centered = settings.layout === "center";
  const infinite = centered && settings.infinite === true;
  const loop = settings.loop || infinite;
  const track = useCallback(
    () => viewport.current?.querySelector<HTMLElement>(`:scope > .${styles.customTrack}`),
    [],
  );

  const goTo = useCallback((element: HTMLElement, target: number, animate = true) => {
    cancelAnimationFrame(animation.current);
    animation.current = 0;
    const start = element.scrollLeft;
    const next = Math.min(Math.max(0, element.scrollWidth - element.clientWidth), Math.max(0, target));
    const duration = animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? settings.transition
      : 0;
    if (!(duration > 0) || Math.abs(start - next) < 1) {
      element.scrollLeft = next;
      return;
    }
    const begun = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - begun) / duration);
      element.scrollLeft = start + (next - start) * (1 - Math.pow(1 - progress, 3));
      animation.current = progress < 1 ? requestAnimationFrame(tick) : 0;
    };
    animation.current = requestAnimationFrame(tick);
  }, [settings.transition]);

  const selectSlide = useCallback((element: HTMLElement, slides: HTMLElement[], index: number, animate = true) => {
    const slide = slides[index];
    const rotate = infinite && !editing && slides.length >= 3;
    const previous = rotate && slide && active.current !== slide && active.current &&
      animate && settings.transition > 0 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? slides.map((item) => item.getBoundingClientRect().left)
      : null;

    for (const running of slideAnimations.current) running.cancel();
    slideAnimations.current = [];

    if (rotate) {
      // Keep the authored DOM order and place the neighbours around the active slide visually.
      element.setAttribute("data-infinite", "");
      element.style.setProperty("--carousel-end-order", String(slides.length));
      carouselCenteredOrder(slides.length, index).forEach((slideIndex, order) => {
        slides[slideIndex].style.setProperty("--carousel-order", String(order));
      });
    } else {
      clearCarouselOrder(element);
    }

    if (centered && active.current !== slide) {
      active.current?.removeAttribute("data-carousel-active");
      slide?.setAttribute("data-carousel-active", "");
      active.current = slide ?? null;
    }
    if (centered)
      setPosition({ index, count: slides.length, atEnd: index >= slides.length - 1 });
    if (!slide) return;
    const bounds = element.getBoundingClientRect();
    const scale = bounds.width / element.offsetWidth || 1;
    goTo(element, element.scrollLeft + slideDistance(bounds, slide, centered) / scale, animate && !rotate);

    if (previous) {
      const maxTravel = slide.offsetWidth + settings.gap;
      slides.forEach((item, itemIndex) => {
        const offset = (previous[itemIndex] - item.getBoundingClientRect().left) / scale;
        // A slide wrapping to the far side should enter there instead of crossing the centre.
        if (Math.abs(offset) < 1 || Math.abs(offset) > maxTravel) return;
        slideAnimations.current.push(item.animate(
          [{ translate: `${offset}px 0` }, { translate: "0 0" }],
          { duration: settings.transition, easing: "ease-out" },
        ));
      });
    }
  }, [centered, editing, goTo, infinite, settings.gap, settings.transition]);

  const move = useCallback((direction: number, requestedCount = 1) => {
    const element = track();
    if (!element || editing) return;
    const slides = carouselSlides(element);
    const delta = direction * carouselMoveCount(requestedCount, slides.length);
    if (centered) {
      const index = active.current ? Math.max(0, slides.indexOf(active.current)) : 0;
      selectSlide(element, slides, carouselIndex(index, delta, slides.length, loop));
      return;
    }
    const step = slides[0]?.offsetWidth || element.clientWidth;
    const atEnd = element.scrollLeft >= element.scrollWidth - element.clientWidth - 3;
    const target =
      loop && delta > 0 && atEnd
        ? 0
        : loop && delta < 0 && element.scrollLeft <= 0
          ? element.scrollWidth - element.clientWidth
          : element.scrollLeft + delta * (step + settings.gap);
    goTo(element, target);
  }, [track, editing, centered, selectSlide, loop, settings.gap, goTo]);
  const moveByArrow = (direction: number) => move(direction, settings.slidesToMove);

  useLayoutEffect(() => {
    const mountedTrack = track();
    if (!mountedTrack) return;
    const element = mountedTrack;
    let timer = 0;
    let width = element.clientWidth;
    function syncEqual() {
      const slides = carouselSlides(element);
      const step = slides[0]?.offsetWidth || element.clientWidth;
      setPosition({
        index: Math.max(0, Math.round(element.scrollLeft / (step + settings.gap)) || 0),
        count: slides.length,
        atEnd: element.scrollLeft >= element.scrollWidth - element.clientWidth - 3,
      });
    }
    function syncCentered() {
      const slides = carouselSlides(element);
      const previous = active.current ? slides.indexOf(active.current) : -1;
      selectSlide(
        element,
        slides,
        previous >= 0 ? previous : carouselStartIndex(settings.startingSlide, slides.length),
        false,
      );
    }
    function onScroll() {
      if (!centered) {
        syncEqual();
        return;
      }
      if (animation.current || editing || slideAnimations.current.some((item) => item.playState === "running"))
        return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (animation.current || slideAnimations.current.some((item) => item.playState === "running"))
          return;
        const slides = carouselSlides(element);
        const bounds = element.getBoundingClientRect();
        const nearest = slides.reduce((best, slide, index) => {
          const distance = Math.abs(slideDistance(bounds, slide, true));
          return distance < best.distance ? { index, distance } : best;
        }, { index: 0, distance: Infinity });
        if (slides.length > 0 && (
          slides[nearest.index] !== active.current || (infinite && nearest.distance > 1)
        )) selectSlide(element, slides, nearest.index);
      }, 130);
    }
    if (centered) syncCentered();
    else {
      const slides = carouselSlides(element);
      selectSlide(element, slides, carouselStartIndex(settings.startingSlide, slides.length), false);
      syncEqual();
    }
    const resize = new ResizeObserver(() => {
      if (!centered) syncEqual();
      else if (width !== element.clientWidth) {
        width = element.clientWidth;
        syncCentered();
      }
    });
    const mutation = new MutationObserver(centered ? syncCentered : syncEqual);
    resize.observe(element);
    mutation.observe(element, { childList: true });
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      resize.disconnect();
      mutation.disconnect();
      element.removeEventListener("scroll", onScroll);
      window.clearTimeout(timer);
      cancelAnimationFrame(animation.current);
      animation.current = 0;
      for (const running of slideAnimations.current) running.cancel();
      slideAnimations.current = [];
      clearCarouselOrder(element);
      active.current?.removeAttribute("data-carousel-active");
      active.current = null;
    };
  }, [centered, editing, infinite, selectSlide, settings.gap, settings.startingSlide, track]);

  useEffect(() => {
    if (editing || paused || !settings.autoplay || position.count < 2) return;
    const timer = window.setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) move(1);
    }, Math.max(1000, settings.interval));
    return () => window.clearInterval(timer);
  }, [editing, paused, settings.autoplay, settings.interval, position.count, move]);

  return (
    <div
      ref={viewport}
      className={styles.carousel}
      data-custom-layout={settings.layout}
      role="region"
      aria-roledescription="carousel"
      aria-label={label}
      tabIndex={editing ? -1 : 0}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false);
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
          event.preventDefault();
          moveByArrow(event.key === "ArrowLeft" ? -1 : 1);
        }
      }}
      style={
        {
          "--visible": settings.visible,
          "--mobile-visible": settings.mobileVisible,
          "--carousel-gap": `${settings.gap}px`,
          "--carousel-align": settings.slideAlignment
            ? slideAlignment[settings.slideAlignment]
            : "stretch",
        } as CSSProperties
      }
    >
      {settings.arrows && (
        <div className={`${styles.carouselControls} ${controlsClassName}`} data-placement={settings.arrowPlacement}>
          <button
            type="button"
            aria-label={`Previous ${itemLabel}`}
            disabled={position.count < 2 || (!loop && position.index === 0)}
            onClick={() => moveByArrow(-1)}
          >
            ⟵
          </button>
          <button
            type="button"
            aria-label={`Next ${itemLabel}`}
            disabled={position.count < 2 || (!loop && position.atEnd)}
            onClick={() => moveByArrow(1)}
          >
            ⟶
          </button>
        </div>
      )}
      {children}
      {settings.dots && (
        <div className={styles.carouselDots}>
          {Array.from({ length: position.count }, (_, index) => (
            <button
              key={index}
              type="button"
              aria-label={`Go to ${itemLabel} ${index + 1}`}
              aria-current={position.index === index ? "true" : undefined}
              onClick={() => {
                const element = track();
                if (element && !editing) selectSlide(element, carouselSlides(element), index);
              }}
            />
          ))}
        </div>
      )}
      {centered && position.count > 0 && (
        <span className={styles.srOnly} aria-live={settings.autoplay ? "off" : "polite"}>
          Slide {position.index + 1} of {position.count}
        </span>
      )}
    </div>
  );
}
