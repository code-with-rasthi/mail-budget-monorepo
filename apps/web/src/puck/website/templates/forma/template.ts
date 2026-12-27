import type { ComponentData } from "@puckeditor/core";
import type { BlockStyle } from "../../../../components/editor/mock-data";
import { defaultArchive } from "../../archive.ts";
import { defaultCarousel, defaultQuery } from "../../model.ts";
import type { WebsiteTemplate } from "../template-model";
import { logoipsumAssets as sharedAssets } from "../logoipsum/assets.ts";
import { logoipsumHeader } from "../logoipsum/document.ts";
import { audienceSection, benefitsSection } from "./advertise-sections.ts";
import { formaAssets as assets } from "./assets.ts";
import {
  block,
  copy,
  displayStyle,
  green,
  group,
  hero,
  ink,
  inquiry,
  link,
  page,
  photo,
  posts,
  section,
  signup,
  signupTheme,
  splitTitle,
  title,
  twoColumns,
  white,
} from "./blocks.ts";

const introduction =
  "Forma is an independent publication exploring the ideas, experiences, and perspectives that define contemporary life.";
const navigation = [
  { label: "Home", href: "/", pageId: "home" },
  { label: "Journal", href: "/journal", pageId: "journal" },
  { label: "Advertise", href: "/advertise", pageId: "advertise" },
  { label: "About", href: "/about", pageId: "about" },
  { label: "Contact", href: "/contact", pageId: "contact" },
];

const brand = (id: string, width?: number) =>
  link(id, "FORMA", "/", "home", {
    font: "Anton",
    fontSize: 32,
    align: "left",
    paddingTop: 0,
    paddingBottom: 0,
    ...(width ? { widthMode: "Fixed", width, responsive: { mobile: { width: 112 } } } : {}),
  });

// Use the standard shared header bar with this publication's wordmark and page links.
const header = structuredClone(logoipsumHeader);
const headerBar = header.content[0].props;
// Center the header content without increasing the bar's total vertical padding.
Object.assign(headerBar.style as BlockStyle, { paddingTop: 12, paddingBottom: 12 });
const [standardLogo, standardMenu, standardSubscribe, standardAccount] = headerBar.content as ComponentData[];
headerBar.content = [
  brand("header-brand", standardLogo.props.style.width),
  {
    ...standardMenu,
    props: {
      ...standardMenu.props,
      items: navigation,
      theme: { ...standardMenu.props.theme, activeColor: green, hoverColor: green },
    },
  },
  {
    ...standardSubscribe,
    props: {
      ...standardSubscribe.props,
      hover: { ...standardSubscribe.props.hover, background: green, borderColor: green },
    },
  },
  {
    ...standardAccount,
    props: {
      ...standardAccount.props,
      style: { ...standardAccount.props.style, color: ink },
    },
  },
];

const footerLinks = navigation.filter(({ pageId }) => pageId !== "home");
const footer = {
  root: { props: { title: "Global footer", partOnly: true } },
  content: [
    section(
      "footer-content",
      "Forma footer",
      [
        group(
          "footer-columns",
          "Publication and links",
          [
            group(
              "footer-brand-content",
              "About Forma",
              [brand("footer-brand"), copy("footer-description", introduction, { maxWidth: 395 })],
              { gap: 10 },
            ),
            block(
              "Menu",
              "footer-menu",
              "Footer links",
              { fontSize: 14 },
              {
                items: [
                  ...footerLinks,
                  { label: "Privacy Policy", href: "/privacy", pageId: "privacy" },
                ],
                layout: "horizontal",
                theme: {
                  activeColor: green,
                  hoverColor: green,
                  gap: 24,
                  popupBackground: white,
                  popupColor: ink,
                },
              },
            ),
          ],
          { ...twoColumns, alignItems: "center" },
        ),
        copy("copyright", "© Forma. All rights reserved.", { fontSize: 12 }),
      ],
      { gap: 28, paddingTop: 35, paddingBottom: 30 },
    ),
  ],
};

