"use client";
/* eslint-disable @next/next/no-img-element */
import type { CSSProperties, ReactNode } from "react";
import { Render, type Config, type Fields } from "@puckeditor/core";
import { BlockFrame, CarouselWidget, MenuWidget, PostsWidget, SubscribeWidget } from "./widgets";
import { useWebsiteEnvironment, WebsiteEnvironmentContext } from "./environment";
import {
  defaultCarousel,
  defaultQuery,
  websiteStyle,
  type WebsiteProps,
  type WebsiteRoot,
} from "./model";
import { queryArticles, safeWebsiteLink, type PostQuery } from "./queries";
import { defaultMenu, demoVideos } from "./templates/flywill/data";
import { flywillAssets } from "./templates/flywill/assets";
import type { BlockStyle } from "@/components/editor/mock-data";
import { footerOverlapInsets, layoutSharedFooter } from "./site-part-layout";
import { overlapLength } from "../shared/margin";
import styles from "./website-blocks.module.css";
export { WEBSITE_BLOCKS, websiteStyle } from "./model";
export type { WebsiteProps, WebsiteBlockType } from "./model";
export const safeLink = safeWebsiteLink;
export function safeImage(url: string) {
  return /^(https?:\/\/|\/(?!\/))/i.test(url) ? url : "/editor/landscape.svg";
}

const common = {
  name: { type: "text" },
  style: { type: "custom", render: () => <></> },
  anchor: { type: "text", label: "Anchor ID" },
} as const;
const boolOptions = [
  { label: "Enabled", value: true },
  { label: "Disabled", value: false },
];
const queryField: Fields<{ query: PostQuery }>["query"] = {
  type: "custom",
  label: "Article query",
  render: ({ value, onChange }) => (
    <div className={styles.queryFields}>
      <label>
        Source
        <select
          value={value.source}
          onChange={(event) =>
            onChange({
              ...value,
              source: event.target.value as PostQuery["source"],
            })
          }
        >
          <option value="latest">Latest articles</option>
          <option value="featured">Featured articles</option>
          <option value="manual">Manual selection</option>
        </select>
      </label>
      <label>
        Article count
        <input
          type="number"
          min={1}
          max={24}
          value={value.count}
          onChange={(event) =>
            onChange({
              ...value,
              count: Math.max(1, Math.min(24, Number(event.target.value))),
            })
          }
        />
      </label>
      <label>
        Order
        <select
          value={value.order}
          onChange={(event) =>
            onChange({
              ...value,
              order: event.target.value as PostQuery["order"],
            })
          }
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
      </label>
      <label>
        Category
        <input
          placeholder="All categories"
          value={value.category}
          onChange={(event) => onChange({ ...value, category: event.target.value })}
        />
      </label>
      {value.source === "manual" && (
        <label>
          Article IDs (comma separated)
          <input
            value={value.ids.join(", ")}
            onChange={(event) =>
              onChange({
                ...value,
                ids: event.target.value
                  .split(",")
                  .map((id) => id.trim())
                  .filter(Boolean),
              })
            }
          />
        </label>
      )}
      <small>
        Sample IDs: nvidia, security, qwen, claude, microsoft, ambient. Categories: AI news,
        Research.
      </small>
    </div>
  ),
};
const renderExtra = ({ fields }: { fields: Partial<Record<string, ReactNode>> }) => (
  <>
    {Object.entries(fields)
      .filter(([key]) => !["name", "style", "text", "src", "level"].includes(key))
      .map(([key, field]) => (
        <div key={key}>{field}</div>
      ))}
  </>
);
const slotFields = { ...common, content: { type: "slot" } } as const;

