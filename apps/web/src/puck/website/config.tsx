"use client";
import {
  usesLegacyWidgetStyles,
  imageObjectFit,
  type MenuTheme,
} from "./widget-style";
import { WidgetThemeControl } from "@/components/editor/widget-theme-control";
import {
  ButtonIconPicker,
  ButtonIconStyleControl,
  ButtonHoverControl,
} from "@/components/editor/button-controls";
import { normalizeButtonIcon } from "./button-icons";
import { SIGN_IN_MODAL_HREF } from "./modal-link";
import { MY_ACCOUNT_PATH } from "../../components/editor/my-account-model";
import { ButtonContent } from "./button-icon";
import type { ButtonHoverStyle } from "./button-style";
import { InspectorFields } from "@/components/editor/responsive-inspector";
/* eslint-disable @next/next/no-img-element */
import type { ComponentType, CSSProperties, ReactNode } from "react";
import { Render, type Config, type Fields } from "@puckeditor/core";
import { BlockFrame, CarouselWidget, MenuWidget, PostsWidget, SubscribeWidget } from "./widgets";
import { useHiddenLink, useSiteAppearance, useWebsiteEnvironment, WebsiteEnvironmentContext } from "./environment";
import {
  accountWidgetProps,
  defaultCarousel,
  defaultQuery,
  websiteStyle,
  type WebsiteProps,
  type WebsiteRoot,
} from "./model";
import { safeWebsiteLink, type PostQuery } from "./queries";
import {
  defaultWebsiteMenu as defaultMenu,
  defaultWebsiteVideos as demoVideos,
  websiteAssets,
} from "./defaults";
import type { BlockStyle } from "@/components/editor/mock-data";
import { footerOverlapInsets, layoutSharedFooter } from "./site-part-layout";
import { overlapLength } from "../shared/margin";
import { carouselFieldVisible, carouselSettingVisible } from "../shared/inspector-controls";
import { defaultArchive, archiveSearchOptions } from "./archive";
import { sectionArticles, type ArticleDataSource } from "./article-source";
import styles from "./website-blocks.module.css";
import { ArticleWidget } from "../../content/website-blocks";
import { gridColumnStyles, websiteColumnTracks } from "../shared/grid";
import { layoutAlignment } from "../shared/responsive-layout";
import { resolveResponsiveStyle, WEBSITE_DEVICES } from "../shared/responsive-style";
import articleStyles from "../../content/article-header.module.css";
import { builderComponents } from "./builder-config";
import { WebsiteFormInspector } from "./form-inspector";
import { LinkPicker } from "@/components/editor/link-picker";
import { MenuDestinationField } from "@/components/editor/menu-destination-field";
import { InlineCopy } from "../../components/editor/inline-copy";
import { EditorImage } from "../../components/editor/editor-image";
import { DividerRule } from "../../components/editor/divider-rule";
import { dividerPaint } from "../shared/divider";
import { HEADING_LEVEL_OPTIONS, isHeadingLevel } from "../shared/heading-levels";
import { safeHex } from "./builder-model";
import { ColorPicker } from "@/components/editor/color-picker";
import { TextField } from "@/components/editor/style-inspector";
import { testimonialComponents } from "./testimonials";
import { teamCarousel } from "./team-carousel";
import { WebsiteLink } from "./website-link";
import { WebsitePageFrame } from "./page-frame";
import { resolveSiteBlockStyle, resolveSitePaint } from "./site-appearance";
export { WEBSITE_BLOCKS, websiteStyle } from "./model";
export type { WebsiteProps, WebsiteBlockType } from "./model";
export const safeLink = safeWebsiteLink;
export function safeImage(url: string) {
  return /^(https?:\/\/|\/(?!\/))/i.test(url) ||
    /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(url)
    ? url
    : "/editor/landscape.svg";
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
const articleDataSourceField: Fields<{ dataSource?: ArticleDataSource }>["dataSource"] = {
  type: "select",
  label: "Article collection",
  options: [
    { label: "Publication articles", value: "publication" },
    { label: "Shared dummy articles", value: "shared-demo" },
    { label: "Template demo articles", value: "demo" },
    { label: "Archive placeholders", value: "placeholder" },
  ],
};
const buttonHoverField = (
  allowIconColour = true,
): Fields<{ hover?: Partial<ButtonHoverStyle> }>["hover"] => ({
  type: "custom",
  label: "Hover styling",
  render: ({ value, onChange }) => (
    <ButtonHoverControl value={value} onChange={onChange} allowIconColour={allowIconColour} />
  ),
});
const buttonIconFields = {
  icon: {
    type: "custom",
    label: "Button icon",
    render: ({ value, onChange }) => <ButtonIconPicker value={value} onChange={onChange} />,
  },
  iconStyle: {
    type: "custom",
    label: "Icon styling",
    render: ({ value, onChange }) => (
      <ButtonIconStyleControl value={value} onChange={onChange} />
    ),
  },
  hover: buttonHoverField(),
} satisfies Pick<Fields<WebsiteProps["Button"]>, "icon" | "iconStyle" | "hover">;

function resolveButtonFields<T extends object>(fields: T, icon: unknown, iconOnly = false): T {
  const hasIcon = iconOnly || normalizeButtonIcon(icon) !== "none";
  return {
    ...Object.fromEntries(Object.entries(fields).filter(([key]) => key !== "iconStyle" || hasIcon)),
    hover: buttonHoverField(hasIcon),
  } as T;
}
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
          <option value="related">Related to the current article</option>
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
      {value.source !== "manual" && (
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
      )}
      {value.source !== "related" && (
        <label>
          Category
          <input
            placeholder="All categories"
            value={value.category}
            onChange={(event) => onChange({ ...value, category: event.target.value })}
          />
        </label>
      )}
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
      {value.source === "related" && (
        <small>Shows articles in the same category first, then fills with other articles.</small>
      )}
    </div>
  ),
};
const renderExtra = ({ fields }: { fields: Partial<Record<string, ReactNode>> }) => (
  <InspectorFields fields={fields} />
);
const copyFields = {
  ...common,
  text: { type: "textarea" },
  inlineContent: { type: "custom", render: () => <></> },
} as const;

