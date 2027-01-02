import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { avenueNewsletterTemplate } from "./avenue-newsletter.ts";
import { defaultNewsletterTemplates } from "./template-defaults.ts";
import { newArticleRecord } from "./fixtures.ts";
import { defaultBodyStyle } from "./model.ts";
import {
  documentBlocks, findSampleContent, findWebsiteSampleContent, normalizePhrase, publishWarning, sendWarning,
} from "./sample-content.ts";
import {
  SAMPLE_IMAGES, SAMPLE_LABELS, SAMPLE_NAMES, SAMPLE_PHRASES, SAMPLE_PROFILES, SAMPLE_TITLES,
  SAMPLE_WEBSITE_IMAGES, SAMPLE_WEBSITE_PHRASES,
} from "./sample-phrases.ts";
import { blankNewsletterDesign } from "./templates.ts";
import { defaultEmailMasthead } from "../puck/newsletter/masthead.ts";
import { setPostHeaderVisible } from "../puck/newsletter/post-sections.ts";
import { prepareArticleEmail } from "./email-template.ts";
import { FIRST_NAME_PLACEHOLDER } from "../puck/shared/first-name.ts";

// Section labels and lines that are fine to send exactly as the template has them.
const READY = new Set([
  "Good morning.", "Key points", "Lead", "Briefly", "Partner", "Seen", "Using", "Before you go",
  "(01)", "(02)", "(03)", "(04)", "(05)", "(06)", "01", "02", "03", "04", "05", "• • •",
  "A THOUGHT TO KEEP", "In today’s brief:", "WORKPLACE", "PARTNER FEATURE", "TECHNOLOGY",
  "READER TIP OF THE WEEK", "Quick Hits", "Trending tools", "Everything else today",
  "Highlights from the week", "What to look for:", "What we saw:", "What caught our eye:",
  "In pictures", "Read, watch, listen", "Overheard", "IN BRIEF", "IN PICTURES",
  "READ, WATCH, LISTEN", "READ", "WATCH", "LISTEN", "Read the full story", "Reply with your answer", "Powered by", "Publinn",
  "You get this email because you subscribed.", "You’re receiving this letter because you subscribed.",
  "You are receiving this email because you subscribed.",
  "You’re receiving this because you subscribed to this newsletter.",
  "Work", "Technology", "By the numbers", "Transport", "Design", "Quick Reads",
]);

const block = (type, props) => ({ type, props: { id: "mine", name: "Text", style: { ...defaultBodyStyle }, ...props } });
const post = (content, patch = {}) => ({
  ...newArticleRecord("post", "2026-12-23").draft,
  title: "Our spring garden notes", image: "",
  body: { root: { props: {} }, content },
  ...patch,
});
const both = { web: true, email: true };
const texts = (article, channels = both) => findSampleContent(article, channels).map(({ label, text }) => [label, text]);

for (const template of defaultNewsletterTemplates) {
  test(`${template.name}: every text and image it comes with is known`, () => {
    const phrases = new Set(SAMPLE_PHRASES);
    const labels = new Set(SAMPLE_LABELS.map((pair) => pair.join("\n")));
    const known = (name, text) => READY.has(text) || phrases.has(text) || labels.has(name + "\n" + text);
    const { subject, preheader, articleHeaderImage } = template.email.root.props;
    const missing = [subject, preheader].filter((text) => text && !SAMPLE_TITLES.includes(text));
    if (articleHeaderImage) {
      if (!SAMPLE_IMAGES.includes(articleHeaderImage.src)) missing.push(articleHeaderImage.src);
      if (!phrases.has(articleHeaderImage.alt)) missing.push(articleHeaderImage.alt);
    }
    for (const item of [...documentBlocks(template.body.content), ...documentBlocks(template.email.content)]) {
      missing.push(...item.phrases.filter((text) => !known(item.name, text)));
      missing.push(...item.images.flatMap(({ src, alt }) => [
        ...(SAMPLE_IMAGES.includes(src) ? [] : [src]), ...(known(item.name, normalizePhrase(alt)) ? [] : [alt]),
      ]));
      missing.push(...Object.values(item.profiles).filter((url) => !SAMPLE_PROFILES.includes(url)));
    }
    assert.deepEqual(missing, [], "Add new sample text to sample-phrases.ts, or to READY if it can be sent as it is.");
  });

  test(`${template.name}: an untouched post warns about its body, footer and brand`, () => {
    const article = post(template.body.content, { emailTemplate: template.email });
    const items = findSampleContent(article, both);
    assert.deepEqual([...new Set(items.map(({ area }) => area))], ["Email header", "Post body", "Email footer"]);
    assert.ok(items.some(({ target }) => /^layout:.*-(banner|wordmark)$/.test(target)));
    assert.ok(items.some(({ label, text }) => label.startsWith("Social links") && text === "Instagram, LinkedIn, Facebook"));
    // Every item leads to something that exists in the post.
    const ids = new Set([...documentBlocks(article.body.content), ...documentBlocks(template.email.content)].map(({ id }) => id));
    for (const { target } of items) assert.ok(target === "banner" || ids.has(target.slice(target.indexOf(":") + 1)), target);
    // Website-only posts show the same body, but no email layout.
    assert.deepEqual([...new Set(findSampleContent(article, { web: true, email: false }).map(({ area }) => area))], ["Post body"]);
  });

  test(`${template.name}: nothing is reported once its samples are replaced`, () => {
    const design = structuredClone(template);
    const edit = (nodes) => nodes.forEach(({ type, props }) => {
      if (typeof props.html === "string" && !READY.has(normalizePhrase(props.html))) props.html = "<p>Words of my own.</p>";
      if (type === "BodyButton" && !READY.has(props.label)) props.label = "I loved it";
      if (type === "EmailText" && !props.text.includes("Publinn")) props.text = "Garden Notes";
      if (props.src) Object.assign(props, { src: "https://images.example.org/mine.jpg", alt: "My garden" });
      if (type === "EmailImage") props.style.alt = "My garden";
      if (props.profiles) props.profiles = { instagram: "https://www.instagram.com/gardennotes" };
      for (const slot of ["left", "right", "third", "fourth", "content", "social"]) if (props[slot]) edit(props[slot]);
    });
    edit(design.body.content);
    edit(design.email.content);
    if (design.email.root.props.articleHeaderImage)
      design.email.root.props.articleHeaderImage = { src: "https://images.example.org/banner.png", alt: "Garden Notes" };
    assert.deepEqual(texts(post(design.body.content, { emailTemplate: design.email })), []);
  });
}

