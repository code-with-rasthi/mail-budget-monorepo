import type { ComponentData } from "@puckeditor/core";
import { defaultFormTheme, defaultProcess, type FormField, type ProcessStep } from "../../builder-model.ts";
import { defaultCarousel } from "../../model.ts";
import { defaultTestimonialTheme } from "../../testimonials-model.ts";
import { asset, block, button, copy, grid, group, heading, hero, ink, intro, mist, page, panel, photo, section, teal, white } from "./blocks.ts";

const note = (id: string, title: string, text: string) => group(id, title, [
  heading(`${id}-title`, title, { fontSize: 22, minFontSize: 20, letterSpacing: -.5, align: "left" }, "h3"),
  copy(`${id}-copy`, text, { fontSize: 15 }),
], { gap: 8 });

const team = [
  ["The Editor", "Picks the stories and keeps them short.", "editor"],
  ["The Writer", "Asks questions and finds the details.", "writer"],
  ["The Researcher", "Checks the numbers and what they mean.", "researcher"],
  ["The Host", "Makes each morning feel a little more human.", "host"],
] as const;

export const about = page("about", "About", "/about", [
  hero("about", "Meet The Daily Edit", "A small team that believes one good email can make your morning better."),
  panel("about", "About The Daily Edit", [
    section("origin", "How it all began", [heading("origin-title", "How it all began"),
      group("our-story", "The first issue", [
        photo("our-story-photo", asset("about-story.jpg"), "A reader with glasses looks at a phone", { cssClass: "daily-story-image" }, "eager"),
        copy("our-story-copy", "Our inboxes were full of long emails that nobody had time to read. So we wrote a short one for our friends, about work, money and new ideas. They passed it on. Today it is still the same thing: one good email you can finish before your first meeting.",
          { fontSize: 24, lineHeight: 1.35, color: ink }),
      ], { ...grid(2), cssClass: "daily-story", gap: 32 }),
    ]),
    section("team", "The people who write it", [intro("team", "The people who write it", "A small team behind every edition."),
      group("team-grid", "Sample editorial team", team.map(([name, role, image], index) => group(`team-${index}`, name, [
        photo(`team-photo-${index}`, asset(`${image}.jpg`), `Sample portrait for ${name.toLowerCase()}`),
        note(`team-note-${index}`, name, role),
      ], { gap: 12 })), { ...grid(4, 2), cssClass: "daily-team", gap: 24 }),
    ]),
  ]),
]);

const servicesSteps: ProcessStep[] = [
  { title: "Share your idea", description: "Tell us who you want to reach and what you want to say. A few rough notes are plenty to begin with.", icon: "message" },
  { title: "Read a first draft", description: "You see a real draft within a week. Mark it up and ask questions, and we’ll keep going until you’re happy with it.", icon: "design" },
  { title: "Publish with ease", description: "We send you the final words in the format you need. If something changes after launch, drop us a line.", icon: "launch" },
];
const advertisingSteps: ProcessStep[] = [
  { title: "Send a note", description: "Tell us what you make and who you would like to meet.", icon: "message" },
  { title: "Choose your spot", description: "We suggest the option that fits your goal and budget.", icon: "design" },
  { title: "See it go live", description: "We write it with you, you approve it, and it lands in an upcoming issue.", icon: "launch" },
];

function timeline(id: string, title: string, steps: ProcessStep[], subtitle = "") {
  return section(`${id}-timeline`, title, [intro(`${id}-steps`, title, subtitle),
    group(`${id}-wave-wrap`, "Editable steps and connector", [
      photo(`${id}-wave`, asset(`${id}-wave.svg`), "", { cssClass: "daily-wave", position: "absolute", radius: 0 }),
      block("ProcessSteps", `${id}-steps-widget`, title, { cssClass: `daily-process daily-process-${id}` }, {
        steps, options: { ...defaultProcess, lineWidth: 0, iconColor: teal, markerSize: 52 },
      }),
    ]),
  ]);
}

const serviceCard = (id: string, title: string, description: string, decoration: ComponentData, cssClass = "") =>
  group(`service-${id}`, title, [decoration, note(`service-${id}-note`, title, description)], {
    background: mist, cssClass: `daily-service-card ${cssClass}`, radius: 12, padding: 22, gap: 24, justifyContent: "space-between",
  });
