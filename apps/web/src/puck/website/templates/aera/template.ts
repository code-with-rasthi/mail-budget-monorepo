import type { ComponentData, Data } from "@puckeditor/core";
import type { BlockStyle } from "../../../../components/editor/mock-data";
import { defaultArchive } from "../../archive.ts";
import {
  accountWidgetProps,
  defaultCarousel,
  defaultQuery,
  websiteStyle,
  type WebsiteBlockType,
  type WebsiteRoot,
} from "../../model.ts";
import type { FormField } from "../../builder-model";
import type { WebsiteTemplate } from "../template-model";
import { aeraAssets as assets } from "./assets.ts";

const ink = "#171717";
const muted = "#515151";
const surface = "#F5F5F5";

function block(
  type: WebsiteBlockType,
  id: string,
  name: string,
  style: Partial<BlockStyle> = {},
  props: Record<string, unknown> = {},
): ComponentData {
  return {
    type,
    props: {
      id: `aera-${id}`,
      name,
      style: websiteStyle(type, { color: ink, ...style }),
      ...props,
    },
  };
}

const column = (
  id: string,
  name: string,
  content: ComponentData[],
  style: Partial<BlockStyle> = {},
) => block("Container", id, name, { gap: 20, ...style }, { content });
const sectionOnPhone = { paddingLeft: 20, paddingRight: 20, paddingTop: 38, paddingBottom: 38, gap: 28 };
const section = (
  id: string,
  name: string,
  content: ComponentData[],
  style: Partial<BlockStyle> = {},
) =>
  block(
    "Section",
    id,
    name,
    {
      maxWidth: 1440,
      align: "center",
      gap: 44,
      paddingTop: 64,
      paddingBottom: 64,
      paddingLeft: 40,
      paddingRight: 40,
      responsive: { mobile: sectionOnPhone },
      ...style,
    },
    { content, anchor: id },
  );
const heading = (id: string, value: string, style: Partial<BlockStyle> = {}, level = "h2") =>
  block(
    "Heading",
    id,
    value.replaceAll("\n", " "),
    {
      fontSize: 48,
      minFontSize: 28,
      fluidText: true,
      weight: "Medium",
      lineHeight: 1.07,
      letterSpacing: -2.5,
      ...style,
    },
    { text: value, level },
  );
const text = (id: string, value: string, style: Partial<BlockStyle> = {}) =>
  block(
    "Text",
    id,
    id.replaceAll("-", " "),
    { fontSize: 16, lineHeight: 1.45, color: muted, ...style },
    { text: value },
  );
const image = (
  id: string,
  src: string,
  alt: string,
  height: number,
  style: Partial<BlockStyle> = {},
) =>
  block(
    "Image",
    id,
    alt || "Decorative photograph",
    {
      heightMode: "Fixed",
      height,
      fit: "Cover",
      radius: 10,
      responsive: { mobile: { height: Math.min(260, height) } },
      ...style,
      alt,
    },
    { src },
  );
const sitePart = (part: "header" | "footer", id: string) =>
  block("SitePart", `${id}-${part}`, `Global ${part}`, {}, { part });
const button = (
  id: string,
  label: string,
  url: string,
  style: Partial<BlockStyle> = {},
  pageId?: string,
) =>
  block(
    "Button",
    id,
    label,
    {
      widthMode: "Hug",
      fontSize: 13,
      label,
      url,
      paddingTop: 10,
      paddingBottom: 10,
      paddingLeft: 22,
      paddingRight: 22,
      radius: 3,
      ...style,
    },
    { icon: "none", ...(pageId ? { pageId } : {}) },
  );

const navigation = [
  { label: "Advertise", href: "/advertise", pageId: "advertise" },
  { label: "Newsletter", href: "/newsletter", pageId: "newsletter" },
  { label: "About", href: "/about", pageId: "about" },
  { label: "Contact", href: "/contact", pageId: "contact" },
];
const menu = (
  id: string,
  items: typeof navigation,
  color = ink,
  layout: "horizontal" | "vertical" = "horizontal",
) =>
  block(
    "Menu",
    id,
    layout === "horizontal" ? "Main navigation" : "Footer links",
    {
      color,
      fontSize: 13,
      widthMode: "Hug",
    },
    {
      items,
      layout,
      theme: {
        activeColor: color,
        hoverColor: color,
        gap: layout === "horizontal" ? 34 : 12,
        popupColor: ink,
        popupBackground: "#FFFFFF",
        popupRadius: 4,
      },
    },
  );
