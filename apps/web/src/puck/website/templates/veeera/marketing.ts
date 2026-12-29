import { defaultFormTheme, type FormField } from "../../builder-model.ts";
import { assets, band, block, blue, cards, gradient, grid, group, h3, hero, intro, link, navy, page, pale, photo, rich, text, title, white } from "./blocks.ts";

const story = band("about-story", "Our story", [group("about-story-row", "Our story", [
  photo("team-table", assets.table, "Colleagues taking notes around a shared wooden table", "square"),
  group("about-story-copy", "Our story", [
    title("about-story-title", "It started with\none shared table."),
    text("about-origin", "Veeera began with a few friends who kept sending each other articles. We noticed that the best ones had something in common. They were calm, clear, and stayed with us all day.", { fontSize: 18 }),
    text("about-today", "So we started writing our own. We still meet around one table, and we still ask the same question before we publish: would you send this to a friend?", { fontSize: 18 }),
    link("about-issue", "Read the latest issue", "/newsletter", "newsletter"),
  ]),
], { ...grid(2, 72), alignItems: "center" })]);

const people = [
  ["The Editor", "Chooses the stories and keeps every issue calm.", assets.editor, "Editor in a navy jacket beside a plant"],
  ["The Reporter", "Makes the calls and asks one more question.", assets.reporter, "Reporter smiling in a light shirt"],
  ["The Designer", "Finds the photos and gives each page some air.", assets.designer, "Designer with long brown hair"],
  ["The Fact Checker", "Reads everything twice before you read it once.", assets.checker, "Fact checker in a gray collared shirt"],
];

const steps = [
  ["We read all week", "Long reports, small local papers and letters from readers."],
  ["We pick only a few", "If a story does not surprise us or help you, it stays out."],
  ["We write it simply", "One writer, one editor and one person who has never heard of the topic."],
  ["We send it early", "It lands in your inbox in the morning, and takes about six minutes."],
];

export const about = page("about", "About", "/about", [
  hero("about", "A small publication\nfor curious people.", "We look for good stories, tell them clearly, and send them early."),
  story,
  band("values", "What we believe", [
    intro("values-intro", "What we believe.", "Three simple rules guide every story we choose."),
    cards("values-cards", [
      ["◉", "Look closer", "The best story is often right next to the one everybody is already talking about."],
      ["T", "Keep it clear", "Plain words, short sentences, and nothing you need to read twice."],
      ["✓", "Get it right", "We check facts before we publish, and we say so when we get something wrong."],
    ]),
    photo("about-window", assets.window, "A woman reads at an open window near a ginger cat", "wide"),
  ], { paddingTop: 18, paddingBottom: 26 }),
  band("people", "The team", [
    intro("people-intro", "Meet the people behind it.", "A small team that reads a lot, so you can read a little."),
    group("people-grid", "Team portraits", people.map(([name, desc, src, alt], i) => group("person-" + i, name, [
      photo("person-image-" + i, src, alt, "portrait"), h3("person-role-" + i, name, { fontSize: 22 }),
      text("person-detail-" + i, desc),
    ], { gap: 10 })), { ...grid(4, 24, 2), columnsMobile: 2 }),
  ]),
  band("issue-process", "How an issue comes together", [
    title("issue-process-title", "How an issue comes together.", { color: white }),
    group("issue-rows", "Editorial process", steps.map(([name, desc], i) => group("issue-step-" + i, name, [
      text("issue-number-" + i, String(i + 1), { color: "#9BBBED" }),
      h3("issue-step-title-" + i, name, { color: white }),
      text("issue-step-description-" + i, desc, { color: "#C0CBDA" }),
    ], { ...grid(3), cssClass: "veeera-process-row", borderBottomWidth: 1, borderColor: "#263549", paddingTop: 22, paddingBottom: 22 }),), { gap: 0 }),
  ], { background: navy }),
], true);

const options = [
  ["Quick note", "One friendly line that is easy to try.", "One sentence and a link", "Placed in Quick notes", "Good for a first test"],
  ["Main sponsor", "The first name readers see that day.", "Your logo, photo and message", "Placed right under the welcome", "Only one sponsor per issue"],
  ["Full story", "A useful story about what you make.", "Written together with our editor", "Its own section in the issue", "Stays on our website afterwards"],
];
const list = (id: string, items: string[], color?: string) => rich(id,
  "<ul>" + items.map(item => "<li>" + item + "</li>").join("") + "</ul>",
  { cssClass: "veeera-ad-copy", fontSize: 15, ...(color ? { color } : {}) });
const field = (id: string, label: string, placeholder: string, type: FormField["type"] = "text", width: FormField["width"] = "full"): FormField =>
  ({ id, label, placeholder, type, width, required: id !== "company", options: [] });
const fields: FormField[] = [
  field("name", "Your name", "First and last name", "text", "half"),
  field("email", "Email", "you@example.com", "email", "half"),
  field("company", "Company", "Company name"),
  { ...field("spot", "Which spot do you like?", "Choose a spot", "select"), options: options.map(([name]) => name) },
  field("message", "Tell us more", "What do you make, and when would you like to start?", "textarea"),
];