test("posts from older template versions are recognised, whatever markup the editor saved", () => {
  const article = post([
    block("BodyText", {
      id: "opening", name: "Issue introduction",
      html: "<p><strong>Good morning, and welcome to the 2,140 people who joined us this week.</strong><br>I wrote this line.</p>",
    }),
    block("BodyList", {
      id: "tools", name: "Trending tools list",
      html: "<ul><li><p><strong>Budgetly</strong> – tracks team spending in one shared sheet</p></li><li><p>My own tool</p></li></ul>",
    }),
    block("BodyText", { id: "pine", html: "<p>Paper &amp; Pine makes notebooks from recycled paper, bound by hand in small&nbsp;batches. They sit flat on the table while you write.</p>" }),
    block("BodyHeading", { id: "title", name: "Small teams are beating big ones", html: "✱  Small teams are beating big ones" }),
    block("BodyText", { id: "sign", name: "Signature", html: "Daniel and the Avenue team" }),
  ], {
    emailTemplate: {
      root: { props: {
        subject: "", preheader: "", articleHeader: { cover: true },
        articleHeaderImage: { src: "https://cdn.example.org/mine.png", alt: "Logoipsum. Powered by Mailbudget." },
      } },
      content: [
        { type: "EmailHeader", props: { id: "header", name: "Email header", text: "" } },
        { type: "EmailArticleBody", props: { id: "body", name: "Body" } },
        { type: "EmailFooter", props: {
          id: "footer", name: "Logoipsum footer",
          text: "You’re receiving this because you subscribed to this newsletter.\n© Logoipsum. All rights reserved.",
        } },
      ],
    },
  });
  assert.deepEqual(texts(article), [
    ["Banner image description", "Logoipsum. Powered by Mailbudget."],
    ["Text", "Good morning, and welcome to the 2,140 people who joined us this week."],
    ["Text", "Budgetly – tracks team spending in one shared sheet"],
    ["Text", "Paper & Pine makes notebooks from recycled paper, bound by hand in small batches. They sit flat on the table while you write."],
    ["Text", "Small teams are beating big ones"],
    ["Text", "Daniel and the Avenue team"],
    ["Text", "© Logoipsum. All rights reserved."],
  ]);
});

test("a writer's own words are never reported, even when they resemble a sample", () => {
  assert.deepEqual(texts(post([
    block("BodyText", { html: "<p>A new study of 1,200 companies found that small teams ship more.</p><p>FINE</p><p>Your name</p>" }),
    block("BodyText", { html: "<p>Until next Sunday,</p><p>See you next Friday,</p>" }),
    block("BodyHeading", { name: "Heading", html: "A new way forward" }),
    block("BodyText", { html: '<p>Write to us@example.com or see <a href="https://notexample.com/story">this</a> and <a href="https://example.com.au">that</a>.</p>' }),
    block("BodyButton", { label: "Read the full story", href: "" }),
    block("BodyImage", { src: "https://images.example.org/ocean.png", alt: "The ocean" }),
  ], { title: "An untitled post", excerpt: "Small teams, big gardens" })), []);
});

test("links to example.com, untitled posts and sample details are reported where they can be fixed", () => {
  const article = post([
    block("BodyText", { id: "copy", html: '<p>Read <a target="_blank" href="https://www.example.com/story">more</a></p>' }),
    block("BodyButton", { id: "button", name: "Button", label: "Read more", href: "https://example.com" }),
  ], { title: "Untitled post", emailSubject: "Small teams are beating big ones", emailPreheader: "My own preview" });
  assert.deepEqual(findSampleContent(article, both), [
    { area: "Post details", label: "Title", text: "Untitled post", target: "title" },
    { area: "Post details", label: "Email subject", text: "Small teams are beating big ones", target: "subject" },
    { area: "Post body", label: "Link to example.com", text: "Read more", target: "content:copy" },
    { area: "Post body", label: "Link to example.com", text: "Read more", target: "content:button" },
  ]);
});

test("the blank design has nothing left to change", () => {
  const { body, email } = blankNewsletterDesign();
  assert.deepEqual(texts(post(body.content, { emailTemplate: email })), []);
});

