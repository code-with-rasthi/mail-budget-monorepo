import type { WebsiteTemplate } from "../template-model";
import { defaultArchive } from "../../archive.ts";
import { defaultFormTheme, type FormField } from "../../builder-model.ts";
import { journiaAssets as a } from "./assets.ts";
import {
  block,
  button,
  cards,
  dark,
  grid,
  group,
  heading,
  ink,
  intro,
  muted,
  paper,
  part,
  photo,
  posts,
  sand,
  section,
  sectionHeading,
  signupSection,
  text,
} from "./blocks.ts";

const nav = [
  { label: "Home", href: "/", pageId: "home" },
  { label: "Advertise", href: "/advertise", pageId: "advertise" },
  { label: "Newsletter", href: "/newsletter", pageId: "newsletter" },
  { label: "About", href: "/about", pageId: "about" },
  { label: "Contact", href: "/contact", pageId: "contact" },
];
const menu = (id: string, items = nav, color = ink, layout = "horizontal") =>
  block(
    "Menu",
    id,
    id,
    { fontSize: 14, color, widthMode: "Hug" },
    {
      items,
      layout,
      theme: {
        activeColor: color,
        hoverColor: color,
        gap: 26,
        popupColor: ink,
        popupBackground: paper,
      },
    },
  );
const brand = group(
  "brand",
  "Journia brand",
  [
    block(
      "Logo",
      "brand-mark",
      "Journia logomark",
      { widthMode: "Fixed", width: 26, heightMode: "Fixed", height: 26, fit: "Contain" },
      { src: a.logo, href: "/" },
    ),
    button("brand-name", "Journia", "/", "home", {
      fontSize: 23,
      weight: "Bold",
      borderWidth: 0,
      paddingTop: 0,
      paddingBottom: 0,
      paddingLeft: 0,
      paddingRight: 0,
    }),
  ],
  {
    direction: "Horizontal", widthMode: "Hug", gap: 9, alignItems: "center",
    responsive: { mobile: { direction: "Horizontal", widthMode: "Hug", gap: 6 } },
  },
);
const header = {
  root: { props: { title: "Global header", partOnly: true } },
  content: [
    section(
      "header",
      "Journia header",
      [
        brand,
        menu("Main navigation"),
        button("header-subscribe", "Subscribe", "/#subscribe", "home"),
      ],
      {
        direction: "Horizontal",
        alignItems: "center",
        verticalAlign: "space-between",
        paddingTop: 10,
        paddingBottom: 10,
        gap: 30,
        responsive: {
          tablet: { paddingTop: 12, paddingBottom: 12, paddingLeft: 28, paddingRight: 28 },
          mobile: { direction: "Horizontal", paddingTop: 12, paddingBottom: 12, paddingLeft: 16, paddingRight: 16, gap: 8, wrap: false },
        },
      },
    ),
  ],
};
const footer = {
  root: { props: { title: "Global footer", partOnly: true } },
  content: [
    section(
      "footer",
      "Journia footer",
      [
        group(
          "footer-columns",
          "Publication and links",
          [
            group("footer-brand", "About Journia", [
              heading("footer-name", "Journia", {
                fontSize: 106,
                minFontSize: 65,
                color: "#FFFFFF",
                letterSpacing: -5,
              }),
              text(
                "footer-intro",
                "An independent publication dedicated to culture, creativity, innovation, and contemporary living.",
                { color: "#C5D1D8", maxWidth: 480, fontSize: 14 },
              ),
            ]),
            group(
              "footer-links",
              "Footer links",
              [
                menu("Pages", nav.slice(0, 3), "#E6EBEF", "vertical"),
                menu("More", nav.slice(3), "#E6EBEF", "vertical"),
                menu(
                  "Social",
                  [
                    { label: "Facebook", href: "https://www.facebook.com/", pageId: "" },
                    { label: "LinkedIn", href: "https://www.linkedin.com/", pageId: "" },
                    { label: "Instagram", href: "https://www.instagram.com/", pageId: "" },
                  ],
                  "#E6EBEF",
                  "vertical",
                ),
              ],
              { ...grid(3), columnsMobile: 3, gap: 16 },
            ),
          ],
          { ...grid(), alignItems: "start", gap: 70 },
        ),
        group(
          "footer-bottom",
          "Copyright and policies",
          [
            text("copyright", "© 2026 Journia. All rights reserved.", {
              color: "#C5D1D8",
              fontSize: 12,
            }),
            menu(
              "Policies",
              [
                { label: "Privacy Policy", href: "/privacy", pageId: "privacy" },
                { label: "Terms & Conditions", href: "/terms", pageId: "terms" },
              ],
              "#DAE4EA",
            ),
          ],
          { ...grid(), borderTopWidth: 1, borderColor: "#456070", paddingTop: 26 },
        ),
      ],
      { ...dark, paddingTop: 60, paddingBottom: 34 },
    ),
  ],
};