function SharedPart({ part, placement }: { part: "header" | "footer"; placement: BlockStyle }) {
  const env = useWebsiteEnvironment();
  const source = env.parts?.[part];
  if (env.renderingPart) return <p>A shared site part cannot contain another shared part.</p>;
  if (!source) return <p>Choose a shared {part}.</p>;
  const data = part === "footer" ? layoutSharedFooter(source, placement) : source;
  const insets = part === "footer" ? footerOverlapInsets(placement) : { desktop: 0, phone: 0 };
  return (
    <>
      {env.editing && (
        <button
          type="button"
          className={styles.editPart}
          onClick={() => env.onEditPart?.(part)}
          style={
            insets.desktop || insets.phone
              ? ({
                  "--part-edit-inset": overlapLength(insets.desktop, 24),
                  "--part-edit-inset-mobile": overlapLength(insets.phone, 24),
                } as CSSProperties)
              : undefined
          }
        >
          Edit global {part} ↗
        </button>
      )}
      <WebsiteEnvironmentContext.Provider value={{ ...env, renderingPart: true }}>
        <Render config={websiteConfig} data={data} />
      </WebsiteEnvironmentContext.Provider>
    </>
  );
}
export const websiteConfig: Config<WebsiteProps, WebsiteRoot> = {
  root: {
    fields: {
      title: { type: "text" },
      contentWidth: {
        type: "number",
        label: "Shared content width",
        min: 600,
        max: 1600,
      },
      gutter: { type: "number", label: "Outer gutter", min: 0, max: 100 },
      background: { type: "text", label: "Page background" },
      partOnly: { type: "custom", render: () => <></> },
    },
    defaultProps: {
      title: "Flywill AI",
      contentWidth: 1120,
      gutter: 24,
      background: "#118DEE",
      partOnly: false,
    },
    render: ({ children, contentWidth = 1120, gutter = 24, background = "#118DEE", partOnly }) =>
      partOnly ? (
        <>{children}</>
      ) : (
        <div
          className={styles.page}
          style={
            {
              "--site-content-width": `${contentWidth}px`,
              "--site-gutter": `${gutter}px`,
              background,
            } as CSSProperties
          }
        >
          {children}
        </div>
      ),
  },
  components: {
    Section: {
      label: "Section",
      inline: true,
      fields: slotFields,
      renderFields: renderExtra,
      defaultProps: {
        name: "Section",
        style: websiteStyle("Section", { padding: 32, gap: 18 }),
        content: [],
      },
      render: ({ content: Content, ...props }) => (
        <BlockFrame {...props}>
          <Content
            className={styles.slot}
            data-direction={props.style.direction}
            minEmptyHeight={80}
            style={{
              position: "static",
              display: props.style.direction === "Grid" ? "grid" : "flex",
              gridTemplateColumns: `repeat(${props.style.columns}, minmax(0, 1fr))`,
              flexDirection: props.style.direction === "Horizontal" ? "row" : "column",
              alignItems: props.style.direction === "Horizontal" ? "center" : undefined,
              gap: props.style.gap,
            }}
          />
        </BlockFrame>
      ),
    },
    Container: {
      label: "Container",
      inline: true,
      fields: slotFields,
      renderFields: renderExtra,
      defaultProps: {
        name: "Container",
        style: websiteStyle("Container", { contentWidth: true, gap: 18 }),
        content: [],
      },
      render: ({ content: Content, ...props }) => (
        <BlockFrame {...props}>
          <Content
            className={styles.slot}
            data-direction={props.style.direction}
            minEmptyHeight={70}
            style={{
              position: "static",
              display: props.style.direction === "Grid" ? "grid" : "flex",
              gridTemplateColumns: `repeat(${props.style.columns}, minmax(0, 1fr))`,
              flexDirection: props.style.direction === "Horizontal" ? "row" : "column",
              alignItems: props.style.direction === "Horizontal" ? "center" : undefined,
              gap: props.style.gap,
            }}
          />
        </BlockFrame>
      ),
    },
    Heading: {
      label: "Heading",
      inline: true,
      fields: {
        ...common,
        text: { type: "textarea", contentEditable: true },
        level: {
          type: "select",
          options: ["h1", "h2", "h3"].map((value) => ({ label: value, value })),
        },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Heading",
        text: "A new idea starts here",
        level: "h2",
        style: websiteStyle("Heading", {
          fontSize: 36,
          weight: "Semibold",
          lineHeight: 1.2,
        }),
      },
      render: ({ text, level: Tag, ...props }) => (
        <BlockFrame {...props}>
          <Tag className={styles.copy}>{text as ReactNode}</Tag>
        </BlockFrame>
      ),
    },
    Text: {
      label: "Text",
      inline: true,
      fields: { ...common, text: { type: "textarea", contentEditable: true } },
      renderFields: renderExtra,
      defaultProps: {
        name: "Text",
        text: "Share a thought, tell a story, or give your readers something to look forward to.",
        style: websiteStyle("Text", { lineHeight: 1.7 }),
      },
      render: ({ text, ...props }) => (
        <BlockFrame {...props}>
          <p className={styles.copy}>{text as ReactNode}</p>
        </BlockFrame>
      ),
    },
    Image: {
      label: "Image",
      inline: true,
      fields: { ...common, src: { type: "text" } },
      renderFields: renderExtra,
      defaultProps: {
        name: "Image",
        src: "/editor/landscape.svg",
        style: websiteStyle("Image", {
          heightMode: "Fixed",
          height: 220,
          radius: 12,
        }),
      },
      render: ({ src, ...props }) => (
        <BlockFrame {...props}>
          <img
            className={styles.image}
            src={safeImage(src)}
            alt={props.style.alt}
            style={{
              objectFit:
                props.style.fit === "Contain"
                  ? "contain"
                  : props.style.fit === "Original"
                    ? "none"
                    : "cover",
              borderRadius: "inherit",
              flex: props.style.heightMode !== "Hug" ? 1 : undefined,
              minHeight: 0,
            }}
          />
        </BlockFrame>
      ),
    },
    Logo: {
      label: "Logo",
      inline: true,
      fields: {
        ...common,
        src: { type: "text" },
        href: { type: "text", label: "Logo link" },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Logo",
        src: flywillAssets.logo,
        href: "#home",
        style: websiteStyle("Logo", {
          widthMode: "Fixed",
          width: 114,
          alt: "Flywill AI",
        }),
      },
      render: ({ src, href, ...props }) => (
        <BlockFrame {...props}>
          <a
            href={safeLink(href)}
            onClick={props.puck.isEditing ? (event) => event.preventDefault() : undefined}
          >
            <img
              className={styles.image}
              src={safeImage(src)}
              alt={props.style.alt || "Publication logo"}
            />
          </a>
        </BlockFrame>
      ),
    },
    Button: {
      label: "Button",
      inline: true,
      fields: common,
      renderFields: renderExtra,
      defaultProps: {
        name: "Button",
        style: websiteStyle("Button", {
          widthMode: "Hug",
          padding: 12,
          fontSize: 14,
          weight: "Medium",
          radius: 99,
          color: "#FFFFFF",
          background: "#2370D5",
          label: "Explore the latest →",
          url: "#latest",
        }),
      },
      render: (props) => (
        <BlockFrame {...props}>
          <a
            className={styles.button}
            href={safeLink(props.style.url)}
            onClick={props.puck.isEditing ? (event) => event.preventDefault() : undefined}
          >
            {props.style.label}
          </a>
        </BlockFrame>
      ),
    },
    Columns: {
      label: "Columns",
      inline: true,
      fields: slotFields,
      renderFields: renderExtra,
      defaultProps: {
        name: "Columns",
        style: websiteStyle("Columns", { padding: 0, columns: 2, gap: 22 }),
        content: [],
      },
      render: ({ content: Content, ...props }) => (
        <BlockFrame {...props}>
          <Content
            className={styles.columns}
            collisionAxis="dynamic"
            minEmptyHeight={100}
            style={
              {
                "--column-count": props.style.columns,
                gap: props.style.gap,
              } as CSSProperties
            }
          />
        </BlockFrame>
      ),
    },
    Menu: {
      label: "Menu",
      inline: true,
      fields: {
        ...common,
        layout: {
          type: "select",
          options: [
            { label: "Horizontal", value: "horizontal" },
            { label: "Vertical", value: "vertical" },
          ],
        },
        items: {
          type: "array",
          arrayFields: {
            label: { type: "text" },
            href: { type: "text", label: "Link" },
            pageId: {
              type: "custom",
              label: "Website page",
              render: ({ value, onChange }) => <PageLinkField value={value} onChange={onChange} />,
            },
          },
          defaultItemProps: { label: "New link", href: "#home" },
          getItemSummary: (item) => item.label,
        },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Menu",
        layout: "horizontal",
        items: defaultMenu,
        style: websiteStyle("Menu", { fontSize: 12, color: "#566B82" }),
      },
      render: ({ items, layout, ...props }) => (
        <BlockFrame {...props}>
          <MenuWidget items={items} layout={layout} />
        </BlockFrame>
      ),
    },
    SubscribeForm: {
      label: "Subscribe form",
      inline: true,
      fields: {
        ...common,
        placeholder: { type: "text" },
        label: { type: "text", label: "Submit label" },
        compact: { type: "radio", options: boolOptions },
        icon: { type: "text", label: "Arrow icon URL" },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Subscribe form",
        placeholder: "Email address",
        label: "Subscribe",
        compact: false,
        icon: flywillAssets.arrow,
        style: websiteStyle("SubscribeForm", {
          widthMode: "Fixed",
          width: 460,
          align: "center",
        }),
      },
      render: ({ placeholder, label, compact, icon, ...props }) => (
        <BlockFrame {...props}>
          <SubscribeWidget placeholder={placeholder} label={label} compact={compact} icon={icon} />
        </BlockFrame>
      ),
    },
    Posts: {
      label: "Posts",
      inline: true,
      fields: {
        ...common,
        query: queryField,
        layout: {
          type: "select",
          options: [
            { label: "Lead + list", value: "lead-list" },
            { label: "Grid", value: "grid" },
            { label: "List", value: "list" },
          ],
        },
        showMeta: { type: "radio", options: boolOptions },
        cardRadius: { type: "number", label: "Image radius", min: 0, max: 80 },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Posts",
        query: defaultQuery,
        layout: "lead-list",
        showMeta: true,
        cardRadius: 12,
        style: websiteStyle("Posts"),
      },
      render: ({ query, layout, showMeta, cardRadius, ...props }) => (
        <BlockFrame {...props}>
          <QueriedPosts query={query} layout={layout} showMeta={showMeta} cardRadius={cardRadius} />
        </BlockFrame>
      ),
    },
    Carousel: {
      label: "Carousel",
      inline: true,
      fields: {
        ...common,
        source: {
          type: "select",
          options: [
            { label: "Articles", value: "posts" },
            { label: "YouTube videos", value: "videos" },
            { label: "Custom slides", value: "custom" },
          ],
        },
        query: queryField,
        videos: {
          type: "array",
          label: "Video items (demo URLs)",
          arrayFields: {
            title: { type: "text" },
            thumbnail: { type: "text" },
            url: { type: "text", label: "YouTube URL" },
            date: { type: "text" },
            duration: { type: "text" },
          },
          defaultItemProps: demoVideos[0],
          getItemSummary: (item) => item.title,
        },
        settings: {
          type: "object",
          label: "Carousel behaviour",
          objectFields: {
            layout: {
              type: "select",
              options: [
                { label: "Equal cards", value: "equal" },
                { label: "Large centre card", value: "center" },
              ],
            },
            autoplay: { type: "radio", options: boolOptions },
            interval: {
              type: "number",
              label: "Autoplay interval (ms)",
              min: 1000,
              max: 60000,
            },
            transition: {
              type: "number",
              label: "Transition (ms)",
              min: 0,
              max: 2000,
            },
            loop: { type: "radio", options: boolOptions },
            visible: { type: "number", label: "Desktop cards", min: 1, max: 5 },
            mobileVisible: {
              type: "number",
              label: "Phone cards",
              min: 1,
              max: 2,
            },
            gap: { type: "number", min: 0, max: 80 },
            cardRadius: { type: "number", min: 0, max: 80 },
            arrows: { type: "radio", options: boolOptions },
            dots: { type: "radio", options: boolOptions },
          },
        },
        content: { type: "slot", allow: ["Slide"] },
      },
      renderFields: renderExtra,
      resolveFields: ({ props }, { fields }) => {
        const result = Object.fromEntries(
          Object.entries(fields).filter(([key]) =>
            props.source === "posts"
              ? !["videos", "content"].includes(key)
              : props.source === "videos"
                ? !["query", "content"].includes(key)
                : !["query", "videos"].includes(key),
          ),
        ) as typeof fields;
        if (result.settings?.type === "object")
          result.settings = {
            ...result.settings,
            objectFields: Object.fromEntries(
              Object.entries(result.settings.objectFields).filter(([key]) =>
                props.source === "custom"
                  ? !["layout", "cardRadius"].includes(key)
                  : props.settings.layout === "center"
                    ? key !== "visible"
                    : true,
              ),
            ) as typeof result.settings.objectFields,
          };
        return result;
      },
      defaultProps: {
        name: "Carousel",
        source: "posts",
        query: { ...defaultQuery, source: "featured", count: 6 },
        videos: demoVideos,
        settings: defaultCarousel,
        content: [],
        style: websiteStyle("Carousel"),
      },
      render: ({ source, query, videos, settings, content: Content, ...props }) => (
        <BlockFrame {...props}>
          <QueriedCarousel source={source} query={query} videos={videos} settings={settings}>
            <Content className={styles.customTrack} minEmptyHeight={100} />
          </QueriedCarousel>
        </BlockFrame>
      ),
    },
    Slide: {
      label: "Slide",
      inline: true,
      fields: slotFields,
      renderFields: renderExtra,
      defaultProps: {
        name: "Slide",
        content: [],
        style: websiteStyle("Slide", {
          padding: 20,
          background: "#F0F7FF",
          radius: 12,
        }),
      },
      render: ({ content: Content, ...props }) => (
        <BlockFrame {...props} className={styles.customSlide}>
          <Content minEmptyHeight={100} />
        </BlockFrame>
      ),
    },
    SocialLinks: {
      label: "Social links",
      inline: true,
      fields: {
        ...common,
        items: {
          type: "array",
          arrayFields: {
            label: { type: "text" },
            icon: { type: "text", label: "Icon URL" },
            href: { type: "text", label: "Link" },
          },
          defaultItemProps: {
            label: "Social profile",
            icon: flywillAssets.instagram,
            href: "#footer",
          },
          getItemSummary: (item) => item.label,
        },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Social links",
        items: [
          {
            label: "Instagram",
            icon: flywillAssets.instagram,
            href: "https://www.instagram.com/",
          },
          {
            label: "LinkedIn",
            icon: flywillAssets.linkedin,
            href: "https://www.linkedin.com/",
          },
          {
            label: "Facebook",
            icon: flywillAssets.facebook,
            href: "https://www.facebook.com/",
          },
        ],
        style: websiteStyle("SocialLinks", {
          widthMode: "Hug",
          align: "right",
        }),
      },
      render: ({ items, ...props }) => (
        <BlockFrame {...props}>
          <div className={styles.socialLinks}>
            {items.map((item, i) => (
              <a
                key={i}
                href={safeLink(item.href)}
                aria-label={item.label}
                onClick={props.puck.isEditing ? (event) => event.preventDefault() : undefined}
              >
                <img src={safeImage(item.icon)} alt="" />
              </a>
            ))}
          </div>
        </BlockFrame>
      ),
    },
    SitePart: {
      label: "Shared site part",
      inline: true,
      fields: {
        ...common,
        part: {
          type: "select",
          options: [
            { label: "Global header", value: "header" },
            { label: "Global footer", value: "footer" },
          ],
        },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Shared header",
        part: "header",
        style: websiteStyle("SitePart"),
      },
      render: ({ part, ...props }) => <SitePartBlock part={part} {...props} />,
    },
  },
};