test("an older blank design reports only its header: the footer line is replaced when an email is sent", () => {
  const { body } = blankNewsletterDesign();
  const email = { root: { props: { subject: "", preheader: "" } }, content: [
    { type: "EmailHeader", props: { id: "header", name: "Publication header", text: "YOUR PUBLICATION" } },
    { type: "EmailArticleBody", props: { id: "body", name: "Newsletter body" } },
    { type: "EmailFooter", props: { id: "footer", name: "Footer", text: "Your publication · Your address" } },
  ] };
  assert.deepEqual(texts(post(body.content, { emailTemplate: email })), [["Text", "YOUR PUBLICATION"]]);
  const hidden = { ...email, root: { props: { ...email.root.props, articleHeader: { headerText: false } } } };
  assert.deepEqual(texts(post(body.content, { emailTemplate: hidden })), []);
});

test("publishing checks what the website shows, and sending checks the email too", () => {
  const { body, email } = avenueNewsletterTemplate;
  const article = (patch) => post(body.content, { emailTemplate: email, publishOnWeb: true, sendEmail: true, ...patch });
  const areas = (warning) => new Set(warning.items.map(({ area }) => area));

  // Publishing never emails, so the email's own header and footer don't matter yet.
  const publish = publishWarning(article());
  assert.equal(publish.emails, false);
  assert.deepEqual([...areas(publish)], ["Post body"]);
  assert.equal(publishWarning(article({ publishOnWeb: false })), null);

  const send = sendWarning(article());
  assert.equal(send.emails, true);
  assert.ok(areas(send).has("Email header"));
  assert.ok(areas(send).has("Post body"));
  assert.ok(areas(sendWarning(article({ publishOnWeb: false }))).has("Post body"));

  const own = post([block("BodyText", { html: "<p>All mine.</p>" })], { publishOnWeb: true });
  assert.equal(publishWarning(own), null);
  assert.equal(sendWarning(own), null);
});

test("a header that is hidden, or made with a photo from the header gallery, is not reported", () => {
  const { body, email } = avenueNewsletterTemplate;
  const header = (design) => findSampleContent(post(body.content, { emailTemplate: design }), both)
    .filter(({ area }) => area === "Email header").map(({ label }) => label);
  assert.deepEqual(header(email), ["Sample image"]);
  assert.deepEqual(header(setPostHeaderVisible(email, false)), []);

  const gallery = setPostHeaderVisible(blankNewsletterDesign().email, true);
  assert.deepEqual(gallery.content[0].props.content[0].props.masthead, defaultEmailMasthead);
  assert.deepEqual(texts(post([], { emailTemplate: gallery })), []);
});

test("the subject and preview text are not reported twice when they follow the title and excerpt", () => {
  const items = findSampleContent(post([], {
    title: "Untitled post", emailSubject: "Untitled post",
    excerpt: "A few ideas worth making time for.", emailPreheader: "A few ideas worth making time for.",
  }), both);
  assert.deepEqual(items.map(({ target }) => target), ["title", "excerpt"]);
});

test("the sender's email leaves the first name for each subscriber, with the writer's own fallback", () => {
  const { email } = blankNewsletterDesign();
  const body = { root: { props: {} }, content: [block("BodyText", {
    id: "hello", html: '<p>Hi <budgetly-first-name data-owner="hello" data-fallback="kind {{reader}} &amp; friend">Sara</budgetly-first-name>!</p>',
  })] };
  const send = (firstName) => prepareArticleEmail(post(body.content, { emailTemplate: email }), email,
    "https://app.example.org", "2026-12-24", { publication: { name: "Garden Notes" }, firstName }).html;
  assert.match(send(FIRST_NAME_PLACEHOLDER), /Hi \{\{first_name\|kind reader &amp; friend\}\}!/);
  assert.match(send(undefined), /Hi kind \{\{reader\}\} &amp; friend!/);
});