function WebsiteCopy({ text, inlineContent, level, accentColor, ...props }:
  (WebsiteProps["Text"] & { level?: WebsiteProps["Heading"]["level"] }) &
  Pick<Parameters<typeof BlockFrame>[0], "id" | "puck">) {
  const { resolveHref } = useWebsiteEnvironment();
  const tag = isHeadingLevel(level) ? level : "p";
  return (
    <BlockFrame {...props}>
      <InlineCopy id={props.id} editing={props.puck.isEditing} as={tag}
        className={`${styles.copy} ${styles.gradientCopy}`} resolveHref={resolveHref}
        style={accentColor ? { "--text-accent": safeHex(accentColor, "inherit") } as CSSProperties : undefined}
        text={text} html={inlineContent?.html} />
    </BlockFrame>
  );
}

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
      <WebsiteEnvironmentContext.Provider value={{ ...env, renderingPart: part }}>
        <Render config={websiteConfig} data={data} />
      </WebsiteEnvironmentContext.Provider>
    </>
  );
}
function renderLayout(minEmptyHeight: number): Config<WebsiteProps>["components"]["Section"]["render"] {
  return function LayoutBlock({ content: Content, ...props }) {
    const { style } = props;
    const horizontalAlignment = WEBSITE_DEVICES.filter((device) =>
      layoutAlignment(resolveResponsiveStyle(style, device)).alignsHorizontally,
    ).join(" ");
    return (
      <BlockFrame {...props}>
        <Content
          className={styles.slot}
          data-direction={style.direction}
          data-content-alignment={style.contentAlign}
          data-phone-content-alignment={style.contentAlignMobile || style.contentAlign}
          data-horizontal-alignment={horizontalAlignment || undefined}
          minEmptyHeight={minEmptyHeight}
          style={{
            position: "static",
            display: style.direction === "Grid" ? "grid" : "flex",
            ...gridColumnStyles(style),
            ...websiteColumnTracks(),
            flexDirection: style.direction === "Horizontal" ? "row" : "column",
            alignItems: "var(--slot-align, stretch)",
            justifyItems: "var(--slot-justify-items, normal)",
            justifyContent: "var(--slot-justify-content, normal)",
            flexGrow: "var(--slot-grow, 0)",
            gap: style.gap,
          }}
        />
      </BlockFrame>
    );
  };
}

