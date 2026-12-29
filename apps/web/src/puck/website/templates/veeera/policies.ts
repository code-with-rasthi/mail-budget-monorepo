import { contact, gradient, grid, group, h3, hero, legal, link, menu, page, rich, section, text, white, wrap } from "./blocks.ts";

const privacySections = [
  ["What we collect", "<p>When you sign up, we save your <strong>email address</strong>. If you write to us or ask about an ad, we also save your <strong>name</strong> and your <strong>message</strong>.</p><p>We also see simple facts about how our emails and pages are used, such as which links are opened.</p>"],
  ["How we use it", "<p>We use your details to:</p><ul><li>Send you the newsletter you asked for</li><li>Answer your messages</li><li>Learn which stories people enjoy</li><li>Keep our website safe</li></ul>"],
  ["Who we share it with", "<p>We work with a few trusted services that send our emails and run our website. They may only use your details to do that job for us. <strong>We never sell or rent your details.</strong></p>"],
  ["Cookies", "<p>Cookies are small files saved in your browser. We use a few to keep the site working and to count visits. You can turn them off in your browser settings, and the site will still work.</p>"],
  ["How long we keep it", "<p>We keep your email address for as long as you are subscribed. If you leave, we remove it within 30 days, unless the law asks us to keep a record.</p>"],
  ["Your choices", "<p>You can ask us at any time to:</p><ul><li>Show you the details we have about you</li><li>Correct something that is wrong</li><li>Delete everything we have saved</li></ul><p>Every email also has an unsubscribe link at the bottom.</p>"],
  ["Changes to this policy", "<p>If we change something important, we will tell you by email before it starts. The date at the top always shows the latest version.</p>"],
];
const termsSections = [
  ["Using Veeera", "<p>By reading our website or signing up for our emails, you agree to these terms. If you do not agree with them, please stop using the site.</p>"],
  ["Your subscription", "<p>The newsletter is free. Please use an email address that belongs to you. You can <strong>unsubscribe at any time</strong> using the link in every email.</p>"],
  ["Our stories and photos", "<p>The words, photos and design on Veeera belong to us or to the people who made them.</p><p>You are welcome to:</p><ul><li>Share a link to any story</li><li>Quote a short part and name Veeera as the source</li></ul><p>Please ask us first if you want to use more than that.</p>"],
  ["Being fair", "<p>Please do not misuse the site. That means no spam, no attempts to break in, and no pretending to be someone else.</p>"],
  ["Ads and links", "<p>Some issues include ads, and they are always marked. We also link to other websites. We do not run those sites, so please check their own rules before you use them.</p>"],
  ["What we can promise", "<p>We work hard to get things right, but we cannot promise that every page is free of mistakes or always online. Our stories are for general interest and are not legal, medical or money advice.</p>"],
  ["Changes to these terms", "<p>We may update these terms from time to time. If something important changes, we will tell our subscribers by email.</p>"],
];

function policy(id: string, name: string, description: string, summary: string[], entries: string[][]) {
  return page(id, name, "/" + id, [
    hero(id, name, description, [menu(id + "-tabs", "Policy pages", legal, "horizontal", { widthMode: "Hug", align: "center", cssClass: "veeera-policy-tabs" })],
      { paddingTop: 60, paddingBottom: 90 }),
    section(id + "-body", "Policy content", [wrap(id + "-columns", [
      group(id + "-contents", "On this page", [
        text(id + "-on-this-page", "On this page", { weight: "Medium" }),
        menu(id + "-outline", "Policy contents", entries.map(([label], index) => ({ label, href: "#" + id + "-" + (index + 1) })), "vertical"),
      ]),
      group(id + "-copy", "Policy text", [
        group(id + "-summary", "In short", [
          text(id + "-summary-title", "In short", { weight: "Medium" }),
          rich(id + "-summary-list", "<ul>" + summary.map((item) => "<li>" + item + "</li>").join("") + "</ul>"),
          text(id + "-updated", "Last updated: 20 December 2026", { fontSize: 14 }),
        ], { background: "#EBF1FA", padding: 32, radius: 16 }),
        ...entries.map(([label, html], index) => section(id + "-section-" + index, label, [
          h3(id + "-heading-" + index, (index + 1) + ". " + label),
          rich(id + "-paragraphs-" + index, html),
        ], { gap: 16 }, id + "-" + (index + 1))),
        group(id + "-questions", "Questions", [
          group(id + "-questions-copy", "Still have a question", [
            h3(id + "-questions-title", "Still have a question?", { color: white }),
            text(id + "-questions-description", "Write to us and a real person will answer.", { color: "#C0CBDA" }),
          ], { gap: 8 }),
          link(id + "-contact", "Contact us", contact.href, contact.pageId, { background: white, borderColor: white }),
        ], { ...gradient, ...grid(2), alignItems: "center", padding: 36, radius: 16 }),
      ], { gap: 48, cssClass: "veeera-policy-copy" }),
    ], { ...grid(2, 48), cssClass: "veeera-policies" })], { paddingTop: 90, paddingBottom: 92 }),
  ]);
}
export const privacy = policy("privacy", "Privacy Policy", "What we collect, why we need it, and how you stay in control.",
  ["We only ask for what we need to send you the newsletter.", "We never sell your details.", "You can leave at any time with one click."], privacySections);
export const terms = policy("terms", "Terms & Conditions", "The simple rules for reading and using Veeera.",
  ["Reading Veeera is free.", "You can share our stories, but please do not copy and sell them.", "We do our best to be correct, and we fix mistakes when we find them."], termsSections);