// Titles and lines that suit any publication, so a website can go live with them.
const READY_ON_WEBSITES = new Set([
  "Latest Articles", "View all articles →", "Featured Stories",
  "Hand-picked stories that go a little deeper than the headlines.",
  "Our story, our purpose, and the people behind our publication.", "What we do", "How it works", "Continue",
  "Our readers", "Ways to work with us", "Simple formats that fit naturally into the issue.", "◉", "✦", "▦", "↗",
  "Primary sponsor", "Classified or mention", "Tool spotlight", "Custom partnership", "Say hello",
  "Tell us about your product and who you want to reach.", "Pick a placement",
  "Choose a format that fits your goals and budget.", "We write it together",
  "Work with us on a message that feels useful and natural for readers.", "What our partners say",
  "A few words about working together.", "Frequently asked questions", "How are sponsor slots priced?",
  "Who will see my product?", "What will my ad look like?", "Do you write the ad, or do we?",
  "Can I try a single issue first?", "How do I get started?",
  "Pricing depends on your placement and the issue. Share your goals through the sponsorship form so we can discuss the options.",
  "Open the sponsorship request form and share a few details about your product and preferred placement.",
  "Let’s put your product in the next issue",
  "Tell us about your product and goals, and start a conversation about reaching our readers.", "Become a sponsor ↗",
  "Request a sponsorship", "Share a few details to start a sponsorship conversation.", "Let’s talk", "Privacy policy",
  "Subscribe →", "Subscribe for Newsletters", "EXPLORE", "COMPANY", "LEGAL", "Explore Articles", "Read more",
  "Great reads. Straight to your inbox.", "What You’ll Get", "1", "2", "3", "4", "Fresh Perspectives",
  "Thoughtful Stories", "Practical Insights", "A Moment to Reflect", "Latest News Section",
  "Good reads worth your time.", "Explore a selection of stories, ideas, and perspectives from our publication.",
  "About the Newsletter", "More About Us", "Featured News", "About", "What we believe in",
  "Our values guide the stories we share and the connections we build.", "01", "02", "03", "04", "01.", "02.", "03.",
  "Curiosity First", "People Before Metrics", "Clarity Over Noise", "Ideas Worth Sharing", "Meet Our Team",
  "Meet the people behind the words, ideas, and perspectives that make our publication what it is.", "Contact us",
  "We’d love to hear from you.",
  "Have a question, an idea, or something worth sharing? We’d love to hear from you. Let’s start a meaningful conversation.",
  "Email", "Phone", "Address", "Privacy Policy",
  "Your privacy matters to us. This policy explains what information we collect when you visit our website or subscribe to our newsletter, how we use it, and the choices you have.",
  "Information We Collect", "How We Use Your Information", "Delivering the newsletter and managing subscriptions.",
  "Responding to messages and requests.", "Understanding and improving the website and newsletter.",
  "Newsletter Subscriptions", "Cookies & Tracking Technologies", "Sharing Your Information", "Data Security",
  "Third-Party Links",
  "Our articles and newsletters may link to other websites. When you follow a link, the destination website’s own privacy practices apply.",
  "Your Privacy Rights", "Data Retention", "Children’s Privacy", "Contact Us", "Our audience",
  "Newsletter subscribers", "Monthly website visitors", "Average open rate", "Social media followers",
  "Why advertise with us", "Engaged Audience", "Targeted Exposure", "Authentic Integration",
  "Advertising opportunities", "Newsletter Sponsorship", "Sponsored Articles", "Website Advertising",
  "Great partnerships made simple.", "We make collaboration simple from start to finish.", "Get in Touch",
  "Tell us about your brand, objectives, and advertising needs.", "Find the Right Fit",
  "Explore placements and formats that align with your audience and goals.", "Launch Your Campaign",
  "Bring your campaign to life and connect with our readers.", "Your next great partnership starts here.",
  "Tell us a little about your brand and what you’re looking to achieve. We’ll explore what we can create together.",
  "Subscribe", "✦ Let’s stay connected", "Quick links", "Legal", "Contact", "Related posts", "Categories",
  "Original Perspectives", "Curated Discoveries", "Meaningful Insights", "Editorial", "Art direction", "Culture",
  "Design", "Features", "Contributors", "Get in touch", "For editorial questions, feedback, or general inquiries.",
  "Your privacy matters, & your trust is a priority.",
  "Learn how this publication handles information and the choices available to its readers.",
  "Updates to This Policy", "Connect your brand with the right audience.", "Why Advertise With Us",
  "Advertising Opportunities", "Creative Partnerships",
  "Work with us on a placement or a creative collaboration that makes sense for your brand and our readers.",
  "From the first conversation to lasting impact.", "Connect",
  "Tell us about your brand and what you want to achieve.", "Collaborate",
  "Plan the right format, story, and timing together.", "Launch",
  "Share the work with readers and review what we learned.", "Let’s create something meaningful.",
  "Sign up for our newsletter to receive updates & content.", "Related Articles", "FEATURED ARTICLES", "View all",
  "DISCOVER YOUR INTERESTS.", "WHAT YOU’LL GET", "Original Stories", "Curated Insights", "Diverse Perspectives",
  "LATEST NEWS", "ABOUT THE PUBLICATION", "SUBSCRIBE",
  "Get original stories and fresh perspectives delivered straight to your inbox.", "THE JOURNAL.",
  "Meet the people and ideas behind the stories we publish.", "WHERE IT ALL BEGAN", "MEET OUR TEAM",
  "AUDIENCE & REACH", "Newsletter Subscribers", "Monthly Readers", "Average Open Rate", "WHY ADVERTISE WITH US",
  "ENGAGED AUDIENCES", "PREMIUM EXPOSURE",
  "Place your brand alongside the stories our readers choose to spend time with.", "AUTHENTIC CONNECTIONS",
  "CREATIVE FREEDOM", "Work with our team to shape a format and a story that feel true to your brand.",
  "ADVERTISING OPPORTUNITIES", "NEWSLETTER SPONSORSHIP", "SPONSORED CONTENT", "DIGITAL PLACEMENTS",
  "LET’S WORK TOGETHER.", "Tell us about your campaign and the audience you’d like to reach.", "GET IN TOUCH",
  "Share an idea, ask a question, or start a conversation.", "WE’RE LISTENING.",
  "We’d love to hear about a story, a collaboration, or an idea worth sharing.", "General enquiries",
  "Editorial and partnerships", "LET’S TALK.",
  "Send a note to the editorial team or tell us how you’d like to work together.", "PRIVACY POLICY",
  "How we collect and use information about our readers.", "KEEP READING",
  "Reach curious readers through a publication they choose to open.", "People-first approach",
  "Putting people at the center.", "Commitment to quality", "Delivering excellence in every detail.",
  "Meaningful collaboration", "Creating better outcomes through teamwork.", "Contributing Writer",
  "Senior Editorial Writer", "Editor-in-Chief", "Creative Director", "Community Editor", "Creative director",
  "Editorial strategist", "Founder & editor-in-chief", "Senior editorial writer", "Senior contributor",
  "Featured brand placement", "Custom promotional message", "Curated placement in an issue", "Direct call to action",
  "Dedicated sponsored article", "Custom brand storytelling", "Website visibility", "Exposure to a relevant audience",
  "Homepage placements", "Article page placements", "Visual brand promotion", "Flexible campaign duration",
  "Instagram", "LinkedIn", "Facebook", "Art & Design", "Lifestyle", "Business", "CULTURE", "LIFESTYLE",
  "BUSINESS & INNOVATION", "TECHNOLOGY",
  "Featured articles", "Explore our Categories", "What you will get", "Latest articles", "About the Publication",
  "Articles", "Advertise", "Audience & Reach", "An engaged audience", "Room for a good story",
  "A clear collaboration", "Space to be seen", "Choose where your message appears.", "Our Partnership Process",
  "Share your goals", "Plan the placement", "Review and launch", "Let’s Collaborate", "About Us", "Where it began",
  "Independent voices", "Original stories", "Thoughtful perspectives", "Meet the team", "Editor",
  "Editorial producer", "Writer", "Let’s hear from you", "Contact details", "Partnerships", "Reader support",
  "Ask us about your subscription.", "Information you share", "How information is used", "Cookies and analytics",
  "Third-party services", "Data retention and security", "Your choices", "Related stories",
  "Tell us what you would like readers to know.", "Agree on a format, schedule, and material.",
  "Review the placement together before it runs.", "Have a question or a story to share? Get in touch.",
  "Share your thoughts, questions, or ideas with us.", "Share a story idea, question, or correction.",
  "Tell us how you would like to work together.",
  "Subscribe to our newsletter and stay up to date with what matters.", "Fresh off the desk", "Browse all stories",
  "Worth a longer read", "Guides", "What we can write", "Company newsletters", "Website copy", "Welcome emails",
  "Articles, guides and social posts", "Three easy steps", "Why work with us?", "Have something worth saying?",
  "How it all began", "The people who write it", "See the options", "Who reads us", "Four ways to be seen",
  "Lead story sponsor", "One-line mention", "Product feature", "Something special", "How to get started",
  "Share your idea", "Read a first draft", "Publish with ease", "Send a note", "Choose your spot", "See it go live",
  "Kind words from partners", "Good to know", "What does it cost?", "Who will read my ad?", "Where will it appear?",
  "Who writes the ad?", "Can I start small?", "How soon can I start?", "Book your spot", "Get the next issue", "READ",
  "FOLLOW", "More from past issues", "Missed a morning? Start with these.", "Every issue, all in one place",
  "Catch up on the stories you missed. Pick a topic and enjoy a short read.",
  "Tell us what you make and who you would like to meet.", "We suggest the option that fits your goal and budget.",
  "Join free", "Featured stories worth reading.", "View all articles", "Technology", "What you'll get.",
  "Latest Updates", "Valuable Insights", "Curated Content", "View All News", "Advertise With Us", "Monthly readers",
  "Relevant Placement", "Trusted Environment", "Meaningful Impact", "Brand Partnerships", "Step 01", "Step 02",
  "Step 03", "About us", "Meet our team", "Founder & Editor-in-Chief", "Head of Content & Storytelling",
  "Community & Partnerships Lead", "Children's Privacy", "Explore", "Follow", "Office", "Read next",
  "Find stories that match your interests.", "Stay updated with the latest news.", "Find the right way to advertise.",
  "Share your brand, vision, and campaign objectives with us.",
  "We’ll identify the advertising opportunities that best suit your goals.",
  "Have a question, an idea, or something worth sharing? Connect with our team and let's start a meaningful conversation.",
  "Get the latest stories and insights delivered to your inbox.", "Explore all articles", "Technology & Future",
  "Lifestyle & Culture", "Creativity & Design", "Browse all topics", "▤", "♧", "▣", "T", "✓",
  "Every issue, in one place.", "Browse past issues by topic, or search for a story you loved.",
  "Read the latest issue", "What we believe.", "Look closer", "Keep it clear", "Get it right",
  "Meet the people behind it.", "How an issue comes together.", "Book a spot", "Pick the spot that fits.",
  "Quick note", "Ask for a price", "Main sponsor", "Full story", "Sponsored", "Your ad fits right in.",
  "Three steps to your first ad.", "Choose a day", "Go live", "Ready when you are.",
  "Tell us what you make and who you want to reach. A few lines are enough.", "Do you accept every ad?",
  "Can you write my ad?", "Can I start with just one issue?", "On this page", "In short", "1. What we collect",
  "2. How we use it", "3. Who we share it with", "4. Cookies", "5. How long we keep it", "6. Your choices",
  "7. Changes to this policy", "Still have a question?", "Terms & Conditions", "2. Your subscription",
  "3. Our stories and photos", "4. Being fair", "5. Ads and links", "6. What we can promise",
  "7. Changes to these terms", "Keep reading.", "View all stories", "Your headline goes here",
  "Two or three short lines about what you make and why our readers will like it.", "Fresh Perspectives icon",
  "Informed Curiosity icon", "Quality Storytelling icon", "Technology icon", "Business icon", "Lifestyle icon",
  "Design icon", "Travel icon", "Culture icon", "Informed Curiosity", "Quality Storytelling", "Explore all",
  "Independent Thinking", "Considered Content", "Travel", "Browse all articles",
  "Explore stories, perspectives, and ideas across the topics that matter most.",
  "Get thoughtful articles, fresh perspectives, and meaningful insights delivered to your inbox.",
  "Good stories, all in one place. Find a fresh perspective at your own pace.", "Our story", "What we stand for",
  "The people behind it", "Words", "Places", "Pictures", "Facts", "From idea to inbox", "We listen", "We choose",
  "We write", "It is yours", "Work with us", "See the spots", "Curious", "Thoughtful", "Loyal", "Close",
  "The opening", "The pause", "The last line", "Three steps, no long calls", "Tell us about you", "Pick a date",
  "Say yes to the final version", "Good questions", "A few things you might want to know.", "Can I try it once?",
  "Do you help with the ad?", "Let’s plan your first ad", "Tell us a little about you. We will take it from there.",
  "You choose", "1. What we save", "2. Why we need it", "3. Who helps us", "6. What you can ask for",
  "7. When this page changes", "1. The basics", "3. Our words and photos", "4. Please be fair",
  "5. Ads and other websites", "6. What we cannot promise", "7. When these terms change", "Your ad",
]);