// Scope the existing article widgets to Journia's landscape cards.
const widgetCss = `
.journia-stories [data-variant="image-reveal"] > a { aspect-ratio: 411/304; }
.journia-stories [data-variant="image-reveal"] [class*="revealDetails"] { opacity: 1; }
.journia-stories [data-variant="image-reveal"] [class*="revealStory"] p { display:none; }
.journia-stories [data-variant="image-reveal"] [class*="revealMeta"] { position:static; margin-bottom:12px; }
[aria-label="Latest stories"] article { color:#FFFFFF; }
[aria-label="Latest stories"] article > a { grid-template-columns:minmax(0,1fr) 110px; }
[aria-label="Latest stories"] article img { grid-column:2; grid-row:1; height:110px; object-fit:cover; }
[aria-label="Latest stories"] article [class*="postBody"] { grid-column:1; grid-row:1; }
:scope .journia-archive [class*="archiveRows"] { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:24px; }
:scope .journia-archive [class*="archiveRows"] > div { display:contents; }
.journia-archive article > a { display:block; position:relative; aspect-ratio:1.25; overflow:hidden; border-radius:12px; background:#243644; color:#FFFFFF; }
.journia-archive article img { width:100%; height:100%; object-fit:cover; }
.journia-archive article [class*="postBody"] { position:absolute; inset:auto 0 0; padding:48px 22px 22px; background:linear-gradient(transparent,#07151fea); }
.journia-archive article [class*="postMeta"] { color:#DAE4EA; }
.journia-archive article h3 { color:#FFFFFF; font-size:23px; }
.journia-archive article [class*="editorialExcerpt"],
.journia-archive article [class*="editorialReadMore"] { display:none; }
@container(max-width:850px){:scope .journia-archive [class*="archiveRows"]{grid-template-columns:repeat(2,minmax(0,1fr));}}
@container(max-width:560px){:scope .journia-archive [class*="archiveRows"]{grid-template-columns:minmax(0,1fr);}}
`;
const page = (
  id: string,
  name: string,
  path: string,
  content: ReturnType<typeof section>[],
  signup = true,
) => ({
  id,
  name,
  path,
  data: {
    root: {
      props: {
        title: name,
        background: paper,
        contentWidth: 1280,
        gutter: 20,
        customCss: widgetCss,
      },
    },
    content: [
      part(id, "header"),
      ...content,
      ...(signup ? [signupSection] : []),
      part(id, "footer"),
    ],
  },
});
const principles: [string, string, string?][] = [
  [
    "Fresh Perspectives",
    "New ways of thinking about the world and the ideas shaping it.",
    a.symbol,
  ],
  [
    "Informed Curiosity",
    "Relevant insights that keep you informed, engaged, and inspired.",
    a.symbol,
  ],
  [
    "Quality Storytelling",
    "Thoughtfully crafted stories that offer clarity, depth, and value.",
    a.symbol,
  ],
];
const homeHero = intro(
  "home-hero",
  "Ideas that shape\nour world.",
  "Bold ideas, compelling stories, and fresh perspectives on a world that never stands still.",
);
const featured = section("featured", "Featured articles", [
  group(
    "featured-heading",
    "Featured introduction",
    [
      group("featured-copy", "Featured copy", [
        heading("featured-title", "Featured articles"),
        text(
          "featured-description",
          "Stories that challenge convention, spark conversations, and offer something more.",
          { maxWidth: 430 },
        ),
      ]),
      button("view-all", "View all", "/newsletter", "newsletter"),
    ],
    { ...grid(), alignItems: "end" },
  ),
  posts("featured-articles"),
]);
const aboutHome = section("about-us", "About Us", [
  sectionHeading(
    "about-heading",
    "About Us",
    "We believe great stories have the power to inspire, inform, and change the way we see the world.",
  ),
  cards("principles", principles),
]);
const latest = section(
  "latest",
  "Latest articles",
  [
    group(
      "latest-columns",
      "Latest stories",
      [
        group("latest-intro", "Latest introduction", [
          heading("latest-title", "Latest articles", { color: "#FFFFFF" }),
          text(
            "latest-copy",
            "Stories that challenge convention, spark conversations, and offer something more.",
            { color: "#D7E1E7" },
          ),
          button("latest-link", "Explore all", "/newsletter", "newsletter", { color: "#FFFFFF" }),
        ]),
        posts("latest-stories", "list", 4),
      ],
      grid(),
    ),
  ],
  dark,
);
const benefits = section("what-you-get", "What you will get", [
  sectionHeading(
    "benefit-heading",
    "What you will get",
    "Stories that challenge convention, spark conversations, and offer something more.",
  ),
  group(
    "benefit-cards",
    "Reader benefits",
    [
      [
        "Independent Thinking",
        "Fresh perspectives that challenge the familiar and encourage you to see things differently.",
        a.independent,
      ],
      [
        "Curated Insights",
        "Carefully selected stories, ideas, and perspectives, thoughtfully delivered.",
        a.insights,
      ],
      [
        "Considered Content",
        "Meaningful stories with substance, purpose, and an independent voice.",
        a.content,
      ],
    ].map(([name, detail, image], i) =>
      group("benefit-" + i, name, [
        photo("benefit-image-" + i, image, name),
        heading("benefit-title-" + i, name, { fontSize: 25, minFontSize: 23 }, "h3"),
        text("benefit-detail-" + i, detail),
      ]),
    ),
    grid(3),
  ),
]);
const categories = section("categories", "Explore our Categories", [
  sectionHeading(
    "category-heading",
    "Explore our Categories",
    "Explore stories, perspectives, and ideas across the topics that matter most.",
  ),
  ...[
    [
      ["Technology", "Thoughtful tools for everyday life.", a.technology],
      ["Business", "Ideas that move work forward.", a.business],
      ["Lifestyle", "Space for a more considered life.", a.lifestyle],
    ],
    [
      ["Design", "Creativity, spaces, and useful objects.", a.design],
      ["Travel", "New places and unexpected perspectives.", a.travel],
      ["Culture", "Stories and connections that shape us.", a.culture],
    ],
  ].map((row, i) => cards("category-row-" + i, row as [string, string, string][], paper)),
  button("browse-articles", "Browse all articles", "/newsletter", "newsletter", {
    align: "center",
  }),
]);
const home = page("home", "Journia Home", "/", [
  homeHero,
  featured,
  aboutHome,
  latest,
  benefits,
  categories,
]);
const newsletter = page("newsletter", "Newsletter", "/newsletter", [
  intro(
    "newsletter-hero",
    "The Journia library.",
    "Good stories, all in one place. Find a fresh perspective at your own pace.",
    false,
  ),
  section("archive", "Newsletter archive", [
    posts("archive-stories", "alternating", 24, {
      style: { ...posts("archive-style").props.style, cssClass: "journia-archive" },
      cardAppearance: "editorial",
      archive: {
        ...defaultArchive,
        initialCount: 9,
        batchSize: 9,
        showSearch: true,
        searchPlaceholder: "Find your next read…",
      },
    }),
  ]),
]);
const about = page("about", "About", "/about", [
  intro(
    "about-hero",
    "Stories worth\nslowing down for.",
    "An independent home for curiosity, creativity, and a different way of seeing.",
    false,
  ),
  section(
    "wide-photo",
    "A path through the hills",
    [photo("vineyard", a.vineyard, "A path through green vineyards on a misty hillside", 540)],
    { paddingTop: 0 },
  ),
  section("our-story", "Our story", [
    group(
      "story-columns",
      "How Journia began",
      [
        text("our-story-label", "Our story"),
        group("our-story-copy", "Our story copy", [
          heading(
            "our-story-heading",
            "We started Journia because the internet got loud. We wanted one place that felt like a good walk with a friend.",
            { fontSize: 36 },
          ),
          text(
            "our-story-description",
            "Today we are a team of four. We read, we listen, and we follow our curiosity. Then we send you something worth making time for.",
          ),
        ]),
      ],
      grid(),
    ),
    group(
      "story-photos",
      "A place for words",
      [
        photo(
          "printing-press",
          "/templates/journia/old-printing-press.jpg",
          "An old printing press",
          400,
        ),
        photo("writer", "/templates/journia/writing-at-cafe.jpg", "Writing at a cafe table", 400),
      ],
      grid(),
    ),
  ]),
  section("our-values", "What we stand for", [
    sectionHeading(
      "values-heading",
      "What we stand for",
      "Three promises we make to every reader.",
    ),
    cards("values", [
      ["We go and see", "We visit the place or call the person before we write."],
      ["We keep it simple", "If a sentence needs reading twice, we write it again."],
      ["We stay independent", "Our partners never choose what we write."],
    ]),
  ]),
  section(
    "team",
    "The people behind it",
    [
      group(
        "team-columns",
        "Our team",
        [
          group("team-intro", "The team", [
            heading("team-heading", "The people\nbehind it", { color: "#FFFFFF" }),
            text("team-description", "Four people, one shared inbox.", { color: "#D7E1E7" }),
          ]),
          group(
            "people",
            "People",
            [
              ["The Editor", "Words", "Reads every issue out loud before it goes out."],
              ["The Traveler", "Places", "Takes the slow train and writes on the way."],
              ["The Designer", "Pictures", "Chooses the photos and keeps the pages clear."],
              ["The Researcher", "Facts", "Checks the numbers, then checks them again."],
            ].map(([name, role, detail], i) =>
              group(
                "person-" + i,
                name,
                [
                  photo("person-photo-" + i, [a.editor, a.traveler, a.designer, a.researcher][i], name, 120, {
                    widthMode: "Fixed",
                    width: 120,
                  }),
                  group(
                    "person-copy-" + i,
                    name + " biography",
                    [
                      text("person-role-" + i, role, { color: "#C5D1D8", fontSize: 13 }),
                      heading("person-name-" + i, name, { color: "#FFFFFF", fontSize: 26 }, "h3"),
                      text("person-detail-" + i, detail, { color: "#C5D1D8" }),
                    ],
                    { gap: 8 },
                  ),
                ],
                {
                  direction: "Horizontal",
                  alignItems: "center",
                  gap: 26,
                  borderBottomWidth: 1,
                  borderColor: "#4A606E",
                  paddingBottom: 24,
                },
              ),
            ),
          ),
        ],
        grid(),
      ),
    ],
    dark,
  ),
  section("idea-to-inbox", "From idea to inbox", [
    heading("workflow-heading", "From idea to inbox"),
    cards("workflow", [
      ["We listen", "Monday · We start with a question."],
      ["We choose", "Tuesday · We follow the most interesting thread."],
      ["We write", "Wednesday · We check the details and make it clear."],
      ["It is yours", "Thursday · A thoughtful read, in your inbox."],
    ]),
  ]),
]);
const fields: FormField[] = [
  ["name", "Name", "Your name", "text"],
  ["email", "Email", "you@example.com", "email"],
  ["company", "Company", "Your company", "text"],
  ["budget", "Budget", "Campaign budget", "text"],
  ["message", "Your message", "Tell us a little about your plans", "textarea"],
].map(([id, label, placeholder, type]) => ({
  id,
  label,
  placeholder,
  type: type as FormField["type"],
  width: type === "textarea" ? "full" : "half",
  required: id === "name" || id === "email" || id === "message",
  options: [],
}));
const inquiry = (id: string, label: string) =>
  block(
    "Form",
    id,
    label,
    {},
    {
      fields,
      layout: "two-column",
      submitLabel: "Send your inquiry",
      theme: {
        ...defaultFormTheme,
        labelColor: ink,
        fieldColor: ink,
        focusColor: ink,
        fieldBackground: "#FFFFFF",
        borderColor: "#E5E4DD",
        buttonBackground: ink,
        buttonColor: "#FFFFFF",
        buttonWidth: "full",
        buttonRadius: 99,
        radius: 99,
      },
    },
  );