export const advertise = page("advertise", "Advertise", "/advertise", [
  hero("ad", "Meet readers who\nread to the end.", "Put your brand next to stories people look forward to every morning.", [
    group("ad-actions", "Advertising actions", [
      link("ad-book", "Book a spot", "#contact", undefined, { background: white, borderColor: white }),
      link("ad-options", "See the options", "#options", undefined, { color: white, borderColor: "#CCD4DF" }),
    ], { direction: "Horizontal", widthMode: "Hug", align: "center", gap: 12, responsive: { mobile: { direction: "Horizontal" } } }),
  ]),
  band("ad-audience", "Audience", [group("ad-audience-row", "Audience", [
    group("ad-audience-copy", "Who reads Veeera", [
      title("ad-audience-title", "Who reads Veeera?"),
      text("ad-audience-description", "People who like good ideas, and like to take their time with them."),
      rich("ad-audience-list", "<p><strong>Makers</strong>　 Designers, writers and people with a side project</p><p><strong>Business owners</strong>　 Running something small and doing it with care</p><p><strong>Lifelong learners</strong>　 Always halfway through a book or a course</p>"),
    ]),
    photo("ad-reader", assets.reader, "A reader checks his phone in a blue kitchen", "square"),
  ], { ...grid(2, 72), alignItems: "center" })]),
  band("ad-pricing", "Advertising options", [
    intro("ad-options-intro", "Pick the spot that fits.", "Every ad is clearly marked, so readers always know who is speaking."),
    group("ad-packages", "Advertising packages", options.map(([name, desc, ...features], i) => group("ad-package-" + i, name, [
      h3("package-title-" + i, name, i === 1 ? { color: white } : {}),
      text("package-detail-" + i, desc, i === 1 ? { color: "#C0CBDA" } : {}),
      list("package-features-" + i, features, i === 1 ? white : undefined),
      link("package-link-" + i, "Ask for a price", "#contact", undefined, { widthMode: "Fill", align: "center", ...(i === 1 ? { background: white, borderColor: white } : {}) }),
    ], { padding: 34, borderWidth: 1, borderColor: "#CCD4DF", radius: 16, ...(i === 1 ? gradient : { background: white }) })), grid(3)),
  ], { background: pale }, "options"),
  band("ad-preview", "Sponsored story example", [group("ad-preview-row", "Sponsored story example", [
    group("ad-preview-card", "Example sponsorship", [
      text("ad-preview-intro", "Good morning. This week is about looking twice."),
      group("ad-preview-sponsored", "Sponsored example", [
        text("ad-sponsored-label", "Sponsored", { color: blue }),
        photo("ad-sponsor-photo", assets.sponsor, "A city street lit by lamps at dusk", "wide", { radius: 7 }),
        h3("ad-sponsor-heading", "Your headline goes here"),
        text("ad-sponsor-copy", "Two or three short lines about what you make and why our readers will like it."),
      ], { background: white, padding: 22, borderWidth: 1, borderColor: blue, radius: 10, gap: 12 }),
    ], { background: "#EBF1FA", padding: 36, radius: 16 }),
    group("ad-placement", "Ad placement", [
      title("ad-placement-title", "Your ad fits right in."),
      text("ad-placement-copy", "It uses the same calm layout as our stories. No blinking banners and no pop-ups. Just your photo, your words and one clear link."),
      list("ad-placement-list", ["We can write the text for you", "You approve everything before it goes out", "You get a short report a week later"]),
    ]),
  ], { ...grid(2, 72), alignItems: "center" })]),
  band("ad-steps", "How to advertise", [
    title("ad-steps-title", "Three steps to your first ad.", { color: white }),
    group("ad-steps-row", "Advertising steps", [
      ["Say hello", "Tell us what you make and who you want to reach. A few lines are enough."],
      ["Choose a day", "We send you open dates and one clear price for the spot you like."],
      ["Go live", "You approve the final version, and we send it out the next free morning."],
    ].map(([name, desc], i) => group("ad-step-" + i, name, [
      text("ad-step-number-" + i, String(i + 1), { color: white, background: "#1E2938", radius: 99, padding: 12, align: "center", widthMode: "Fixed", width: 48 }),
      h3("ad-step-title-" + i, name, { color: white }), text("ad-step-copy-" + i, desc, { color: "#C0CBDA" }),
    ])), grid(3, 42)),
  ], { background: navy }),
  band("ad-contact", "Contact and advertising inquiry", [group("contact-row", "Contact and inquiry", [
    group("ad-contact-copy", "Contact information", [
      title("ad-contact-title", "Ready when you are."),
      text("ad-contact-intro", "Send a few details. We reply in two working days.", { fontSize: 18 }),
      rich("ad-faq", "<p><strong>Can I start with just one issue?</strong></p><p>Yes. Most partners try one issue first and decide after that.</p><p><strong>Do you accept every ad?</strong></p><p>No. We only say yes to products we would happily tell a friend about.</p><p><strong>Can you write my ad?</strong></p><p>Of course. Send us the basics and our editor will write a first version.</p>"),
    ]),
    block("Form", "ad-form", "Advertising request", { background: pale, radius: 16, padding: 36, responsive: { mobile: { padding: 20 } } }, {
      fields, layout: "two-column", submitLabel: "Send request",
      theme: { ...defaultFormTheme, labelColor: "#071824", labelSize: 14, inputHeight: 54,
        buttonBackground: blue, buttonWidth: "full", buttonSize: 16, radius: 10 },
    }),
  ], grid(2, 46))], {}, "contact"),
]);