const wordmark = (id: string, color = ink) =>
  button(
    id,
    "AERA",
    "/",
    {
      color,
      fontSize: 17,
      weight: "Bold",
      letterSpacing: 4,
      padding: 0,
      paddingTop: 0,
      paddingRight: 0,
      paddingBottom: 0,
      paddingLeft: 0,
    },
    "home",
  );
const signup = (id: string) =>
  block(
    "SubscribeForm",
    id,
    "Newsletter signup",
    { maxWidth: 540 },
    {
      placeholder: "Email address",
      label: "Subscribe",
      showIcon: false,
      compact: false,
      theme: {
        background: surface,
        inputColor: ink,
        placeholderColor: "#606060",
        buttonBackground: ink,
        buttonColor: "#FFFFFF",
        radius: 5,
        buttonRadius: 3,
        inputSize: 14,
        buttonSize: 14,
      },
    },
  );

type AeraDocument = Data<Record<string, Record<string, unknown>>, Partial<WebsiteRoot>>;

const header: AeraDocument = {
  root: { props: { title: "Global header", partOnly: true } },
  content: [
    column(
      "header",
      "Aera header",
      [
        column("brand", "Publication brand", [wordmark("brand-link")]),
        menu("navigation", navigation),
        {
          type: "Account",
          props: {
            ...accountWidgetProps({ color: ink, fontSize: 13, borderWidth: 1, borderColor: "#D4D4D4", radius: 3 }),
            id: "aera-login",
          },
        },
      ],
      {
        direction: "Horizontal",
        alignItems: "center",
        verticalAlign: "middle",
        align: "center",
        maxWidth: 1440,
        paddingTop: 12,
        paddingBottom: 12,
        paddingLeft: 40,
        paddingRight: 40,
        gap: 28,
        background: "#FFFFFF",
        borderBottomWidth: 1,
        borderColor: "#E5E5E5",
        responsive: {
          mobile: { direction: "Horizontal", paddingLeft: 20, paddingRight: 20, gap: 10 },
        },
      },
    ),
  ],
};

const introduction =
  "Aera is an independent publication exploring culture, creativity, innovation, and modern living through original stories and thoughtful perspectives that inspire curiosity and new ways of thinking.";
const footer: AeraDocument = {
  root: { props: { title: "Global footer", partOnly: true } },
  content: [
    block(
      "Section",
      "footer",
      "Aera footer",
      { background: "#0C0C0C" },
      {
        anchor: "footer",
        content: [
          section(
            "footer-inner",
            "Footer content",
            [
              wordmark("footer-brand", "#FFFFFF"),
              column(
                "footer-signup-row",
                "Footer newsletter signup",
                [
                  heading(
                    "footer-signup-heading",
                    "Sign up for our newsletter to receive updates & content.",
                    {
                      fontSize: 37,
                      minFontSize: 26,
                      color: "#FFFFFF",
                      maxWidth: 560,
                    },
                  ),
                  signup("footer-signup"),
                ],
                { direction: "Horizontal", gap: 40, alignItems: "center" },
              ),
              column(
                "footer-links-row",
                "Publication information and links",
                [
                  text("footer-description", introduction, {
                    color: "#BFBFBF",
                    fontSize: 14,
                    maxWidth: 520,
                  }),
                  menu("footer-navigation", navigation, "#FFFFFF", "vertical"),
                  menu(
                    "footer-policies",
                    [{ label: "Privacy Policy", href: "/privacy", pageId: "privacy" }],
                    "#FFFFFF",
                    "vertical",
                  ),
                ],
                { direction: "Horizontal", gap: 48, paddingTop: 30 },
              ),
              text("footer-copyright", "© Aera. All rights reserved.", {
                color: "#A3A3A3",
                fontSize: 12,
                align: "center",
              }),
            ],
            { gap: 34, paddingTop: 38, paddingBottom: 24 },
          ),
        ],
      },
    ),
  ],
};