const sampleSlip = (id: string, text: string) => copy(id, text, {
  background: white, color: ink, align: "center", radius: 8, padding: 14, fontSize: 14,
});
const inquiryFields: FormField[] = [
  { id: "name", type: "text", label: "Your name", placeholder: "First and last name", required: true, width: "full", options: [] },
  { id: "email", type: "email", label: "Your email", placeholder: "Your email", required: true, width: "full", options: [] },
  { id: "topic", type: "select", label: "What should we write?", placeholder: "Choose a topic", required: true, width: "full",
    options: ["A company newsletter", "Website copy", "Welcome emails", "Articles, guides or social posts", "An advertising inquiry"] },
  { id: "message", type: "textarea", label: "Tell us about it", placeholder: "Tell us what you have in mind…", required: true, width: "full", options: [] },
];

export const services = page("services", "Services", "/services", [
  hero("services", "Writing help for busy teams", "Clear words for the things you make, from a short email to a full page."),
  panel("services", "Writing services", [
    section("writing", "What we can write", [intro("writing", "What we can write", "Pick one piece or hand us the whole lot. You get clear, friendly words that sound just like you."),
      group("services-grid", "Writing options", [
        serviceCard("company", "Company newsletters", "A regular email your customers look forward to, planned, written and ready to send.",
          photo("service-phone", asset("service-newsletter.jpg"), "A newsletter issue displayed on a phone"), "daily-service-feature"),
        group("services-secondary", "Other writing options", [
          serviceCard("website", "Website copy", "Clear pages that explain what you do and help visitors take the next step.", sampleSlip("service-tone", "Written in your own voice · Easy to read")),
          serviceCard("welcome", "Welcome emails", "A short, friendly series that greets new readers and shows them where to start.", sampleSlip("service-welcome-sample", "Why the shorter work week keeps working")),
          serviceCard("articles", "Articles, guides and social posts", "One good story, shaped for your blog, your inbox and your social pages.",
            photo("service-article-image", asset("service-articles.jpg"), "An example article with a warehouse photo"), "daily-service-wide"),
        ], { ...grid(2), gap: 20 }),
      ], { ...grid(2), cssClass: "daily-services-grid daily-story", gap: 20 }),
    ]),
    timeline("services", "Three easy steps", servicesSteps, "No long forms and no confusing calls. Just a simple path from your first idea to a finished page."),
    section("why-work", "Why work with us?", [group("why-work-card", "Why work with us?", [
      heading("why-title", "Why work with us?", { fontSize: 38 }),
      copy("why-copy", "We write a newsletter every weekday, so we know what people open, read and share. Every email, page and report we make is short, useful and easy to finish, whatever you want to talk about.",
        { align: "center", color: ink, fontSize: 26, maxWidth: 860 }),
    ], { background: mist, gap: 25, padding: 52, responsive: { mobile: { padding: 24 } } })]),
    section("contact", "Writing inquiry", [intro("inquiry", "Have something worth saying?", "Tell us a little about it and we’ll reply with ideas, dates and a clear price."),
      block("Form", "inquiry-form", "Writing inquiry form", { maxWidth: 520, align: "center" }, {
        layout: "stacked", fields: inquiryFields, submitLabel: "Get a free idea", font: "Inter",
        theme: { ...defaultFormTheme, buttonBackground: ink, buttonHover: teal, buttonRadius: 100, borderColor: "#D8DEDF" },
      }),
    ], { paddingBottom: 120 }),
  ]),
]);

const placements = [
  ["Lead story sponsor", "Your logo, message and link at the very top, where every reader starts."],
  ["One-line mention", "A quick line and a link in Quick Reads. Great for a first try or a small budget."],
  ["Product feature", "A short, honest write-up of what you make and who it helps, marked as an ad."],
  ["Something special", "A guide, a giveaway or a whole series. Bring us the idea and we’ll plan it together."],
] as const;
const questions = [
  ["What does it cost?", "It depends on the spot and how many issues you book. Tell us your goal and budget, and we’ll send one clear price."],
  ["Who will read my ad?", "Small business owners, team leads, designers, makers and freelancers read our newsletter."],
  ["Where will it appear?", "Lead sponsors go at the top. Product features run between stories and one-line mentions go in Quick Reads."],
  ["Who writes the ad?", "We can write it, you can write it, or we can do it together. You see the final version before it runs."],
  ["Can I start small?", "Yes. Pick a short mention to try it out, or book a few issues if you want more time."],
  ["How soon can I start?", "Send us a note and we’ll find an available date that works for you."],
] as const;