function storiesHeading(id: string, heading: string) {
  return group(
    `${id}-header`,
    heading.replaceAll("\n", " "),
    [
      splitTitle(`${id}-heading`, heading),
      link(`${id}-view-all`, "View all", "/journal", "journal", {
        borderBottomWidth: 1,
        borderColor: "#7D8781",
      }),
    ],
    { ...twoColumns, cssClass: "forma-section-top", gap: 12 },
  );
}

const homeHero = hero(
  "home",
  "IDEAS THAT\nSHAPE OUR\nWORLD.",
  "Bold ideas, compelling stories, and fresh perspectives on a world that never stands still.",
  assets.hero,
  signup("hero-signup"),
);

const featured = section("featured", "Featured articles", [
  storiesHeading("featured", "FEATURED\nARTICLES"),
  posts("featured-posts", "lead-list", { source: "featured", count: 4 }),
]);

const interests = [
  [
    "CULTURE",
    "The ideas and movements defining contemporary society.",
    assets.culture,
    "Two people reviewing a tablet near a window",
  ],
  [
    "LIFESTYLE",
    "Perspectives on the habits, places, and choices that shape daily life.",
    sharedAssets.sampleOutdoors,
    "A quiet outdoor landscape",
  ],
  [
    "BUSINESS & INNOVATION",
    "The people and ideas building new ways of working.",
    sharedAssets.sampleWorkplace,
    "A contemporary workplace",
  ],
  [
    "TECHNOLOGY",
    "The tools and developments changing how we live and think.",
    sharedAssets.glassOfficeTowers,
    "Angular glass office towers",
  ],
] as const;

const discover = section("interests", "Discover your interests", [
  splitTitle("interests-title", "DISCOVER\nYOUR INTERESTS."),
  group(
    "interests-rows",
    "All interests",
    interests.map(([name, description, src, alt], index) => {
      const id = `interest-${index + 1}`;
      return group(
        id,
        name,
        [
          group(
            `${id}-details`,
            "Interest description",
            [
              title(
                `${id}-number`,
                String(index + 1).padStart(2, "0"),
                { fontSize: 42, minFontSize: 22 },
                "h3",
              ),
              copy(`${id}-description`, description, { fontSize: 14, maxWidth: 225 }),
            ],
            { gap: 12 },
          ),
          group(
            `${id}-feature`,
            name,
            [
              title(`${id}-name`, name, { fontSize: 66, minFontSize: 30 }, "h3"),
              photo(`${id}-image`, src, alt),
            ],
            { gap: 20 },
          ),
        ],
        {
          ...twoColumns,
          cssClass: "forma-interest-row",
          gap: 26,
          paddingTop: 35,
          paddingBottom: 32,
          borderBottomWidth: 1,
          borderColor: "#DEE3E0",
        },
      );
    }),
    { gap: 0 },
  ),
]);

const threeColumns = {
  direction: "Grid",
  columns: 3,
  columnsTablet: 3,
  columnsMobile: 1,
  gap: 32,
} as const;

const editionFeatures = [
  [
    "Original Stories",
    "Distinctive stories that explore meaningful subjects with depth, curiosity, and an independent voice.",
  ],
  [
    "Curated Insights",
    "Carefully selected ideas and developments that keep you informed about what truly matters.",
  ],
  [
    "Diverse Perspectives",
    "Fresh viewpoints that challenge familiar thinking and introduce new ways of understanding the world.",
  ],
] as const;