const layoutCss = `
:scope { padding-top: 0; }
.aera-split > h1, .aera-split > h2 {
  margin-inline-start: min(29cqw, 430px);
  text-indent: max(-29cqw, -430px);
}
.aera-intro-copy { margin-inline-start: min(38cqw, 560px) !important; }
.aera-number { margin-block-end: -0.22em; }
.aera-note-photo:nth-of-type(2n) { transform: rotate(-12deg); }
.aera-note-photo:nth-of-type(2n + 1) { transform: rotate(10deg); }
@container (max-width: 850px) {
  .aera-split > h1, .aera-split > h2 { margin-inline-start: 15cqw; text-indent: -15cqw; }
  .aera-intro-copy { margin-inline-start: 15cqw !important; }
}
@container (max-width: 620px) {
  .aera-split > h1, .aera-split > h2 { margin-inline-start: 0; text-indent: 0; }
  .aera-intro-copy { margin-inline-start: 0 !important; }
}
`;

const aboutLayoutCss = `
.aera-about-story-grid, .aera-team-heading { --fluid-text-reference-width: 1440; }
.aera-team-heading > h2 {
  margin-inline-start: min(9cqw, 130px);
  text-indent: max(-9cqw, -130px);
}
@container (min-width: 850.01px) {
  .aera-about-intro .aera-intro-copy {
    margin-inline-start: min(46.5cqw, 670px) !important;
    max-inline-size: min(490px, calc(100% - min(46.5cqw, 670px))) !important;
  }
  .aera-about-story-grid > [data-direction="Grid"] {
    grid-template-columns: minmax(0, 719fr) minmax(0, 75fr) minmax(0, 143fr) minmax(0, 423fr);
    column-gap: 0 !important;
  }
  .aera-about-story-heading { grid-area: 1 / 1 / 2 / 4; }
  .aera-about-city { grid-area: 2 / 1 / 3 / 2; }
  .aera-about-opening {
    grid-area: 1 / 4 / 3 / 5;
    align-self: start;
  }
  .aera-about-story-caption {
    grid-area: 2 / 3 / 3 / 5;
    align-self: end;
  }
}
`;

const pageRoot = (title: string, customCss = layoutCss) => ({
  props: {
    title,
    background: "#FFFFFF",
    contentWidth: 1360,
    gutter: 40,
    customCss,
  },
});
const page = (
  id: string,
  name: string,
  path: string,
  content: ComponentData[],
  customCss = layoutCss,
) => ({
  id,
  name,
  path,
  data: {
    root: pageRoot(name, customCss),
    content: [sitePart("header", id), ...content, sitePart("footer", id)],
  },
});

function intro(
  id: string,
  title: string,
  copy: string,
  extra?: ComponentData,
  options?: { style?: Partial<BlockStyle>; copyStyle?: Partial<BlockStyle> },
) {
  return section(
    `${id}-intro`,
    "Page introduction",
    [
      heading(
        `${id}-title`,
        title,
        {
          cssClass: "aera-split",
          fontSize: 86,
          minFontSize: 40,
          letterSpacing: -5,
          responsive: { mobile: { letterSpacing: -2.2 } },
        },
        "h1",
      ),
      column(
        `${id}-intro-copy`,
        "Introduction copy",
        [
          text(`${id}-description`, copy, { maxWidth: 540, fontSize: 16, ...options?.copyStyle }),
          ...(extra ? [extra] : []),
        ],
        { cssClass: "aera-intro-copy", widthMode: "Hug", maxWidth: 540 },
      ),
    ],
    { gap: 28, paddingTop: 64, paddingBottom: 28, ...options?.style },
  );
}

const posts = (
  id: string,
  name: string,
  layout: "image-reveal" | "alternating" | "list",
  query: Partial<typeof defaultQuery>,
) =>
  block(
    "Posts",
    id,
    name,
    {},
    {
      layout,
      dataSource: "shared-demo",
      query: { ...defaultQuery, ...query },
      cardRadius: 10,
      showMeta: true,
      ...(layout === "alternating"
        ? { archive: { ...defaultArchive, initialCount: 6, batchSize: 4 } }
        : {}),
    },
  );