const catalog = new URL("../../../api/prisma/catalog/", import.meta.url);
const catalogEntries = new Map(readdirSync(catalog).filter((file) => file.endsWith(".json"))
  .map((file) => JSON.parse(readFileSync(new URL(file, catalog), "utf8"))).map((entry) => [entry.key, entry]));
/** Icons, waves and other drawings belong to the design, so a website can keep them. */
const isDecoration = (src) => /\/(decorations|icons)\//.test(src)
  || /\/journia\/category-\w+\.svg$|\/daily-edit\/(services-wave|advertise-wave|paper-plane)\.svg$/.test(src);

/** A new website, as the API creates it from the template catalog. */
const newWebsite = (key) => {
  const { website } = catalogEntries.get(key);
  const { header, footer, articleLayout } = website.parts;
  return {
    pages: website.pages.map((page) => ({ id: page.key, name: page.title, data: page.data })),
    parts: { header, footer }, articleTemplate: articleLayout,
  };
};
const documents = ({ pages, parts, articleTemplate }) =>
  [...pages.map(({ data }) => data), parts.header, parts.footer, articleTemplate];
const eachBlock = (site, change) => {
  const visit = (nodes) => nodes.forEach((node) => {
    change(node);
    if (node.props.content) visit(node.props.content);
  });
  documents(site).forEach(({ content }) => visit(content));
};
const websiteBlock = (type, props, style = {}) => ({ type, props: { id: "mine", name: type, style, ...props } });
const sitePart = (part, style = {}) => websiteBlock("SitePart", { id: part, part }, style);
const website = (content, { header = [], footer = [], article = [], root = {} } = {}) => ({
  pages: [{ id: "home", name: "Home", data: { root: { props: root }, content } }],
  parts: { header: { root: { props: {} }, content: header }, footer: { root: { props: {} }, content: footer } },
  articleTemplate: { root: { props: {} }, content: article },
});
const found = (site) => findWebsiteSampleContent(site).map(({ area, label, text }) => [area, label, text]);
const everywhere = { hideDesktop: true, hideTablet: true, hideMobile: true };