export const advertise = page("advertise", "Advertise", "/advertise", [
  hero("advertise", "Be part of the morning", "Reach people who make things, lead teams and want to make their work a little better.",
    button("advertise-hero-cta", "See the options", "#placements", undefined, {}, true)),
  panel("advertise", "Advertising", [
    section("audience", "Who reads us", [heading("audience-title", "Who reads us"),
      group("audience-image-panel", "Reader portrait and introduction", [
        photo("audience-photo", asset("audience.jpg"), "A reader wearing headphones at a laptop", { cssClass: "daily-audience-photo", position: "absolute" }, "eager"),
        group("audience-copy", "Meet the readers", [
          copy("audience-intro", "Our readers run small companies, lead teams and build things. They want useful ideas for work, and they only have a few minutes to find them.", { fontSize: 23, color: ink }),
          copy("audience-roles", "Owners · Managers · Makers · Freelancers · Students", { fontSize: 13 }),
        ], { maxWidth: 425, minHeight: 260, background: white, radius: 12, padding: 27, gap: 50, cssClass: "daily-audience-copy" }),
      ], { cssClass: "daily-audience", background: mist, radius: 12, padding: 34, minHeight: 500, verticalAlign: "middle",
        responsive: { mobile: { padding: 18, minHeight: 320 } } }),
    ]),
    section("placements", "Four ways to be seen", [intro("placements", "Four ways to be seen", "Every option is clearly marked and written to be read."),
      group("placement-grid", "Sponsorship formats", [
        photo("placement-image", asset("partners.jpg"), "Two partners shake hands", { cssClass: "daily-partner-image" }),
        group("placement-options", "Advertising choices", placements.map(([title, description], index) =>
          group(`placement-${index}`, title, [note(`placement-note-${index}`, title, description)],
            { background: mist, padding: 19, radius: 12, minHeight: 166, verticalAlign: "bottom" })), { ...grid(2, 2), gap: 18 }),
      ], { ...grid(2), cssClass: "daily-placements", gap: 24 }),
    ]),
    timeline("advertise", "How to get started", advertisingSteps),
    section("partners", "Kind words from partners", [group("partner-panel", "Partner quotes", [
      intro("partners", "Kind words from partners", "A sample quote. Swap in one from your own sponsor."),
      block("Testimonials", "testimonials", "Partner testimonials", {}, {
        theme: { ...defaultTestimonialTheme, background: "transparent", quoteColor: ink, showQuoteMark: false },
        settings: { ...defaultCarousel, visible: 1, mobileVisible: 1, arrowPlacement: "split" },
        items: [{ name: "Northpost", role: "Sample sponsor", image: "", logo: "",
          quote: "We expected a few clicks and got real conversations. People had read the whole thing, and they came to us with good questions." }],
      }),
    ], { background: mist, padding: 42, gap: 22, responsive: { mobile: { padding: 16 } } })]),
    section("faq", "Good to know", [heading("faq-title", "Good to know"),
      ...questions.map(([title, answer], index) => group(`faq-${index}`, title, [
        heading(`faq-title-${index}`, title, { fontSize: 20, minFontSize: 18, letterSpacing: -.4, align: "left" }, "h3"),
        copy(`faq-copy-${index}`, answer),
      ], { ...grid(2), gap: 12 })),
    ]),
    section("book", "Book a spot", [group("booking-card", "Say good morning to new customers", [
      photo("book-art", asset("paper-plane.svg"), "", { cssClass: "daily-cta-art", position: "absolute" }),
      heading("book-title", "Say good morning to new customers", { align: "left", color: white, maxWidth: 650, fontSize: 46 }),
      copy("book-copy", "Tell us what you make, and we’ll reply within two working days with an idea and a price.",
        { color: white, maxWidth: 545, fontSize: 19 }),
      button("book-cta", "Book your spot", "/services#contact", "services", { align: "left", color: ink, marginTop: 26 }),
    ], { cssClass: "daily-cta", backgroundType: "gradient", background: ink, gradientTo: "#3C5357", gradientAngle: 120,
      padding: 54, gap: 16, radius: 24, responsive: { mobile: { padding: 24 } } })]),
  ]),
]);