const carousel = block(
  "Carousel",
  "latest-carousel",
  "Latest stories carousel",
  {},
  {
    source: "posts",
    dataSource: "shared-demo",
    query: {
      ...defaultQuery,
      source: "manual",
      count: 8,
      ids: [
        "shared-demo-04",
        "shared-demo-05",
        "shared-demo-06",
        "shared-demo-07",
        "shared-demo-08",
        "shared-demo-09",
        "shared-demo-10",
        "shared-demo-11",
      ],
    },
    videos: [],
    content: [],
    settings: {
      ...defaultCarousel,
      articleCard: "image-reveal",
      arrowPlacement: "top-right",
      gap: 24,
    },
  },
);

const categories = [
  ["Art & Design", assets.sculpture, "Exploring form, function, and creative expression."],
  ["Culture", assets.portrait, "Understanding the ideas shaping modern society."],
  ["Lifestyle", assets.oceanRoom, "A considered approach to contemporary living."],
  ["Business", assets.cityTowers, "Fresh perspectives on ambition and progress."],
] as const;
const categoryRows = categories.map(([name, src, copy], index) =>
  column(
    `category-${index}`,
    name,
    [
      heading(`category-${index}-title`, name, {
        fontSize: 30,
        minFontSize: 23,
        letterSpacing: -1,
      }),
      image(`category-${index}-image`, src, `${name} editorial photograph`, 330),
      text(`category-${index}-copy`, copy, { fontSize: 13, maxWidth: 180 }),
    ],
    {
      direction: "Grid",
      columns: 3,
      columnsTablet: 3,
      columnsMobile: 1,
      gap: 30,
      paddingTop: 22,
      paddingBottom: 22,
      borderBottomWidth: 1,
      borderColor: "#E9E9E9",
      responsive: { mobile: { gap: 14 } },
    },
  ),
);

function numberedFeature(
  id: string,
  index: number,
  title: string,
  description: string,
  src?: string,
) {
  const right = index % 2 === 0;
  const number = heading(`${id}-number`, src ? String(index) : String(index).padStart(2, "0"), {
    cssClass: "aera-number",
    fontSize: 160,
    minFontSize: 96,
    weight: "Bold",
    letterSpacing: -7,
    lineHeight: 0.92,
    color: "#D5D5D5",
    textGradient: true,
    textGradientStart: "#D5D5D5",
    textGradientEnd: "#FFFFFF",
    align: right ? "right" : "left",
  });
  const copy = column(
    `${id}-copy`,
    title,
    [
      ...(src ? [number] : []),
      heading(
        `${id}-heading`,
        title,
        { fontSize: 45, minFontSize: 27, align: right ? "right" : "left" },
        "h3",
      ),
      text(`${id}-description`, description, { maxWidth: 520, align: right ? "right" : "left" }),
    ],
    { gap: 14, verticalAlign: "middle" },
  );
  const visual = src ? image(`${id}-image`, src, `${title} editorial photograph`, 425) : number;
  return column(id, title, right ? [visual, copy] : [copy, visual], {
    direction: "Grid",
    columns: 2,
    columnsTablet: 2,
    columnsMobile: 1,
    gap: 48,
    alignItems: "center",
    responsive: { mobile: { gap: 24 } },
  });
}

const openingStories = section(
  "opening-stories",
  "Opening stories",
  [posts("hero-articles", "Featured article cards", "image-reveal", { count: 3 })],
  { paddingTop: 12, paddingBottom: 70 },
);