// Every website in the catalog, so a new design cannot be left out.
for (const key of [...catalogEntries.values()].filter(({ kind }) => kind === "WEB").map(({ key }) => key)) {
  test(`${key} website: every text and picture it comes with is known`, () => {
    const phrases = new Set([...SAMPLE_PHRASES, ...SAMPLE_WEBSITE_PHRASES]);
    const labels = new Set(SAMPLE_LABELS.map((pair) => pair.join("\n")));
    const pictures = new Set([...SAMPLE_IMAGES, ...SAMPLE_WEBSITE_IMAGES]);
    const known = (name, text) => READY_ON_WEBSITES.has(text) || phrases.has(text) || labels.has(name + "\n" + text)
      || SAMPLE_NAMES.some((mark) => text.includes(mark)) || text.includes("@example.com");
    const missing = documents(newWebsite(key)).flatMap(({ content }) => documentBlocks(content)).flatMap((item) => [
      ...item.phrases.filter((text) => !known(item.name, text)),
      ...item.images.flatMap(({ src, alt }) => [
        ...(!src || pictures.has(src) || isDecoration(src) ? [] : [src]),
        ...(!alt || known(item.name, normalizePhrase(alt)) ? [] : [alt]),
      ]),
    ]);
    assert.deepEqual(missing, [],
      "Add new sample text to sample-phrases.ts, or to READY_ON_WEBSITES if it can go live as it is.");
  });

  test(`${key} website: a new site warns, and every item leads to a block on the page it names`, () => {
    const site = newWebsite(key);
    const items = findWebsiteSampleContent(site);
    const views = new Map([
      ["part:header", site.parts.header], ["part:footer", site.parts.footer], ["article-template", site.articleTemplate],
      ...site.pages.map(({ id, data }) => ["page:" + id, data]),
    ]);
    for (const { target } of items) {
      const [view, id] = target.split("#");
      assert.ok(documentBlocks(views.get(view).content).some((item) => item.id === id), target);
    }
    // The header and footer are on every page, so they are listed once, first.
    assert.deepEqual([...new Set(items.map(({ area }) => area))].slice(0, 3), ["Header", "Footer", site.pages[0].name]);
    assert.ok(items.some(({ area, text }) => area === "Footer" && /©/.test(text)));
    const privacy = site.pages.find(({ name }) => /privacy/i.test(name));
    if (privacy) assert.ok(items.some(({ area }) => area === privacy.name));
  });

  test(`${key} website: nothing is reported once its samples are replaced`, () => {
    const site = structuredClone(newWebsite(key));
    const mine = "Notes from my garden.";
    const own = (text) => (READY_ON_WEBSITES.has(normalizePhrase(text ?? "")) ? text : mine);
    const photo = "https://images.example.org/garden.jpg";
    eachBlock(site, ({ type, props }) => {
      if (type === "Heading" || type === "Text") {
        props.text = own(props.text);
        if (props.text === mine) delete props.inlineContent;
      }
      if (type === "RichText") props.html = "<p>Write to <a href=\"mailto:me@garden.example.org\">me</a>.</p>";
      if (type === "Button") Object.assign(props.style, { label: own(props.style.label), url: "/garden" });
      if (type === "Image" || type === "Logo") {
        if (!isDecoration(props.src)) props.src = photo;
        props.style.alt = "My garden";
        if (props.href) props.href = "https://www.instagram.com/gardennotes";
      }
      if (props.style?.backgroundType === "image") props.style.backgroundImage = photo;
      // The newer footers list their social profiles in a menu.
      if (type === "Menu") props.items.forEach((item) => { if (/^https?:/.test(item.href)) item.href = "https://www.instagram.com/gardennotes"; });
      if (type === "SocialLinks") props.items = [{ label: "Instagram", icon: "", href: "https://www.instagram.com/gardennotes" }];
      if (type === "ProcessSteps") props.steps = [{ title: mine, description: mine, icon: "message" }];
      if (type === "TeamCarousel") props.items = [{ name: "Ada", role: "Gardener", image: photo }];
      if (type === "Testimonials") props.items = [{ name: "Ada", role: "Reader", quote: mine, image: "", logo: "" }];
      if (type === "Carousel") props.videos = [{ title: mine, thumbnail: photo, url: "", date: "", duration: "" }];
    });
    assert.deepEqual(found(site), []);
  });
}