const edition = block(
  "Section",
  "edition",
  "What you’ll get",
  {
    background: green,
    backgroundType: "image",
    backgroundImage: assets.magazine,
    backgroundPosition: "center center",
    cssClass: "forma-edition",
  },
  {
    content: [
      block(
        "Section",
        "edition-overlay",
        "Green overlay",
        { background: green, backgroundOpacity: 92 },
        {
          content: [
            section(
              "edition-content",
              "What you’ll get",
              [
                title("edition-heading", "WHAT\nYOU’LL GET", {
                  cssClass: "forma-edition-heading",
                  fontSize: 120,
                  color: "#F5F5EA",
                }),
                group(
                  "edition-columns",
                  "What each edition offers",
                  editionFeatures.map(([label, description], index) =>
                    group(
                      `edition-item-${index}`,
                      label,
                      [
                        copy(`edition-number-${index}`, String(index + 1).padStart(2, "0"), {
                          ...displayStyle,
                          fontSize: 120,
                          minFontSize: 49,
                          lineHeight: 1,
                          color: "#F5F5EA",
                        }),
                        group(
                          `edition-details-${index}`,
                          `${label} description`,
                          [
                            block(
                              "Heading",
                              `edition-label-${index}`,
                              label,
                              {
                                color: white,
                                fontSize: 24,
                                minFontSize: 17,
                                fluidText: true,
                                weight: "Medium",
                                lineHeight: 1.2,
                              },
                              { text: label, level: "h3" },
                            ),
                            copy(`edition-copy-${index}`, description, {
                              color: "#E5EEE8",
                              fontSize: 16,
                              minFontSize: 13,
                              fluidText: true,
                              lineHeight: 1.4,
                            }),
                          ],
                          { cssClass: "forma-edition-details", gap: 10, maxWidth: 290 },
                        ),
                      ],
                      { gap: 14 },
                    ),
                  ),
                  { ...threeColumns, cssClass: "forma-edition-columns", gap: 0 },
                ),
              ],
              { cssClass: "forma-edition-content" },
            ),
          ],
        },
      ),
    ],
  },
);

const latest = section("latest", "Latest news", [
  storiesHeading("latest", "LATEST\nNEWS"),
  block(
    "Carousel",
    "latest-carousel",
    "Latest news carousel",
    {},
    {
      source: "posts",
      dataSource: "shared-demo",
      query: { ...defaultQuery, count: 9 },
      content: [],
      videos: [],
      settings: {
        ...defaultCarousel,
        articleCard: "editorial",
        arrowPlacement: "top-right",
        gap: 20,
        cardRadius: 4,
      },
    },
  ),
]);

const publication = section("publication", "About the publication", [
  group(
    "publication-columns",
    "About the publication",
    [
      group(
        "publication-copy",
        "Publication introduction",
        [
          splitTitle("publication-title", "ABOUT THE\nPUBLICATION", { fontSize: 93 }),
          copy("publication-introduction", introduction, { maxWidth: 510 }),
          copy(
            "publication-approach",
            "We believe meaningful storytelling can challenge assumptions, inspire curiosity, and create a deeper understanding of the world.",
            { maxWidth: 510 },
          ),
          link("publication-about", "More about Forma", "/about", "about", {
            borderBottomWidth: 1,
            borderColor: "#7D8781",
          }),
        ],
        { gap: 18 },
      ),
      group(
        "publication-photos",
        "Reading photographs",
        [
          photo("publication-magazine", assets.magazine, "An open publication beside flowers"),
          photo("publication-coffee", assets.coffee, "A cup of coffee next to a magazine", {
            position: "absolute",
            widthMode: "Fixed",
            width: 265,
            bottom: "-16px",
            left: "-28px",
            responsive: {
              mobile: { position: "relative", left: "0px", bottom: "0px", width: 165 },
            },
          }),
        ],
        { cssClass: "forma-publication-photos", gap: 12 },
      ),
    ],
    { ...twoColumns, alignItems: "center" },
  ),
]);

const home = page("home", "Forma Home", "/", [
  homeHero,
  featured,
  discover,
  edition,
  latest,
  publication,
]);

const journal = page("journal", "Journal", "/journal", [
  hero(
    "journal",
    "THE\nJOURNAL.",
    "Essays and stories on culture, creativity, and a world in motion.",
    assets.journalHero,
  ),
  section("journal-archive", "Journal archive", [
    posts(
      "journal-posts",
      "alternating",
      { count: 24 },
      {
        archive: { ...defaultArchive, initialCount: 6, batchSize: 4, showSearch: false },
      },
      { cssClass: "forma-journal" },
    ),
  ]),
]);