const home = page("home", "Aera Home", "/", [
  intro(
    "home",
    "Explore new ideas &\nfresh perspectives.",
    "Exploring culture, creativity, and the ideas shaping our world through original stories and thoughtful perspectives.",
    signup("home-signup"),
  ),
  openingStories,
  section("categories", "Categories", [
    heading("categories-title", "Categories", { align: "center" }),
    column("category-rows", "Editorial categories", categoryRows, { gap: 0 }),
  ]),
  section(
    "edition",
    "What you’ll get",
    [
      heading("edition-title", "What you’ll get is more than\njust stories with every edition.", {
        cssClass: "aera-split",
        fontSize: 60,
      }),
      numberedFeature(
        "original-perspectives",
        1,
        "Original Perspectives",
        "Discover independent viewpoints that offer fresh ways of understanding the world around us.",
        assets.bridge,
      ),
      numberedFeature(
        "curated-discoveries",
        2,
        "Curated Discoveries",
        "Explore carefully selected stories, emerging ideas, and meaningful developments across different disciplines.",
        assets.quarry,
      ),
      numberedFeature(
        "meaningful-insights",
        3,
        "Meaningful Insights",
        "Find thoughtful context and useful ideas to take with you long after you finish reading.",
        assets.glasses,
      ),
    ],
    { gap: 70 },
  ),
  section("latest", "Latest developments", [
    heading("latest-title", "Stay informed about the\nlatest developments & ideas.", {
      cssClass: "aera-split",
      fontSize: 60,
    }),
    carousel,
  ]),
  section(
    "about-aera",
    "About Aera",
    [
      text("about-aera-statement", introduction, {
        maxWidth: 860,
        align: "center",
        color: ink,
        fontSize: 37,
        minFontSize: 24,
        fluidText: true,
        weight: "Medium",
        lineHeight: 1.2,
        letterSpacing: -1,
      }),
      // The photos sit in the space above and below the statement, clear of its words.
      ...[
        { src: assets.magazine, top: "32px", left: "17%" },
        { src: assets.sculpture, top: "22px", left: "77%" },
        { src: assets.glassTower, bottom: "34px", left: "7%" },
        { src: assets.portrait, bottom: "22px", left: "82%" },
      ].map(({ src, ...place }, index) =>
        image(`note-image-${index}`, src, "", 84, {
          cssClass: "aera-note-photo",
          position: "absolute",
          ...place,
          widthMode: "Fixed",
          width: 82,
          radius: 4,
          hideTablet: true,
          hideMobile: true,
        }),
      ),
    ],
    {
      paddingTop: 148,
      paddingBottom: 148,
      responsive: { tablet: { paddingTop: 96, paddingBottom: 96 }, mobile: sectionOnPhone },
    },
  ),
]);

const newsletter = page("newsletter", "Newsletter", "/newsletter", [
  intro(
    "newsletter",
    "Discover stories\nbeyond the everyday.",
    "Original perspectives and carefully selected stories about culture, design, and life today.",
  ),
  section("archive", "Article listing", [
    posts("all-stories", "Search and explore articles", "alternating", { count: 18 }),
  ]),
]);

const about = page(
  "about",
  "About",
  "/about",
  [
    intro(
      "about",
      "It began with a different\nway of seeing things.",
      "Aera was created with a simple purpose: to bring meaningful stories and fresh perspectives to curious minds.",
      undefined,
      {
        style: { cssClass: "aera-about-intro", paddingTop: 60, paddingBottom: 60, gap: 40 },
        copyStyle: { fontSize: 18, lineHeight: 1.33, letterSpacing: -0.36, color: "#424242" },
      },
    ),
    section(
      "about-story",
      "Our story",
      [
        column(
          "about-story-grid",
          "Our perspective",
          [
            heading(
              "about-story-heading",
              "In a world filled with constant information, we believe there is value in looking closer, asking better questions, and exploring ideas beyond the familiar.",
              {
                cssClass: "aera-about-story-heading",
                fontSize: 48,
                minFontSize: 25,
                maxWidth: 859,
                letterSpacing: -1.9,
                lineHeight: 1.2,
              },
            ),
            image("about-city", assets.aboutCity, "Curved glass tower against a blue sky", 491, {
              cssClass: "aera-about-city",
              heightMode: "Hug",
              maxWidth: 719,
              responsive: {},
            }),
            image(
              "about-opening",
              assets.aboutOpening,
              "An opening framed by curved architecture",
              529,
              {
                cssClass: "aera-about-opening",
                heightMode: "Hug",
                maxWidth: 423,
                responsive: {},
              },
            ),
            text(
              "about-story-caption",
              "Through thoughtful storytelling and careful curation, we explore the intersection of culture, creativity, innovation, and modern living, bringing together content that informs, inspires, and encourages reflection.",
              {
                cssClass: "aera-about-story-caption",
                maxWidth: 526,
                fontSize: 18,
                lineHeight: 1.33,
                letterSpacing: -0.36,
                color: "#424242",
              },
            ),
          ],
          { cssClass: "aera-about-story-grid", direction: "Grid", columns: 1, gap: 44 },
        ),
      ],
      { paddingTop: 100, paddingBottom: 100 },
    ),
    section(
      "team",
      "Meet our team",
      [
        heading("team-heading", "Meet\nOur Team", {
          cssClass: "aera-team-heading",
          fontSize: 88,
          minFontSize: 38,
          letterSpacing: -5,
          responsive: { mobile: { letterSpacing: -2 } },
        }),
        column(
          "team-grid",
          "Team portraits",
          [
            [
              "Editorial",
              "portrait-cheerful-handsome-man-plaid-shirt-looking-camera-smiling-grey-wall 1.png",
            ],
            ["Art direction", "image 44.png"],
            ["Culture", "image 43.png"],
            ["Design", "attractive-girl-portrait-white-shirt 1.png"],
            ["Features", "beautifull-caucasian-woman-with-curly-hair-smiles-isolated 1.png"],
            ["Contributors", ""],
          ].map(([name, file], index) =>
            column(
              `team-${index}`,
              name,
              [
                image(
                  `team-${index}-image`,
                  file
                    ? `/templates/logoipsum/about/team/${encodeURIComponent(file)}`
                    : "/templates/logoipsum/about/creative-professional.webp",
                  name,
                  330,
                ),
                text(`team-${index}-name`, name, { color: ink, fontSize: 14 }),
              ],
              { gap: 8 },
            ),
          ),
          { direction: "Grid", columns: 3, columnsTablet: 3, columnsMobile: 2, gap: 18 },
        ),
      ],
      { paddingTop: 100, paddingBottom: 100, gap: 89 },
    ),
  ],
  layoutCss + aboutLayoutCss,
);