const advertise = page(
  "advertise",
  "Advertise",
  "/advertise",
  [
    intro(
      "advertise-hero",
      "Be part of a\ngood morning read.",
      "Join the brands our readers discover alongside stories they love.",
      false,
    ),
    section("readers", "Our readers", [
      group(
        "reader-columns",
        "People who read to the last line",
        [
          photo(
            "reader-photo",
            "/templates/journia/reading-on-sofa.jpg",
            "A reader relaxing with a magazine",
            510,
          ),
          group("reader-copy", "Our readership", [
            heading("reader-heading", "People who read\nto the last line"),
            text("reader-intro", "They open Journia with a coffee, not between meetings."),
            cards("reader-traits-a", [
              ["Curious", "They love new places and ideas."],
              ["Thoughtful", "They buy less, but choose better."],
            ]),
            cards("reader-traits-b", [
              ["Loyal", "They come back every week."],
              ["Close", "They write to us, and we write back."],
            ]),
          ]),
        ],
        grid(),
      ),
    ]),
    section("ad-spots", "Choose your spot", [
      sectionHeading(
        "spots-heading",
        "Choose your spot",
        "Three simple places. Every ad is clearly marked.",
      ),
      group(
        "spots",
        "Advertising placements",
        ["The opening", "The pause", "The last line"].map((name, i) =>
          group("spot-" + i, name, [
            group(
              "spot-preview-" + i,
              "Placement preview",
              [
                ...(i > 0
                  ? [
                      text("spot-before-" + i, "A thoughtful story from Journia.", {
                        padding: 18,
                        background: "#FFFFFF",
                        color: muted,
                      }),
                    ]
                  : []),
                text("spot-ad-" + i, "Your ad", {
                  background: ink,
                  color: "#FFFFFF",
                  align: "center",
                  padding: i === 0 ? 48 : 24,
                  radius: 6,
                }),
                text("spot-after-" + i, "Original stories. A fresh perspective.", {
                  padding: 18,
                  background: "#FFFFFF",
                  color: muted,
                }),
              ],
              { background: sand, padding: 24, gap: 14, minHeight: 250 },
            ),
            heading("spot-name-" + i, name, { fontSize: 25 }, "h3"),
            text(
              "spot-detail-" + i,
              [
                "The first thing readers see. A clear message before the stories begin.",
                "A considered placement between the stories.",
                "A final thought readers can take with them.",
              ][i],
            ),
            button("spot-contact-" + i, "Ask about this spot", "#inquiry"),
          ]),
        ),
        grid(3),
      ),
    ]),
    section(
      "ad-process",
      "Three steps, no long calls.",
      [
        group(
          "process-columns",
          "How advertising works",
          [
            heading("process-title", "Three steps,\nno long calls.", { color: "#FFFFFF" }),
            group(
              "process-steps",
              "Partnership steps",
              ["Tell us about you", "Pick a date", "Say hello to the readers"].map((name, i) =>
                group(
                  "process-step-" + i,
                  name,
                  [
                    heading("process-number-" + i, String(i + 1), {
                      fontSize: 30,
                      color: "#FFFFFF",
                    }),
                    group("process-copy-" + i, name, [
                      heading("process-name-" + i, name, { fontSize: 24, color: "#FFFFFF" }, "h3"),
                      text(
                        "process-description-" + i,
                        [
                          "Share your brand, your idea, and who you would like to reach.",
                          "We will find the right place and time together.",
                          "Approve your placement and we will take care of the details.",
                        ][i],
                        { color: "#CCD8DF" },
                      ),
                    ]),
                  ],
                  {
                    direction: "Horizontal",
                    gap: 25,
                    borderBottomWidth: 1,
                    borderColor: "#4A606E",
                    paddingBottom: 24,
                  },
                ),
              ),
            ),
          ],
          grid(),
        ),
      ],
      dark,
    ),
    section("questions", "Good questions", [
      sectionHeading("questions-heading", "Good questions", "A few things you might want to know."),
      cards("answers", [
        ["Can I try it once?", "Yes. Start with one placement and see how it feels."],
        [
          "Do you help with the ad?",
          "We will help you make the message clear and keep it true to your brand.",
        ],
      ]),
    ]),
    section("inquiry", "Let’s plan your first ad", [
      group(
        "inquiry-card",
        "Campaign inquiry",
        [
          sectionHeading(
            "inquiry-heading",
            "Let’s plan your first ad",
            "Tell us a little about you. We will take it from there.",
          ),
          inquiry("advertising-form", "Advertising inquiry"),
        ],
        { background: sand, maxWidth: 860, align: "center", padding: 45, radius: 12 },
      ),
    ]),
  ],
  false,
);
const privacyTopics = [
  [
    "What we save",
    "When you subscribe, we save your email address. If you write to us, we keep your message so we can reply.",
  ],
  [
    "Why we need it",
    "To send the newsletter you asked for, reply to your questions, and understand which stories readers find useful.",
  ],
  [
    "Who helps us",
    "A few services help us send emails and run our website. They only get the information needed to do that job.",
  ],
  [
    "Cookies",
    "Cookies are small files your browser saves. We use essential cookies to make the website work.",
  ],
  [
    "How long we keep it",
    "We keep your email address while you are subscribed. You can leave whenever you like.",
  ],
  [
    "What you can ask for",
    "You can ask to see, correct, or delete your details. Use our contact page to get in touch.",
  ],
  [
    "When this page changes",
    "If we change something important, we will update this page and let readers know.",
  ],
];
const termsTopics = [
  [
    "The basics",
    "When you use our website or get our emails, you agree to these terms. If they do not work for you, please stop using Journia.",
  ],
  [
    "Your subscription",
    "Our newsletter is free. Sign up with your own email address. You can unsubscribe with one click at the bottom of every issue.",
  ],
  [
    "Our words and photos",
    "Everything on Journia belongs to us or the people who made it. Share a link to any story, or quote a few lines and mention Journia. Ask before using more.",
  ],
  [
    "Please be fair",
    "Do not send spam, try to break the website, or post hurtful comments. We may block people who do.",
  ],
  [
    "Ads and other websites",
    "Ads in our issues are always marked. We link to other websites, but we do not control them. Read their terms if you use them.",
  ],
  [
    "What we cannot promise",
    "We do our best, but cannot promise that everything is always correct or online. Our stories are not professional advice.",
  ],
  [
    "When these terms change",
    "We may update this page from time to time. The date above shows the latest change.",
  ],
];
function policy(id: string, name: string, tagline: string, topics: string[][]) {
  return page(
    id,
    name,
    "/" + id,
    [
      intro(id + "-hero", name, tagline, false),
      section(id + "-content", name + " details", [
        menu(id + "-tabs", [
          { label: "Privacy Policy", href: "/privacy", pageId: "privacy" },
          { label: "Terms & Conditions", href: "/terms", pageId: "terms" },
        ]),
        cards(
          id + "-summary",
          id === "privacy"
            ? [
                ["We save little", "Just what we need to send your newsletter."],
                ["We keep it safe", "Your information stays private."],
                ["You choose", "Leave or ask for your details anytime."],
              ]
            : [
                ["Free to read", "Read and subscribe without paying."],
                ["Happy to be shared", "Send our stories to friends."],
                ["Always honest", "If we make a mistake, we fix it."],
              ],
          sand,
        ),
        ...topics.map(([title, detail], i) =>
          group(
            id + "-topic-" + i,
            title,
            [
              heading(
                id + "-title-" + i,
                i + 1 + ". " + title,
                { fontSize: 26, minFontSize: 23 },
                "h3",
              ),
              text(id + "-detail-" + i, detail),
            ],
            {
              ...grid(),
              borderBottomWidth: 1,
              borderColor: "#E6E5DE",
              paddingTop: 22,
              paddingBottom: 28,
            },
          ),
        ),
      ]),
    ],
    false,
  );
}
const privacy = policy(
  "privacy",
  "Privacy Policy",
  "What we save, why we save it, and how you stay in control.",
  privacyTopics,
);
const terms = policy(
  "terms",
  "Terms & Conditions",
  "A few fair rules for reading, sharing, and using Journia.",
  termsTopics,
);
const contact = page(
  "contact",
  "Contact",
  "/contact",
  [
    intro(
      "contact-hero",
      "A good story starts\nwith a hello.",
      "A question, an idea, or something you would like us to read? Get in touch.",
      false,
    ),
    section("contact-form", "Write to Journia", [inquiry("contact-inquiry", "Contact form")], {
      maxWidth: 900,
    }),
  ],
  false,
);
const article = page("article", "Article", "/articles", [
  section(
    "article-hero",
    "Article introduction",
    [
      block("ArticleCover", "article-cover", "Article cover", {
        position: "absolute", top: "0px", left: "0px",
        widthMode: "Fill", heightMode: "Fill", opacity: 38, radius: 14,
      }),
      block("ArticleTitle", "article-title", "Article title", {
        color: "#FFFFFF",
        align: "center",
        fontSize: 64,
        minFontSize: 35,
        maxWidth: 800,
        zIndex: 1,
      }),
      block("ArticleMeta", "article-meta", "Article author and date", {
        color: "#D5E0E7",
        align: "center",
        fontSize: 14,
        zIndex: 1,
      }),
    ],
    { ...dark, minHeight: 410, alignItems: "center", verticalAlign: "middle", radius: 14, clip: true },
  ),
  section(
    "article-body",
    "Article body",
    [
      heading("article-brand", "Journia", { ...dark, align: "center", padding: 40, radius: 10 }),
      block(
        "ArticleShare",
        "article-share",
        "Share article",
        {},
        { showX: true, showLinkedIn: true, showFacebook: false },
      ),
      block("ArticleBody", "article-copy", "Article content", {}, { layout: "standard" }),
    ],
    { maxWidth: 840 },
  ),
  section("related", "Read next", [
    heading("related-heading", "Read next"),
    posts("related-posts", "image-reveal", 3, {
      query: { source: "related", count: 3, order: "newest", category: "", ids: [] },
    }),
  ]),
]);
const pages = [home, newsletter, about, advertise, contact, privacy, terms];
export const journiaTemplate: WebsiteTemplate = {
  id: "journia",
  version: 1,
  name: "Journia",
  tone: "navy",
  description:
    "Template 8. A thoughtful editorial website with a navy masthead, warm paper, and a newsletter library.",
  previewHref: "/templates/journia",
  pages,
  parts: { header, footer },
  articleTemplate: article.data,
  layouts: [
    { id: "blank", name: "Blank page", data: page("blank", "Blank page", "/", [], false).data },
    ...pages.map(({ id, name, data }) => ({ id, name, data })),
  ],
  presets: [],
  sections: [
    {
      id: "hero",
      name: "Journia signup hero",
      category: "Heroes",
      description: "A centered title, short introduction, and signup form.",
      preview: a.architecture,
      blocks: [homeHero],
    },
    {
      id: "benefits",
      name: "What you will get",
      category: "About",
      description: "Three image-led reader benefits.",
      preview: a.independent,
      blocks: [benefits],
    },
    {
      id: "signup",
      name: "Good stories signup",
      category: "CTA",
      description: "Newsletter signup and an architectural photo.",
      preview: a.architecture,
      blocks: [signupSection],
    },
  ],
  assets: Object.entries(a).map(([id, src]) => ({ id, src, name: id })),
  blockDefaults: { Posts: { dataSource: "shared-demo", layout: "image-reveal" } },
};
