import { cards, grid, group, heading, intro, page, sand, section, text } from "./blocks.ts";
import { menu } from "./parts.ts";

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
      intro(id + "-hero", name, tagline),
      section(id + "-content", name + " details", [
        menu(id + "-tabs", [
          { label: "Privacy Policy", href: "/privacy", pageId: "privacy" },
          { label: "Terms & Conditions", href: "/terms", pageId: "terms" },
        ], undefined, "horizontal", "journia-policy-nav"),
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
              cssClass: "journia-policy-row",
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
export const privacy = policy(
  "privacy",
  "Privacy Policy",
  "What we save, why we save it, and how you stay in control.",
  privacyTopics,
);
export const terms = policy(
  "terms",
  "Terms & Conditions",
  "A few fair rules for reading, sharing, and using Journia.",
  termsTopics,
);