const baseWebsiteConfig: Config<WebsiteProps, WebsiteRoot> = {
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
      showHeader: { type: "custom", render: () => <></> },
      showFooter: { type: "custom", render: () => <></> },
      partOnly: { type: "custom", render: () => <></> },
      fullHeight: { type: "custom", render: () => <></> },
      customCss: { type: "custom", render: () => <></> },
      paywall: { type: "custom", render: () => <></> },
    },
    defaultProps: {
      title: "Your Publication",
      contentWidth: 1120,
      gutter: 24,
      background: "#118DEE",
      partOnly: false,
    },
    render: ({ children, partOnly, ...props }) =>
      partOnly ? <>{children}</> : <WebsitePageFrame {...props}>{children}</WebsitePageFrame>,
  },
  components: {
    ...builderComponents,
    ...testimonialComponents,
    TeamCarousel: teamCarousel,
    ArticleBreadcrumbs: {
      label: "Article breadcrumbs",
      fields: {
        ...common,
        archivePage: {
          type: "select",
          label: "Article index",
          options: [
            { label: "Newsletter", value: "newsletter" },
            { label: "Journal", value: "journal" },
          ],
        },
        showCategory: {
          type: "radio",
          label: "Show category",
          options: boolOptions,
        },
        showTitle: {
          type: "radio",
          label: "Show article title",
          options: boolOptions,
        },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Article breadcrumbs",
        style: websiteStyle("ArticleBreadcrumbs", {
          fontSize: 12,
          color: "#71839D",
        }),
        showCategory: true,
        showTitle: true,
      },
      render: (props) => <ArticleWidget {...props} kind="breadcrumbs" />,
    },
    ArticleExcerpt: {
      label: "Article excerpt",
      fields: common,
      renderFields: renderExtra,
      defaultProps: {
        name: "Article excerpt",
        style: websiteStyle("ArticleExcerpt", {
          fontSize: 17,
          lineHeight: 1.5,
          color: "#344054",
        }),
      },
      render: (props) => <ArticleWidget {...props} kind="excerpt" />,
    },
    ArticleAuthors: {
      label: "Article authors",
      fields: {
        ...common,
        showImages: {
          type: "radio",
          label: "Show profile images",
          options: boolOptions,
        },
        showDate: {
          type: "radio",
          label: "Show publication date",
          options: boolOptions,
        },
        showReadingTime: {
          type: "radio",
          label: "Show reading time",
          options: boolOptions,
        },
        avatarSize: {
          type: "number",
          label: "Avatar size (px)",
          min: 20,
          max: 80,
        },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Article authors",
        style: websiteStyle("ArticleAuthors", {
          fontSize: 13,
          color: "#0B2854",
          widthMode: "Hug",
        }),
        showImages: true,
        showDate: true,
        showReadingTime: false,
        avatarSize: 32,
      },
      render: (props) => <ArticleWidget {...props} kind="authors" />,
    },
    ArticleShare: {
      label: "Article sharing",
      fields: {
        ...common,
        showX: { type: "radio", label: "X", options: boolOptions },
        showLinkedIn: {
          type: "radio",
          label: "LinkedIn",
          options: boolOptions,
        },
        showFacebook: {
          type: "radio",
          label: "Facebook",
          options: boolOptions,
        },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Article sharing",
        style: websiteStyle("ArticleShare", {
          widthMode: "Hug",
          align: "right",
        }),
        showX: true,
        showLinkedIn: true,
        showFacebook: true,
      },
      render: (props) => <ArticleWidget {...props} kind="share" />,
    },
    ArticleByline: {
      label: "Article byline row",
      fields: slotFields,
      renderFields: renderExtra,
      defaultProps: {
        name: "Article byline row",
        style: websiteStyle("ArticleByline", { gap: 20 }),
        content: [],
      },
      render: ({ content: Content, ...props }) => (
        <BlockFrame {...props}>
          <Content
            className={articleStyles.byline}
            data-responsive-slot
            style={{
              position: "static",
              width: "100%",
              display: "flex",
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: props.style.gap,
            }}
            minEmptyHeight={48}
          />
        </BlockFrame>
      ),
    },
    ArticleTitle: {
      label: "Article title",
      fields: common,
      renderFields: renderExtra,
      defaultProps: {
        name: "Article title",
        style: websiteStyle("ArticleTitle", {
          fontSize: 46,
          lineHeight: 1.15,
          weight: "Bold",
        }),
      },
      render: (props) => <ArticleWidget {...props} kind="title" />,
    },
    ArticleMeta: {
      label: "Article metadata",
      fields: {
        ...common,
        showCategory: { type: "radio", label: "Show category", options: boolOptions },
        showDate: { type: "radio", label: "Show publication date", options: boolOptions },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Article metadata",
        style: websiteStyle("ArticleMeta", { fontSize: 13, color: "#647A93" }),
        showCategory: true,
        showDate: true,
      },
      render: (props) => <ArticleWidget {...props} kind="meta" />,
    },
    ArticleCover: {
      label: "Article cover",
      fields: common,
      renderFields: renderExtra,
      defaultProps: {
        name: "Article cover",
        style: websiteStyle("ArticleCover", { radius: 12 }),
      },
      render: (props) => <ArticleWidget {...props} kind="cover" />,
    },
    ArticleBody: {
      label: "Article body",
      fields: {
        ...common,
        layout: {
          type: "select",
          label: "Body layout",
          options: [
            { label: "Standard", value: "standard" },
            { label: "Section headings beside text", value: "section-rail" },
          ],
        },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Article body",
        style: websiteStyle("ArticleBody"),
      },
      render: (props) => <ArticleWidget {...props} kind="body" />,
    },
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
      render: renderLayout(80),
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
      render: renderLayout(70),
    },
    Heading: {
      label: "Heading",
      inline: true,
      fields: {
        ...copyFields,
        level: {
          type: "select",
          options: HEADING_LEVEL_OPTIONS,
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
      render: (props) => <WebsiteCopy {...props} level={isHeadingLevel(props.level) ? props.level : "h2"} />,
    },
    Text: {
      label: "Text",
      inline: true,
      fields: {
        ...copyFields,
        accentColor: {
          type: "custom", label: "Bold / highlight colour",
          render: ({ value, onChange }) => (
            <div>
              <ColorPicker label="Bold / highlight colour" value={value ?? "#2370D5"} onChange={onChange} />
              {value && <button type="button" onClick={() => onChange(undefined)}>Reset</button>}
            </div>
          ),
        },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Text",
        text: "Share a thought, tell a story, or give your readers something to look forward to.",
        style: websiteStyle("Text", { lineHeight: 1.7 }),
      },
      render: (props) => <WebsiteCopy {...props} />,
    },
    Divider: {
      label: "Divider",
      fields: { ...common, label: { type: "custom", render: () => <></> } },
      defaultProps: {
        name: "Divider",
        label: "",
        style: websiteStyle("Divider", { paddingTop: 12, paddingBottom: 12, dividerColor: "#071C4D", dividerThickness: 1, radius: 0 }),
      },
      render: ({ label, ...props }) => {
        const tablet = dividerPaint(resolveResponsiveStyle(props.style, "tablet"));
        const phone = dividerPaint(resolveResponsiveStyle(props.style, "mobile"));
        return (
          <BlockFrame {...props}>
            <DividerRule value={props.style} label={label} className={styles.divider} style={{
              "--tablet-divider-stroke": `${tablet.thickness}px ${tablet.pattern} ${tablet.color}`,
              "--tablet-divider-width": `${tablet.width}%`,
              "--phone-divider-stroke": `${phone.thickness}px ${phone.pattern} ${phone.color}`,
              "--phone-divider-width": `${phone.width}%`,
            } as CSSProperties} />
          </BlockFrame>
        );
      },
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
      render: ({ src, href, ...props }) => {
        const picture = <EditorImage id={props.id} editing={props.puck.isEditing} className={styles.image} src={safeImage(src)} alt={props.style.alt}
          style={{ objectFit: imageObjectFit(props.style.fit), borderRadius: "inherit",
            flex: props.style.heightMode !== "Hug" ? 1 : undefined, minHeight: 0 }} />;
        return <BlockFrame {...props}>
          {href ? <WebsiteLink href={href} editing={props.puck.isEditing}
            className={styles.imageLink}>{picture}</WebsiteLink> : picture}
        </BlockFrame>;
      },
    },
    Logo: {
      label: "Logo",
      inline: true,
      fields: {
        ...common,
        src: { type: "text" },
        href: { type: "custom", label: "Logo link", render: ({ value, onChange, readOnly }) =>
          <LinkPicker label="Logo link" value={{ href: value }} disabled={readOnly} onSave={({ href }) => onChange(href)} /> },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Logo",
        src: websiteAssets.logo,
        href: "#home",
        style: websiteStyle("Logo", {
          widthMode: "Fixed",
          width: 200,
          alt: "Your Publication",
        }),
      },
      render: ({ src, href, ...props }) => (
        <BlockFrame {...props}>
          <WebsiteLink href={href} editing={props.puck.isEditing}>
            <img
              className={styles.image}
              src={safeImage(src)}
              alt={props.style.alt || "Publication logo"}
            />
          </WebsiteLink>
        </BlockFrame>
      ),
    },
    Button: {
      label: "Button",
      inline: true,
      fields: {
        ...common,
        ...buttonIconFields,
      },
      renderFields: renderExtra,
      resolveFields: ({ props }, { fields }) => resolveButtonFields(fields, props.icon),
      defaultProps: {
        name: "Button",
        pageId: "",
        newTab: false,
        style: websiteStyle("Button", {
          widthMode: "Hug",
          padding: 12,
          fontSize: 14,
          weight: "Medium",
          radius: 99,
          color: "#FFFFFF",
          background: "#2370D5",
          label: "Explore the latest",
          url: "#latest",
        }),
      },
      render: LinkButton,
    },
    Account: {
      label: "Account",
      inline: true,
      fields: {
        ...common,
        signInLabel: {
          type: "custom",
          render: ({ value, onChange }) => (
            <TextField label="Signed-out text" value={value} onChange={(text) => onChange(text.slice(0, 120))} />
          ),
        },
        accountLabel: {
          type: "custom",
          render: ({ value, onChange }) => (
            <TextField label="Signed-in text" value={value} onChange={(text) => onChange(text.slice(0, 120))} />
          ),
        },
        iconOnly: {
          type: "radio", label: "Display",
          options: [{ label: "Show text", value: false }, { label: "Icon only", value: true }],
        },
        ...buttonIconFields,
      },
      renderFields: renderExtra,
      resolveFields: ({ props }, { fields }) => resolveButtonFields(fields, props.icon, props.iconOnly),
      defaultProps: accountWidgetProps(),
      render: AccountButton,
    },
    Columns: {
      label: "Columns",
      inline: true,
      fields: { ...slotFields, columnLayout: { type: "custom", render: () => <></> } },
      renderFields: renderExtra,
      defaultProps: {
        name: "Columns",
        style: websiteStyle("Columns", { padding: 0, columns: 2, gap: 22 }),
        content: [],
      },
      render: ({ content: Content, columnLayout, ...props }) => (
        <BlockFrame {...props}>
          <Content
            className={styles.columns}
            data-custom-columns-tablet={columnLayout?.tablet ? "true" : undefined}
            data-custom-columns-mobile={columnLayout?.mobile ? "true" : undefined}
            collisionAxis="dynamic"
            minEmptyHeight={100}
            style={
              {
                ...gridColumnStyles(props.style),
                ...websiteColumnTracks(columnLayout),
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
        theme: {
          type: "custom",
          label: "Menu appearance",
          render: ({ value, onChange }) => (
            <WidgetThemeControl
              kind="menu"
              value={value}
              onChange={(next) => onChange(next as Partial<MenuTheme>)}
            />
          ),
        },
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
            href: { type: "custom", label: "Goes to", render: (props) => <MenuDestinationField {...props} /> },
          },
          defaultItemProps: { label: "New link", href: "#home" },
          getItemSummary: (item) => item.label,
        },
      },
      renderFields: renderExtra,
      defaultProps: {
        name: "Menu",
        layout: "horizontal",
        theme: {},
        items: defaultMenu,
        style: websiteStyle("Menu", { fontSize: 14, color: "#566B82" }),
      },
      render: ({ items, layout, theme, ...props }) => (
        <BlockFrame {...props}>
          <MenuWidget
            items={items}
            layout={layout}
            theme={theme}
            legacy={usesLegacyWidgetStyles(props.style)}
          />
        </BlockFrame>
      ),
    },
    SubscribeForm: {
      label: "Subscribe form",
      inline: true,
      fields: { ...common, label: { type: "text" }, placeholder: { type: "text" }, compact: common.style },
      renderFields: () => <WebsiteFormInspector />,
      defaultProps: {
        name: "Subscribe form",
        layout: "auto",
        placeholder: "Email address",
        label: "Subscribe",
        compact: false,
        theme: {},
        icon: websiteAssets.arrow,
        style: websiteStyle("SubscribeForm", {
          widthMode: "Fixed",
          width: 460,
          align: "center",
        }),
      },
      render: ({ placeholder, label, compact, icon, showIcon, hover, theme, layout, afterSubmit, font, ...props }) => (
        <BlockFrame {...props}>
          <SubscribeWidget
            placeholder={placeholder}
            label={label}
            compact={compact}
            icon={icon}
            showIcon={showIcon}
            hover={hover}
            theme={theme}
            layout={layout}
            afterSubmit={afterSubmit}
            font={font}
            legacy={usesLegacyWidgetStyles(props.style)}
          />
        </BlockFrame>
      ),
    },
    Posts: {
      label: "Posts",
      inline: true,
      fields: {
        ...common,
        dataSource: articleDataSourceField,
        query: queryField,
        layout: {
          type: "select",
          label: "Post layout",
          options: [
            { label: "Lead + list", value: "lead-list" },
            { label: "Grid", value: "grid" },
            { label: "Image reveal cards", value: "image-reveal" },
            { label: "List", value: "list" },
            { label: "Alternating rows (2 / 3)", value: "alternating" },
          ],
        },
        showMeta: { type: "radio", options: boolOptions },
        cardAppearance: {
          type: "select",
          label: "Card appearance",
          options: [
            { label: "Standard", value: "standard" },
            { label: "Editorial", value: "editorial" },
          ],
        },
        cardRadius: { type: "number", label: "Image radius", min: 0, max: 80 },
        archive: {
          type: "object",
          label: "Archive layout",
          objectFields: {
            initialCount: {
              type: "number",
              label: "Initial articles",
              min: 1,
              max: 24,
            },
            batchSize: {
              type: "number",
              label: "Load more batch",
              min: 1,
              max: 24,
            },
            showCategoryFilter: {
              type: "radio",
              label: "Category filter",
              options: boolOptions,
            },
            showCategories: {
              type: "radio",
              label: "Category badges",
              options: boolOptions,
            },
            showLoadMore: {
              type: "radio",
              label: "Load more button",
              options: boolOptions,
            },
            showSearch: {
              type: "custom",
              label: "Enable search",
              render: ({ value, onChange }) => (
                <div className={styles.queryFields}>
                  <select
                    aria-label="Enable search"
                    value={
                      archiveSearchOptions({ showSearch: value }).enabled ? "enabled" : "disabled"
                    }
                    onChange={(event) => onChange(event.target.value === "enabled")}
                  >
                    <option value="enabled">Enabled</option>
                    <option value="disabled">Disabled</option>
                  </select>
                </div>
              ),
            },
            searchPlaceholder: {
              type: "custom",
              label: "Search placeholder",
              render: ({ value, onChange }) => (
                <div className={styles.queryFields}>
                  <input
                    aria-label="Search placeholder"
                    value={archiveSearchOptions({ searchPlaceholder: value }).placeholder}
                    maxLength={120}
                    onChange={(event) => onChange(event.target.value)}
                  />
                </div>
              ),
            },
            gap: { type: "number", label: "Card spacing", min: 0, max: 80 },
          },
        },
      },
      renderFields: renderExtra,
      resolveFields: ({ props }, { fields }) => {
        const result = Object.fromEntries(
          Object.entries(fields).filter(
            ([key]) =>
              (key !== "archive" || props.layout === "alternating") &&
              (key !== "cardAppearance" || ["lead-list", "grid", "alternating"].includes(props.layout)),
          ),
        ) as typeof fields;
        if (result.archive?.type === "object")
          result.archive = {
            ...result.archive,
            objectFields: Object.fromEntries(
              Object.entries(result.archive.objectFields ?? {}).filter(
                ([key]) =>
                  (key !== "batchSize" || props.archive?.showLoadMore !== false) &&
                  (key !== "searchPlaceholder" || props.archive?.showSearch !== false),
              ),
            ) as typeof result.archive.objectFields,
          };
        return result;
      },
      defaultProps: {
        name: "Posts",
        dataSource: "publication",
        archive: defaultArchive,
        query: defaultQuery,
        layout: "lead-list",
        showMeta: true,
        cardRadius: 12,
        style: websiteStyle("Posts"),
      },
      render: ({
        query,
        layout,
        showMeta,
        cardRadius,
        cardAppearance,
        dataSource = "publication",
        archive = defaultArchive,
        ...props
      }) => (
        <BlockFrame {...props}>
          <QueriedPosts
            query={query}
            layout={layout}
            showMeta={showMeta}
            cardRadius={cardRadius}
            cardAppearance={cardAppearance}
            dataSource={dataSource}
            archive={archive}
          />
        </BlockFrame>
      ),
    },
    Carousel: {
      label: "Carousel",
      inline: true,
      fields: {
        ...common,
        dataSource: articleDataSourceField,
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
            articleCard: {
              type: "select",
              label: "Article card layout",
              options: [
                { label: "Standard", value: "standard" },
                { label: "Editorial", value: "editorial" },
                { label: "Image reveal cards", value: "image-reveal" },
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
            infinite: { type: "radio", label: "Infinite", options: boolOptions },
            slidesToMove: {
              type: "number",
              label: "Slides to move",
              min: 1,
              step: 1,
              placeholder: "1",
            },
            visible: { type: "number", label: "Desktop cards", min: 1, max: 5 },
            mobileVisible: {
              type: "number",
              label: "Phone cards",
              min: 1,
              max: 2,
            },
            gap: { type: "number", min: 0, max: 80 },
            cardRadius: { type: "number", min: 0, max: 80 },
            startingSlide: { type: "number", label: "Starting slide", min: 1 },
            slideAlignment: {
              type: "select",
              label: "Slide alignment",
              options: [
                { label: "Top", value: "top" },
                { label: "Center", value: "center" },
                { label: "Bottom", value: "bottom" },
              ],
            },
            arrows: { type: "radio", options: boolOptions },
            arrowPlacement: {
              type: "select",
              label: "Arrow placement",
              options: [
                { label: "Split above slides", value: "split" },
                { label: "Top right", value: "top-right" },
              ],
            },
            dots: { type: "radio", options: boolOptions },
          },
        },
        content: { type: "slot", allow: ["Container", "Slide"] },
      },
      renderFields: renderExtra,
      resolveFields: ({ props }, { fields }) => {
        const result = Object.fromEntries(
          Object.entries(fields).filter(([key]) => carouselFieldVisible(key, props.source)),
        ) as typeof fields;
        if (result.settings?.type === "object")
          result.settings = {
            ...result.settings,
            objectFields: Object.fromEntries(
              Object.entries(result.settings.objectFields).filter(([key]) =>
                carouselSettingVisible(key, props.source, props.settings),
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
        settings: { ...defaultCarousel, startingSlide: 1, slideAlignment: "top", arrowPlacement: "split" },
        content: [],
        style: websiteStyle("Carousel"),
      },
      render: ({ source, dataSource, query, videos, settings, content: Content, ...props }) => (
        <BlockFrame {...props}>
          <QueriedCarousel
            source={source}
            dataSource={dataSource}
            query={query}
            videos={videos}
            settings={settings}
            name={props.name}
          >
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
            href: { type: "custom", label: "Link", render: ({ value, onChange, readOnly }) =>
              <LinkPicker value={{ href: value }} disabled={readOnly} onSave={({ href }) => onChange(href)} /> },
          },
          defaultItemProps: {
            label: "Social profile",
            icon: websiteAssets.instagram,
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
            icon: websiteAssets.instagram,
            href: "https://www.instagram.com/",
          },
          {
            label: "LinkedIn",
            icon: websiteAssets.linkedin,
            href: "https://www.linkedin.com/",
          },
          {
            label: "Facebook",
            icon: websiteAssets.facebook,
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

function WebsiteBlockAppearance({
  block,
  blockType,
  props,
}: {
  block: ComponentType<Record<string, unknown>>;
  blockType: string;
  props: Record<string, unknown>;
}) {
  const appearance = useSiteAppearance();
  const Block = block;
  if (!appearance) return <Block {...props} />;
  const paint = resolveSitePaint({
    hover: props.hover,
    iconStyle: props.iconStyle,
    accentColor: props.accentColor,
    settings: props.settings,
    chipStyle: props.chipStyle,
    stepButtonStyle: props.stepButtonStyle,
    stepHeading: props.stepHeading,
    stepProgress: props.stepProgress,
    ...(blockType === "ProcessSteps" ? { options: props.options } : {}),
    ...(blockType === "Testimonials" ? { theme: props.theme } : {}),

  }, appearance);
  return (
    <Block {...props} {...paint}
      style={props.style ? resolveSiteBlockStyle(props.style as BlockStyle, appearance, blockType) : props.style}
    />
  );
}

// The same component adapters run in the editor, draft preview and published site.
export const websiteConfig: typeof baseWebsiteConfig = {
  ...baseWebsiteConfig,
  components: Object.fromEntries(Object.entries(baseWebsiteConfig.components).map(([blockType, component]) => {
    const block = component.render as ComponentType<Record<string, unknown>>;
    return [blockType, {
      ...component,
      render: (props: Record<string, unknown>) => <WebsiteBlockAppearance block={block} blockType={blockType} props={props} />,
    }];
  })) as unknown as typeof baseWebsiteConfig.components,
};

function LinkButton({ icon, iconStyle, hover, ...props }: Parameters<Config<WebsiteProps>["components"]["Button"]["render"]>[0]) {
  const hidden = useHiddenLink();
  if (hidden({ label: props.style.label, href: props.style.url })) return <></>;
  return (
    <BlockFrame {...props} buttonHover={hover} className={styles.buttonFrame}>
      <WebsiteLink
        className={styles.button}
        href={props.style.url}
        pageId={props.pageId}
        newTab={props.newTab}
        editing={props.puck.isEditing}
        ariaLabel={
          props.style.label === "↗" || !props.style.label?.trim()
            ? `${props.name}${props.newTab ? " (opens in a new tab)" : ""}`
            : undefined
        }
      >
        <ButtonContent label={props.style.label} icon={icon} iconStyle={iconStyle} />
      </WebsiteLink>
    </BlockFrame>
  );
}

function AccountButton({
  signInLabel, accountLabel, iconOnly, icon, iconStyle, hover, ...props
}: Parameters<Config<WebsiteProps>["components"]["Account"]["render"]>[0]) {
  const { accountTier } = useWebsiteEnvironment();
  const label = accountTier ? accountLabel?.trim() || "My account" : signInLabel?.trim() || "Sign in";
  const glyph = iconOnly && normalizeButtonIcon(icon) === "none" ? "person" : icon;
  return (
    <BlockFrame {...props} buttonHover={hover} className={styles.buttonFrame}>
      <WebsiteLink className={styles.button} editing={props.puck.isEditing}
        href={accountTier ? MY_ACCOUNT_PATH : SIGN_IN_MODAL_HREF} ariaLabel={iconOnly ? label : undefined}>
        <ButtonContent label={iconOnly ? "" : label} icon={glyph} iconStyle={iconStyle} />
      </WebsiteLink>
    </BlockFrame>
  );
}

function QueriedPosts({
  query,
  layout,
  showMeta,
  cardRadius,
  cardAppearance,
  dataSource,
  archive,
}: Pick<
  WebsiteProps["Posts"],
  "query" | "layout" | "showMeta" | "cardRadius" | "cardAppearance" | "dataSource" | "archive"
>) {
  const env = useWebsiteEnvironment();
  const settings = { ...defaultArchive, ...archive };
  const { posts, sample } = sectionArticles(dataSource, query, env);
  return (
    <PostsWidget
      key={JSON.stringify([query, layout, dataSource, settings])}
      posts={posts}
      layout={layout}
      showMeta={showMeta}
      radius={cardRadius}
      cardAppearance={cardAppearance}
      archive={settings}
      placeholder={sample}
    />
  );
}
function QueriedCarousel({
  query,
  source,
  dataSource,
  videos,
  settings,
  name,
  children,
}: Pick<WebsiteProps["Carousel"], "query" | "source" | "dataSource" | "videos" | "settings" | "name"> & {
  children: ReactNode;
}) {
  const env = useWebsiteEnvironment();
  return (
    <CarouselWidget
      source={source}
      posts={sectionArticles(dataSource, query, env).posts}
      videos={videos}
      settings={settings}
      name={name}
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
  // Old page references can contain only placement overrides, rather than a full style object.
  const placement = {
    ...websiteStyle("SitePart"),
    styleVersion: props.style.styleVersion,
    ...props.style,
  };
  return (
    <BlockFrame
      {...props}
      style={{
        ...placement,
        ...(headerStyle?.position === "sticky"
          ? {
              position: "sticky",
              top: headerStyle.top || "16px",
              zIndex: headerStyle.zIndex || 40,
            }
          : {}),
      }}
      className={styles.sitePart}
      sitePart={part}
    >
      <SharedPart part={part} placement={placement} />
    </BlockFrame>
  );
}

/** Build insertion defaults for the active design without mutating the shared
 * component registry or another website's defaults. */
export function websiteConfigWithDefaults(
  defaults: Record<string, Record<string, unknown>> = {},
): Config {
  return {
    ...websiteConfig,
    components: Object.fromEntries(
      Object.entries(websiteConfig.components).map(([type, component]) => {
        const override = defaults[type];
        if (!override) return [type, component];
        const base = structuredClone(component.defaultProps ?? {}) as Record<string, unknown>;
        const props = structuredClone(override);
        return [
          type,
          {
            ...component,
            defaultProps: {
              ...base,
              ...props,
              ...(props.style
                ? {
                    style: {
                      ...(base.style as object),
                      ...(props.style as object),
                    },
                  }
                : {}),
            },
          },
        ];
      }),
    ),
  };
}