const fields: FormField[] = [
  {
    id: "first-name",
    type: "text",
    label: "First name",
    placeholder: "First name",
    required: true,
    width: "half",
    options: [],
  },
  {
    id: "last-name",
    type: "text",
    label: "Last name",
    placeholder: "Last name",
    required: true,
    width: "half",
    options: [],
  },
  {
    id: "email",
    type: "email",
    label: "Email address",
    placeholder: "you@example.com",
    required: true,
    width: "half",
    options: [],
  },
  {
    id: "company",
    type: "text",
    label: "Company",
    placeholder: "Company or publication",
    required: false,
    width: "half",
    options: [],
  },
  {
    id: "message",
    type: "textarea",
    label: "Message",
    placeholder: "How can we help?",
    required: true,
    width: "full",
    options: [],
  },
];
const inquiry = (id: string) =>
  block(
    "Form",
    id,
    "Inquiry form",
    {},
    {
      fields,
      layout: "two-column",
      submitLabel: "Send message",
      theme: {
        fieldBackground: surface,
        fieldColor: ink,
        placeholderColor: "#666666",
        borderColor: "#E6E6E6",
        labelColor: ink,
        focusColor: ink,
        buttonBackground: ink,
        buttonColor: "#FFFFFF",
        buttonHover: "#424242",
        radius: 4,
        buttonRadius: 3,
      },
    },
  );

const contact = page("contact", "Contact", "/contact", [
  intro(
    "contact",
    "We’d love to hear your\nideas and perspectives.",
    "Get in touch with Aera to share your story, ask a question, or start a conversation.",
  ),
  section("contact-details", "Contact details", [
    image("contact-image", assets.contactLounge, "A lounge overlooking the water", 535),
    column(
      "contact-grid",
      "Contact form and information",
      [
        inquiry("contact-inquiry"),
        column(
          "contact-address",
          "Contact information",
          [
            heading("contact-address-heading", "Get in touch", {
              fontSize: 27,
              minFontSize: 21,
              letterSpacing: -1,
            }),
            block(
              "RichText",
              "contact-email",
              "Email address",
              { fontSize: 15 },
              {
                html: '<p><a href="mailto:hello@example.com">hello@example.com</a></p>',
                accentColor: ink,
              },
            ),
            text("contact-note", "For editorial questions, feedback, or general inquiries."),
          ],
          { widthMode: "Hug", maxWidth: 290 },
        ),
      ],
      { direction: "Horizontal", gap: 62 },
    ),
  ]),
]);