const members = [
  { name: "Isabelle James", role: "Creative director", image: assets.james },
  { name: "Victoria Ellis", role: "Editorial strategist", image: assets.victoria },
  { name: "Alexander Morgan", role: "Founder & editor-in-chief", image: assets.alexander },
  { name: "Sebastian Cole", role: "Senior editorial writer", image: assets.sebastian },
  { name: "Nathaniel Brooks", role: "Senior contributor", image: assets.nathaniel },
];

const team = block(
  "TeamCarousel",
  "team-carousel",
  "Meet our team carousel",
  {},
  {
    items: members,
    startingMember: 3,
  },
);
const teamSection = block(
  "Section",
  "team-section",
  "Meet our team",
  { gap: 0, paddingBottom: 66 },
  {
    anchor: "team",
    content: [
      section(
        "team-heading",
        "Meet our team heading",
        [splitTitle("team-title", "MEET OUR\nTEAM")],
        {
          paddingTop: 16,
          paddingBottom: 0,
          responsive: { mobile: { paddingTop: 12, paddingLeft: 18, paddingRight: 18 } },
        },
      ),
      team,
    ],
  },
);
const about = page("about", "About", "/about", [
  hero(
    "about",
    "BEHIND THE\nFORMA",
    "Meet the people and ideas behind the stories we publish.",
    assets.aboutHero,
  ),
  section("story", "Where it all began", [
    group(
      "story-columns",
      "Forma’s story",
      [
        group("story-intro", "The beginnings of Forma", [
          splitTitle("story-title", "WHERE IT\nALL BEGAN", { fontSize: 95 }),
          copy(
            "story-summary",
            "Forma began with a simple idea: make space for stories that ask better questions.",
            { maxWidth: 410 },
          ),
        ]),
        group("story-detail", "Our editorial approach", [
          copy(
            "story-copy",
            "Curiosity guides our coverage across culture, design, technology, and contemporary life. Our contributors bring different experiences and a shared willingness to look closer.",
            { maxWidth: 500 },
          ),
          photo("story-photo", assets.aboutStory, "A figure overlooking a city skyline"),
        ]),
      ],
      twoColumns,
    ),
  ]),
  teamSection,
]);

const advertise = page("advertise", "Advertise", "/advertise", [
  hero(
    "advertise",
    "ADVERTISE\nWITH FORMA",
    "Connect with readers who are curious about the ideas shaping contemporary life.",
    assets.advertiseHero,
    link("advertise-cta", "Get in touch", "#inquiry", undefined, {
      color: white,
      background: green,
      paddingLeft: 18,
      paddingRight: 18,
      radius: 3,
    }),
  ),
  audienceSection,
  benefitsSection,
  block(
    "Section",
    "advertising-opportunities",
    "Advertising opportunities",
    { background: green },
    {
      content: [
        section("opportunities-content", "Advertising opportunities", [
          splitTitle("opportunities-title", "ADVERTISING\nOPPORTUNITIES", { color: white }),
          ...[
            [
              "Newsletter sponsorship",
              "Introduce your brand in a dedicated placement in the newsletter.",
            ],
            [
              "Sponsored content",
              "Work with Forma on a story that fits your goals and our readers’ interests.",
            ],
            ["Digital placements", "Place your message alongside articles and across the site."],
          ].map(([label, description], index) =>
            group(
              `opportunity-${index}`,
              label,
              [
                title(
                  `opportunity-title-${index}`,
                  label.toUpperCase(),
                  { color: white, fontSize: 39, minFontSize: 24 },
                  "h3",
                ),
                copy(`opportunity-copy-${index}`, description, { color: "#E4EEE8" }),
              ],
              { ...twoColumns, borderBottomWidth: 1, borderColor: "#718E7F", paddingBottom: 20 },
            ),
          ),
        ]),
      ],
    },
  ),
  inquiry(
    "advertising-inquiry",
    "LET’S WORK\nTOGETHER.",
    "Tell us about your campaign and the audience you’d like to reach.",
  ),
]);