function PageLinkField({ value, onChange }: { value?: string; onChange: (value: string) => void }) {
  const { pages } = useWebsiteEnvironment();
  return (
    <label style={{ display: "grid", gap: 6, fontSize: 12 }}>
      Link to a page
      <select
        aria-label="Link to a page"
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value)}
        style={{ padding: 8, border: "1px solid #d7dde5", borderRadius: 4 }}
      >
        <option value="">Custom link</option>
        {value && !pages?.some((page) => page.id === value) && (
          <option value={value}>Deleted page — choose another</option>
        )}
        {pages?.map((page) => (
          <option key={page.id} value={page.id}>
            {page.name} ({page.path})
          </option>
        ))}
      </select>
      <small>A selected page follows URL changes. The Link field can hold a #section anchor.</small>
    </label>
  );
}
function QueriedPosts({
  query,
  layout,
  showMeta,
  cardRadius,
}: Pick<WebsiteProps["Posts"], "query" | "layout" | "showMeta" | "cardRadius">) {
  const env = useWebsiteEnvironment();
  return (
    <PostsWidget
      posts={queryArticles(env.articles, query, env.publicationId)}
      layout={layout}
      showMeta={showMeta}
      radius={cardRadius}
    />
  );
}
function QueriedCarousel({
  query,
  source,
  videos,
  settings,
  children,
}: Pick<WebsiteProps["Carousel"], "query" | "source" | "videos" | "settings"> & {
  children: ReactNode;
}) {
  const env = useWebsiteEnvironment();
  return (
    <CarouselWidget
      source={source}
      posts={queryArticles(env.articles, query, env.publicationId)}
      videos={videos}
      settings={settings}
    >
      {children}
    </CarouselWidget>
  );
}
function SitePartBlock({
  part,
  ...props
}: Omit<Parameters<typeof BlockFrame>[0], "children"> & {
  part: "header" | "footer";
}) {
  const env = useWebsiteEnvironment();
  const headerStyle = part === "header" ? env.parts?.header.content[0]?.props.style : undefined;
  return (
    <BlockFrame
      {...props}
      style={{
        ...props.style,
        ...(headerStyle?.position === "sticky"
          ? {
              position: "sticky",
              top: headerStyle.top || "16px",
              zIndex: headerStyle.zIndex || 40,
            }
          : {}),
      }}
      className={styles.sitePart}
    >
      <SharedPart part={part} placement={props.style} />
    </BlockFrame>
  );
}