const privacyTopics = [
  [
    "Information We Collect",
    "Use this section to explain the information readers provide, such as a name or email address when signing up for your newsletter.",
  ],
  [
    "Newsletter Subscriptions",
    "Describe how subscriptions work, what subscribers receive, and how readers can unsubscribe.",
  ],
  [
    "Cookies & Tracking Technologies",
    "List the cookies and analytics services your publication uses and the choices readers have.",
  ],
  [
    "Sharing Your Information",
    "Explain the services you use to operate your publication and how they handle reader information.",
  ],
  ["Data Security", "Describe the practices you use to handle and protect reader information."],
  [
    "Third-Party Links",
    "Explain how readers can learn about the privacy practices of other websites linked from your publication.",
  ],
  [
    "Your Privacy Rights",
    "Describe the privacy choices and requests available to readers and how they can contact you.",
  ],
  ["Data Retention", "Explain how long your publication keeps information and why."],
  ["Updates to This Policy", "Describe how readers will find out when this policy changes."],
  [
    "Contact Us",
    "Add the email address readers can use to contact your publication about privacy.",
  ],
] as const;
const privacy = page("privacy", "Privacy Policy", "/privacy", [
  intro(
    "privacy",
    "Your privacy matters, &\nyour trust is a priority.",
    "Learn how this publication handles information and the choices available to its readers.",
  ),
  section("privacy-content", "Privacy policy", [
    column(
      "privacy-document",
      "Policy sections",
      privacyTopics.map(([title, copy], index) =>
        column(
          `privacy-topic-${index}`,
          title,
          [
            heading(`privacy-topic-${index}-heading`, title, {
              fontSize: 28,
              minFontSize: 22,
              letterSpacing: -0.6,
            }),
            text(`privacy-topic-${index}-body`, copy),
          ],
          { gap: 12 },
        ),
      ),
      { align: "center", maxWidth: 750, gap: 42 },
    ),
  ]),
]);

const advertise = page("advertise", "Advertise", "/advertise", [
  intro(
    "advertise",
    "Connect your brand\nwith the right audience.",
    "Reach curious, creative readers who value thoughtful content and original ideas.",
    button("advertise-cta", "Get in touch", "#partnerships", { background: ink, color: "#FFFFFF" }),
  ),
  section("advertise-hero", "Audience and reach", [
    image(
      "advertise-image",
      assets.advertiseAtrium,
      "Light through a modern architectural atrium",
      575,
    ),
    heading(
      "advertise-audience",
      "Connect your brand with curious, creative readers who value quality content and original ideas.",
      { fontSize: 46 },
    ),
    column(
      "audience-metrics",
      "Sample audience metrics",
      [
        ["150K+", "Monthly readership"],
        ["286K+", "Monthly impressions"],
        ["54%", "Average open rate"],
        ["90+", "Countries reached"],
      ].map(([value, label], index) =>
        column(
          `metric-${index}`,
          label,
          [
            text(`metric-${index}-value`, value, { color: ink, fontSize: 33, weight: "Medium" }),
            text(`metric-${index}-label`, `${label} · sample`, { fontSize: 13 }),
          ],
          { gap: 6, borderTopWidth: 1, borderColor: "#E4E4E4", paddingTop: 16 },
        ),
      ),
      {
        direction: "Grid",
        columns: 2,
        columnsTablet: 2,
        columnsMobile: 2,
        gap: 24,
      },
    ),
  ]),
  section("why-advertise", "Why Advertise With Us", [
    heading("why-advertise-title", "Why Advertise\nWith Us", {
      cssClass: "aera-split",
      fontSize: 60,
    }),
    image("why-advertise-image", assets.magazine, "An open editorial publication", 420),
    text("why-advertise-copy", "Reach an engaged readership in a thoughtful editorial setting."),
  ]),
  section("opportunities", "Advertising opportunities", [
    heading("opportunities-title", "Advertising Opportunities", { align: "center", fontSize: 60 }),
    image("partnership-image", assets.cityTowers, "City buildings in daylight", 400),
    heading("creative-partnerships", "Creative Partnerships", { align: "center", fontSize: 36 }),
    text(
      "opportunities-copy",
      "Work with us on a placement or a creative collaboration that makes sense for your brand and our readers.",
      { align: "center" },
    ),
  ]),
  section("advertise-process", "How we work together", [
    heading("process-title", "From the first\nconversation to lasting impact.", {
      cssClass: "aera-split",
      fontSize: 60,
    }),
    numberedFeature(
      "connect",
      1,
      "Connect",
      "Tell us about your brand and what you want to achieve.",
    ),
    numberedFeature(
      "collaborate",
      2,
      "Collaborate",
      "Plan the right format, story, and timing together.",
    ),
    numberedFeature(
      "launch",
      3,
      "Launch",
      "Share the work with readers and review what we learned.",
    ),
  ]),
  section("partnerships", "Start a partnership", [
    heading("partnerships-title", "Let’s create\nsomething meaningful.", {
      cssClass: "aera-split",
      fontSize: 60,
    }),
    column(
      "partnerships-grid",
      "Partnership form and image",
      [
        image("partnerships-image", assets.gallery, "A contemporary gallery", 480),
        inquiry("advertise-inquiry"),
      ],
      { direction: "Grid", columns: 2, columnsTablet: 2, columnsMobile: 1, gap: 42 },
    ),
  ]),
]);