const contact = page("contact", "Contact", "/contact", [
  hero(
    "contact",
    "GET IN\nTOUCH",
    "Share an idea, ask a question, or start a conversation.",
    assets.contactHero,
  ),
  section("listening", "We’re listening", [
    group(
      "listening-columns",
      "Contact details",
      [
        group("listening-content", "We’re listening", [
          splitTitle("listening-title", "WE’RE\nLISTENING."),
          copy(
            "contact-message",
            "We’d love to hear about a story, a collaboration, or an idea worth sharing.",
            { maxWidth: 440 },
          ),
        ]),
        group(
          "contact-addresses",
          "Email Forma",
          [
            copy("general-enquiries", "General enquiries", { weight: "Bold" }),
            link("general-email", "hello@example.com", "mailto:hello@example.com"),
            copy("editorial-enquiries", "Editorial and partnerships", { weight: "Bold" }),
            link("editorial-email", "editorial@example.com", "mailto:editorial@example.com"),
          ],
          { gap: 9 },
        ),
      ],
      { ...twoColumns, alignItems: "center" },
    ),
  ]),
  inquiry(
    "contact-inquiry",
    "LET’S\nTALK.",
    "Send a note to the editorial team or tell us how you’d like to work together.",
  ),
]);

const policy = [
  [
    "Information We Collect",
    "Describe the information your publication collects when readers browse the site, subscribe, or contact you.",
  ],
  [
    "Newsletter Subscriptions",
    "Identify the subscription details you collect, your email provider, and how readers can unsubscribe.",
  ],
  [
    "Cookies & Tracking Technologies",
    "List the technologies your site uses and explain how readers can manage their preferences.",
  ],
  ["Data Security", "Describe how your publication safeguards reader information."],
  [
    "Third-Party Links",
    "Explain how your publication handles links to other websites and services.",
  ],
  [
    "Your Privacy Rights",
    "Explain how readers can request access, corrections, or deletion where applicable.",
  ],
  ["Data Retention", "State how long you keep each category of information."],
  [
    "Children’s Privacy",
    "Describe the intended audience and how your publication handles information from children.",
  ],
  [
    "Contact Us",
    "Provide the email address or other channel where readers can send privacy questions.",
  ],
] as const;
const privacy = page("privacy", "Privacy Policy", "/privacy", [
  hero(
    "privacy",
    "PRIVACY\nPOLICY",
    "How we collect and use information about our readers.",
    assets.journalHero,
  ),
  section(
    "privacy-copy",
    "Privacy policy",
    [
      copy(
        "privacy-placeholder",
        "Replace this sample policy with the terms and contact details for your publication.",
      ),
      ...policy.map(([heading, description], index) =>
        group(
          `policy-${index}`,
          heading,
          [
            block(
              "Heading",
              `policy-heading-${index}`,
              heading,
              { fontSize: 23, weight: "Semibold" },
              { level: "h2", text: heading },
            ),
            copy(`policy-description-${index}`, description),
          ],
          { gap: 8 },
        ),
      ),
    ],
    { maxWidth: 860, gap: 26 },
  ),
]);