test("a website lists sample contacts, names, videos and pictures by page", () => {
  const site = website([
    sitePart("header"),
    websiteBlock("Section", { name: "Hero", content: [
      websiteBlock("Heading", { name: "Hero title", text: "Stay ahead of AI in\n5 minutes a day" }),
      websiteBlock("Text", { inlineContent: { html: "This is <strong>mine</strong>.<br><br>Role / title" }, text: "" }),
    ] }, { backgroundType: "image", backgroundImage: "/templates/forma/hero.png" }),
    websiteBlock("Carousel", { name: "AI Academy video carousel", source: "videos", videos: [
      { title: "Sample video · Plan a research brief", thumbnail: "/demo-content/articles/reading-glasses.webp", url: "" },
    ] }),
    websiteBlock("Button", {}, { label: "Write to us", url: "mailto:hello@example.com" }),
    websiteBlock("RichText", { html: '<p>Call <a href="tel:+12125550142">+1 555 700 1000</a></p>' }),
    websiteBlock("Menu", { items: [{ label: "Shop", href: "https://shop.example.com/" }] }),
    websiteBlock("RichText", { html: "<p>We send you [newsletter name] each week.</p>" }),
    websiteBlock("Text", { text: "Ada runs Your Publication from Oslo." }),
    sitePart("footer"),
  ], {
    header: [websiteBlock("Logo", { src: "/templates/logoipsum/brand/logo.svg", href: "/" }, { alt: "Logoipsum" })],
    footer: [
      websiteBlock("Text", { text: "© 2027 Your Publication" }),
      websiteBlock("Logo", { src: "/templates/logoipsum/icons/instagram.svg", href: "https://www.instagram.com/" }, { alt: "Instagram" }),
      websiteBlock("Text", { text: "© Aera. All rights reserved." }),
    ],
    article: [websiteBlock("Heading", { text: "A new idea starts here" })],
  });
  assert.deepEqual(found(site), [
    ["Header", "Sample image", "Logoipsum"],
    ["Footer", "Text", "© 2027 Your Publication"],
    ["Footer", "Social links without your profile", "Instagram"],
    ["Footer", "Text", "© Aera. All rights reserved."],
    ["Home", "Sample image", "Hero"],
    ["Home", "Text", "Stay ahead of AI in 5 minutes a day"],
    ["Home", "Text", "Sample video · Plan a research brief"],
    ["Home", "Sample image", "AI Academy video carousel"],
    ["Home", "Sample email address", "hello@example.com"],
    ["Home", "Sample link", "Call +1 555 700 1000"],
    ["Home", "Link to example.com", "Menu"],
    ["Home", "Text", "We send you [newsletter name] each week."],
    ["Home", "Text", "Ada runs Your Publication from Oslo."],
    ["Article Page", "Text", "A new idea starts here"],
  ]);
  assert.deepEqual(findWebsiteSampleContent(site).map(({ target }) => target.split("#")[0]).filter((view, i, all) => all.indexOf(view) === i),
    ["part:header", "part:footer", "page:home", "article-template"]);
});