const articleRoot = pageRoot("Article");
const article = {
  root: {
    props: {
      ...articleRoot.props,
      customCss: `${articleRoot.props.customCss}
.aera-article-cover > img { aspect-ratio: 10 / 7; }
`,
    },
  },
  content: [
    sitePart("header", "article"),
    section(
      "article-heading",
      "Article heading",
      [
        block("ArticleTitle", "article-title", "Article title", {
          fontSize: 65,
          minFontSize: 36,
          fluidText: true,
          letterSpacing: -3,
          align: "center",
          lineHeight: 1.07,
        }),
        block("ArticleExcerpt", "article-excerpt", "Article excerpt", {
          maxWidth: 720,
          align: "center",
          color: muted,
          fontSize: 17,
        }),
      ],
      { paddingBottom: 26, gap: 18 },
    ),
    section(
      "article-content",
      "Article content",
      [
        column(
          "article-reading",
          "Reading column",
          [
            block(
              "ArticleBreadcrumbs",
              "article-breadcrumbs",
              "Article breadcrumbs",
              { color: muted, fontSize: 12 },
              { showCategory: true, showTitle: false },
            ),
            block("ArticleCover", "article-cover", "Article cover", {
              cssClass: "aera-article-cover",
              radius: 8,
              fit: "Cover",
            }),
            block(
              "ArticleAuthors",
              "article-authors",
              "Author and reading time",
              { fontSize: 14 },
              { showImages: true, showDate: true, showReadingTime: true, avatarSize: 32 },
            ),
            block("ArticleBody", "article-copy", "Article body"),
          ],
          { maxWidth: 656, align: "center", gap: 26 },
        ),
      ],
      { paddingTop: 18 },
    ),
    section("related", "Related articles", [
      heading("related-title", "Related Articles"),
      posts("related-posts", "Related article cards", "image-reveal", {
        source: "related",
        count: 3,
      }),
    ]),
    sitePart("footer", "article"),
  ],
};

export const aeraTemplate: WebsiteTemplate = {
  id: "aera",
  version: 2,
  name: "Aera",
  tone: "sand",
  description:
    "A minimalist editorial design with image-led stories and an adaptable newsletter archive.",
  previewHref: "/templates/aera",
  pages: [home, newsletter, about, contact, privacy, advertise],
  layouts: [
    { id: "blank", name: "Blank page", data: page("blank", "Blank page", "/", []).data },
    { id: "home", name: "Aera Home", data: home.data },
    { id: "newsletter", name: "Aera Newsletter", data: newsletter.data },
  ],
  parts: { header, footer },
  articleTemplate: article,
  presets: [],
  sections: [
    {
      id: "image-reveal-stories",
      name: "Image reveal stories",
      category: "Articles",
      description: "A responsive row of image-led article cards.",
      preview: assets.gallery,
      blocks: [openingStories],
    },
  ],
  assets: Object.entries(assets).map(([id, src]) => ({
    id,
    src,
    name: id.replace(/([A-Z])/g, " $1"),
  })),
  blockDefaults: {
    Posts: { layout: "image-reveal", dataSource: "shared-demo" },
    Carousel: {
      dataSource: "shared-demo",
      settings: { ...defaultCarousel, articleCard: "image-reveal" },
    },
  },
};