const articleBanner = block(
  "Section",
  "article-banner",
  "Article banner",
  { background: green },
  {
    content: [
      section(
        "article-header-content",
        "Article header content",
        [
          block(
            "ArticleBreadcrumbs",
            "article-breadcrumbs",
            "Journal breadcrumbs",
            {
              cssClass: "forma-article-breadcrumbs",
              color: "#E5EEE8",
              fontSize: 12,
            },
            { archivePage: "journal", showCategory: true, showTitle: true },
          ),
          block("ArticleTitle", "article-title", "Article title", {
            ...displayStyle,
            cssClass: "forma-article-title",
            fontSize: 106,
            color: white,
            align: "center",
          }),
          block(
            "ArticleMeta",
            "article-meta",
            "Article metadata",
            {
              color: "#E5EEE8",
              align: "center",
              fontSize: 13,
            },
            { showCategory: false, showDate: false },
          ),
        ],
        {
          maxWidth: 1160,
          gap: 23,
          paddingTop: 104,
          paddingBottom: 108,
          responsive: {
            tablet: { paddingTop: 82, paddingBottom: 88, paddingLeft: 28, paddingRight: 28 },
            mobile: {
              paddingTop: 55,
              paddingBottom: 58,
              paddingLeft: 18,
              paddingRight: 18,
              gap: 15,
            },
          },
        },
      ),
    ],
  },
);
const articleBody = section(
  "article-body",
  "Article body",
  [
    block("ArticleExcerpt", "article-excerpt", "Article introduction", {
      cssClass: "forma-article-excerpt",
      fontSize: 18,
      lineHeight: 1.5,
    }),
    block("ArticleBody", "article-copy", "Article content", {}, { layout: "section-rail" }),
  ],
  { cssClass: "forma-article-content", maxWidth: 1280, gap: 42 },
);

const article = page("article", "Article", "/articles", [
  articleBanner,
  articleBody,
  section("related", "Keep reading", [
    storiesHeading("related", "KEEP\nREADING"),
    posts("related-posts", "grid", { source: "related", count: 3 }),
  ]),
]);

const blank = page("blank", "Blank page", "/", []);

const advertisingBenefits = {
  id: "advertise-benefits",
  name: "Why advertise with us",
  blocks: [benefitsSection],
  category: "Advertise",
  description: "Four advertising benefits with alternating text and photos.",
  preview: sharedAssets.beliefReadingGlasses,
};

export const formaTemplate: WebsiteTemplate = {
  id: "forma",
  version: 9,
  name: "Forma",
  description: "A bold editorial website with an article journal and a portrait-led team carousel.",
  tone: "editorial",
  previewHref: "/templates/forma",
  pages: [home, journal, about, advertise, contact, privacy],
  layouts: [
    { id: "blank", name: blank.name, data: blank.data },
    { id: "home", name: home.name, data: home.data },
    { id: "journal", name: journal.name, data: journal.data },
  ],
  parts: { header, footer },
  articleTemplate: article.data,
  presets: [
    { id: "hero", name: "Forma hero", blocks: [homeHero] },
    { id: "edition", name: "What you’ll get", blocks: [edition] },
    { id: "team", name: "Team carousel", blocks: [teamSection] },
    advertisingBenefits,
    {
      id: "article-story",
      name: "Forma article header and body",
      blocks: [articleBanner, articleBody],
    },
  ],
  sections: [
    advertisingBenefits,
    {
      id: "featured",
      name: "Featured articles",
      category: "Articles",
      description: "An editorial lead and list of articles.",
      preview: assets.magazine,
      blocks: [featured],
    },
    {
      id: "edition",
      name: "What you’ll get",
      category: "Editorial",
      description: "Three editorial benefits over a photo with a green tint.",
      preview: assets.magazine,
      blocks: [edition],
    },
    {
      id: "team",
      name: "Meet our team",
      category: "About",
      description: "A centered carousel of team portraits.",
      preview: assets.alexander,
      blocks: [teamSection],
    },
  ],
  assets: Object.entries(assets).map(([id, src]) => ({
    id,
    src,
    name: id.replace(/([A-Z])/g, " $1"),
  })),
  blockDefaults: {
    SubscribeForm: { theme: signupTheme, showIcon: false },
    Posts: { dataSource: "shared-demo", cardAppearance: "editorial" },
    Carousel: {
      dataSource: "shared-demo",
      settings: { ...defaultCarousel, articleCard: "editorial" },
    },
    TeamCarousel: { items: members, startingMember: 3 },
  },
};