test("sample content that no visitor can see is ignored", () => {
  const sample = websiteBlock("Text", { text: "© Aera. All rights reserved." });
  const text = (style) => ({ ...sample, props: { ...sample.props, style } });
  const section = (style, content = [sample]) => websiteBlock("Section", { content }, style);
  assert.deepEqual(found(website([section(everywhere)])), []);
  assert.deepEqual(found(website([section({}, [section({}, [text(everywhere)])])])), []);
  // Hidden on some devices still leaves it on the others.
  assert.equal(found(website([section({ hideDesktop: true, hideTablet: true })])).length, 1);
  assert.equal(found(website([section({ hideDesktop: true, hideTablet: true }, [text({ hideDesktop: true })])])).length, 1);
  assert.deepEqual(found(website([section({ hideDesktop: true, hideTablet: true }, [text({ hideMobile: true })])])), []);

  // A header or footer counts only where a page or article shows it.
  const parts = { header: [sample], footer: [sample] };
  assert.deepEqual(found(website([], parts)), []);
  assert.deepEqual(found(website([sitePart("header"), sitePart("footer")], { ...parts, root: { showHeader: false } }))
    .map(([area]) => area), ["Footer"]);
  assert.deepEqual(found(website([sitePart("header", everywhere)], { ...parts, article: [sitePart("footer")] }))
    .map(([area]) => area), ["Footer"]);

  // A carousel keeps the videos and slides of the other choices.
  const carousel = (source) => websiteBlock("Carousel", { source, content: [websiteBlock("Slide", { content: [sample] })],
    videos: [{ title: "Your video title", thumbnail: "/editor/landscape.svg", url: "https://www.youtube.com/watch?v=jNQXAC9IVRw" }] });
  assert.deepEqual(found(website([carousel("posts")])), []);
  assert.deepEqual(found(website([carousel("custom")])).map(([, , words]) => words), ["© Aera. All rights reserved."]);
  assert.deepEqual(found(website([carousel("videos")])).map(([, label]) => label), ["Text", "Sample link", "Sample image"]);
});

test("a site owner's own words and links are never reported, even when they resemble a sample", () => {
  assert.deepEqual(found(website([
    websiteBlock("Heading", { text: "James Miller" }),
    websiteBlock("Text", { text: "Forma parte de nuestra comunidad. Advertise in your publication of choice [since 2019]." }),
    websiteBlock("Text", { text: "45% of our readers live in Oslo" }),
    websiteBlock("RichText", { html: '<p><a href="mailto:hello@notexample.com">hello@notexample.com</a>, <a href="tel:+4722000000">+47 22 00 00 00</a></p>' }),
    websiteBlock("Image", { src: "https://images.example.org/hero.png" }, { alt: "Our office" }),
    websiteBlock("SocialLinks", { items: [{ label: "Instagram", href: "https://www.instagram.com/gardennotes" }] }),
    websiteBlock("Posts", { dataSource: "shared-demo" }),
    websiteBlock("SubscribeForm", { placeholder: "you@example.com", label: "Subscribe" }),
    websiteBlock("Section", { content: [] }, { backgroundType: "solid", backgroundImage: "/templates/forma/hero.png" }),
  ])), []);
});

test("Veeera renders the actual issue title once and includes its unsubscribe link", async () => {
  const { veeeraNewsletterTemplate: template } = await import("./veeera-newsletter.ts");
  const article = post(template.body.content, { title: "Our winter reading list", emailTemplate: template.email });
  const unsubscribeUrl = "https://publication.example/leave/reader";
  const { html } = prepareArticleEmail(article, template.email, "https://publication.example", "2026-12-24", {
    publication: { name: "Veeera" }, unsubscribeUrl,
  });
  assert.equal((html.match(/<h1\b[^>]*>Our winter reading list<\/h1>/g) ?? []).length, 1);
  const visible = html.replace(/<head\b[^>]*>[\s\S]*?<\/head>/i, "");
  assert.equal((visible.match(/Our winter reading list/g) ?? []).length, 1);
  assert.ok(html.includes('href="' + unsubscribeUrl + '"'));
  assert.match(html, />Unsubscribe</);
  assert.ok(sendWarning(article).items.some(({ text }) => text.includes("steel globe")));
});

test("Journia renders the actual issue title once and links to unsubscribe", async () => {
  const { journiaNewsletterTemplate: template } = await import("./journia-newsletter.ts");
  const article = post(template.body.content, { title: "Our autumn reading list", emailTemplate: template.email });
  const unsubscribeUrl = "https://publication.example/leave/reader";
  const { html } = prepareArticleEmail(article, template.email, "https://publication.example", "2026-12-24", {
    publication: { name: "Journia" }, unsubscribeUrl,
  });
  assert.match(html, /<h1\b[^>]*>Our autumn reading list<\/h1>/);
  assert.equal((html.replace(/<head\b[^>]*>[\s\S]*?<\/head>/i, "").match(/Our autumn reading list/g) ?? []).length, 1);
  assert.ok(html.includes('href="' + unsubscribeUrl + '"'));
  assert.match(html, />Unsubscribe</);
  assert.ok(sendWarning(article).items.some(({ text }) => text.includes("Tea and a plant")));
});
