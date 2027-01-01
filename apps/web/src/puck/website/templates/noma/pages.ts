import { defaultArchive } from "../../archive.ts";
import { defaultFormTheme, type FormField } from "../../builder-model.ts";
import { defaultQuery } from "../../model.ts";
import { asset, block, centered, columns, copy, heading, hero, ink, landscape, muted, page, photo, pill, posts, section, stack, white, yellow } from "./blocks.ts";

export const newsletter = page("newsletter", "Newsletter", "/newsletter", [
  hero("articles", "Articles", "Discover original stories, fresh ideas, and thoughtful insights on culture, creativity, technology, and everyday life.",
    asset("advertise"), "center 30%"),
  section("archive", "Articles archive", [
    posts("archive-posts", { layout: "archive-grid", cardAppearance: "editorial", query: { ...defaultQuery, count: 18 },
      archive: { ...defaultArchive, gap: 32, initialCount: 9, batchSize: 9, showCategories: false, showLoadMore: false,
        searchPlaceholder: "Search newsletters" },
    }),
  ], { paddingTop: 67, paddingBottom: 67, responsive: { tablet: { paddingTop: 42 }, mobile: { paddingTop: 34 } } }),
]);

const formats = ["Newsletter Sponsorship", "Sponsored Articles", "Website Advertising", "Brand Partnerships"];
const field = (id: string, type: FormField["type"], label: string, placeholder: string, required = true, options: string[] = []): FormField =>
  ({ id, type, label, placeholder, required, width: type === "textarea" ? "full" : "half", options });

function inquiryForm(id: "advertise" | "contact") {
  const advertising = id === "advertise";
  const fields = advertising ? [
    field("name", "text", "Full Name", "Enter your full name"),
    field("email", "email", "Work Email", "Enter your work email"),
    field("company", "text", "Company Name", "Enter your company name"),
    field("website", "url", "Company Website", "Enter your website URL", false),
    field("interest", "select", "Advertising Interest", "Select an advertising option", true, formats),
    field("budget", "select", "Estimated Budget", "Select your budget range", false,
      ["Under $1,000", "$1,000–$5,000", "$5,000 or more", "Still deciding"]),
  ] : [
    field("first-name", "text", "First Name", "Enter your first name"),
    field("last-name", "text", "Last Name", "Enter your last name"),
    field("email", "email", "Email Address", "Enter your email address"),
    field("phone", "tel", "Phone Number", "Enter your phone number", false),
    field("subject", "text", "Subject", "What is your message about?"),
    field("website", "url", "Website", "Enter your website URL", false),
  ];
  return block("Form", `${id}-form`, advertising ? "Advertising inquiry" : "Contact form", { cssClass: "noma-form" }, {
    fields: [...fields, field("message", "textarea", "Your Message", advertising ? "Tell us about your campaign..." : "Tell us what’s on your mind...")],
    submitLabel: "Submit", layout: "two-column", font: "Outfit",
    theme: { ...defaultFormTheme, fieldBackground: white, fieldColor: ink, labelColor: ink,
      placeholderColor: muted, borderColor: "#E7E7E2", radius: 4, buttonBackground: yellow,
      buttonColor: ink, buttonHover: "#E6DF33", buttonRadius: 100, buttonPadding: 13, gap: 24 },
  });
}

const introPhoto = (id: string, title: string, detail: string, image: string, alt: string) =>
  stack(id, title, [heading(`${id}-title`, title), copy(`${id}-detail`, detail, { maxWidth: 425 }),
    photo(`${id}-photo`, image, alt, 341, { maxWidth: 432, marginTop: 75,
      responsive: { tablet: { height: 260, marginTop: 38 }, mobile: { height: 235, marginTop: 15 } } }),
  ], { gap: 24 });

const steps = [
  ["Connect", "Share your brand, vision, and campaign objectives with us."],
  ["Collaborate", "We’ll identify the advertising opportunities that best suit your goals."],
  ["Launch", "Bring your campaign to life and introduce your brand to our audience."],
] as const;

const highlightLabels = ["Relevant Placement", "Trusted Environment", "Meaningful Impact"];
const partnershipCards = steps.map(([title, detail], i) => stack(`step-${i}`, title, [
  copy(`step-label-${i}`, `Step 0${i + 1}`, { color: white, fontSize: 16, minHeight: 35 }),
  heading(`step-title-${i}`, title, { fontSize: 28, minFontSize: 24, color: white, letterSpacing: -.28 }, "h3"),
  copy(`step-detail-${i}`, detail, { color: white, fontSize: 16, lineHeight: 1.25 }),
], {
  align: "left", gap: 10, padding: 24, radius: 10, blur: 50, maxWidth: 345, minHeight: 182,
  background: "#FFFFFF1A", borderColor: "#FFFFFF66", borderWidth: 1,
  responsive: { mobile: { padding: 20, minHeight: 0 } },
}));

export const advertise = page("advertise", "Advertise", "/advertise", [
  hero("advertise", "Advertise", "Introduce your brand to engaged readers through thoughtful advertising and meaningful editorial partnerships.",
    asset("advertise"), "center 31%", pill("advertise-cta", "Advertise With Us", "#inquiry", undefined, true, {
      align: "right", responsive: { mobile: { align: "left" } },
    })),
  section("audience", "Our readers", [
    columns("audience-columns", [
      photo("audience-photo", asset("audience"), "A group reviewing plans around a table", 456),
      stack("audience-overview", "Audience overview", [
        copy("audience-intro", "Our readers are curious, informed individuals who value original ideas, quality content and meaningful experiences. Connect with an audience that genuinely cares about what you offer.",
          { color: ink, fontSize: 30, lineHeight: 1.35, responsive: { tablet: { fontSize: 25 }, mobile: { fontSize: 21 } } }),
        columns("audience-metrics", [["25K+", "Newsletter subscribers"], ["50K+", "Monthly readers"], ["48%", "Average open rate"]].map(([value, label], i) =>
          stack(`audience-metric-${i}`, label, [
            heading(`metric-value-${i}`, value, { fontSize: 44, minFontSize: 30, weight: "Medium" }, "h3"),
            copy(`metric-label-${i}`, label, { fontSize: 16 }),
          ], { gap: 10 })), [33.34, 33.33, 33.33], { gap: 18 }, [33.34, 33.33, 33.33], [50, 50]),
      ], { justifyContent: "space-between", minHeight: 456, gap: 36,
        responsive: { tablet: { minHeight: 350 }, mobile: { minHeight: 0 } } }),
    ], [37, 63], { gap: 74 }),
  ]),
  section("why-advertise", "Why Advertise With Us", [
    columns("why-heading", [
      heading("why-title", "Why Advertise With Us", { maxWidth: 567, letterSpacing: -1.12, lineHeight: 62 / 56 }),
      copy("why-detail", "Build lasting connections through advertising that feels relevant, authentic and valuable to our readers.",
        { maxWidth: 425, color: "#687082", lineHeight: 4 / 3 }),
    ], [68, 32], {
      cssClass: "noma-advertise-row", borderBottomWidth: 1, borderColor: "#D1D0CA", paddingBottom: 32,
      responsive: { mobile: { paddingBottom: 22 } },
    }),
    stack("engagement", "Engaged audience", [
      columns("engagement-heading", [
        stack("engagement-copy", "Engaged Audience introduction", [
          heading("engagement-title", "Engaged Audience", { fontSize: 40, minFontSize: 28, lineHeight: 1.2 }, "h3"),
          copy("engagement-detail", "Connect with readers who actively seek fresh ideas and valuable insights.",
            { color: "#424242", lineHeight: 4 / 3 }),
        ], { maxWidth: 579, gap: 16 }),
        columns("advertising-highlights", highlightLabels.map((label, i) =>
          pill(`advertising-highlight-${i}`, label, "#formats", undefined, false, {
            widthMode: "Fill", align: "center", heightMode: "Fixed", height: 36, verticalAlign: "middle",
            fontSize: 12, color: "#687082", borderColor: "#687082",
            paddingTop: 0, paddingBottom: 0, paddingLeft: 8, paddingRight: 8,
          })), [33.34, 33.33, 33.33],
        { maxWidth: 538, align: "right", gap: 11, responsive: { tablet: { align: "left" }, mobile: { align: "left", gap: 8 } } },
        [33.34, 33.33, 33.33], [50, 50]),
      ], [59.49, 40.51], { cssClass: "noma-advertise-row" }, [100]),
      columns("engaged-photos", [
        photo("engaged-reader", asset("reader"), "A reader enjoying a publication", 374,
          { cssClass: "noma-engaged-reader", radius: 15, clip: true }),
        photo("engaged-conversation", asset("conversation"), "Three people talking at a table", 374,
          { cssClass: "noma-engaged-conversation", radius: 15, clip: true }),
      ], [58.66, 41.34]),
    ], { gap: 40, responsive: { tablet: { gap: 30 }, mobile: { gap: 24 } } }),
  ]),
  section("formats", "Advertising formats", [
    centered("advertising-formats", "Find the right way to advertise.", "Explore flexible advertising opportunities designed around your brand and campaign goals."),
    columns("advertising-options", [
      stack("advertising-labels", "Ways to advertise", [
        ...formats.map((label, i) => stack(`format-item-${i}`, label, [
          pill(`format-${i}`, label, "#inquiry", undefined, false, {
            cssClass: i === 0 ? "noma-topic-active" : undefined, borderWidth: 0, fontSize: 38,
            paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0,
            responsive: { mobile: { fontSize: 24 } },
          }),
          ...(i === 0 ? [copy("format-description", "Feature your brand directly in our readers’ inboxes.", { fontSize: 16 })] : []),
        ], { gap: 7 })),
      ], { gap: 28 }),
      photo("sponsorship", asset("sponsorship"), "Coffee on an open newspaper", 390),
    ], [42, 58], { gap: 50 }),
  ], { minHeight: 793, responsive: { tablet: { minHeight: 0 }, mobile: { minHeight: 0 } } }),
  section("partnership", "Our Partnership Process", [
    stack("partnership-content", "Partnership content", [
      stack("partnership-intro", "Partnership introduction", [
        heading("partnership-title", "Our Partnership Process", { color: white, maxWidth: 409, letterSpacing: -1.12 }),
        copy("partnership-copy", "A straightforward process designed around your brand and advertising goals.",
          { color: "#EAEAEA", maxWidth: 425, lineHeight: 4 / 3 }),
      ], { gap: 27, responsive: { mobile: { gap: 16 } } }),
      stack("partnership-steps", "Partnership steps", [
        partnershipCards[0],
        stack("partnership-followup", "Collaborate and launch", partnershipCards.slice(1), {
          maxWidth: 345, gap: 22, marginRight: 2, responsive: { mobile: { gap: 16, marginRight: 0 } },
        }),
      ], {
        direction: "Horizontal", alignItems: "end", justifyContent: "space-between", gap: 22,
        responsive: {
          tablet: { direction: "Horizontal" },
          mobile: { direction: "Vertical", alignItems: "start", gap: 16 },
        },
      }),
    ], {
      maxWidth: 1360, align: "center", minHeight: 599, justifyContent: "space-between", gap: 12,
      responsive: { tablet: { minHeight: 514, gap: 22 }, mobile: { minHeight: 0, gap: 28 } },
    }),
  ], { ...landscape(asset("process"), "right bottom"), cssClass: "noma-process", maxWidth: 0, minHeight: 800, paddingBottom: 101,
    responsive: {
      tablet: { minHeight: 650, backgroundPosition: "center bottom" },
      mobile: { minHeight: 0, backgroundPosition: "center bottom" },
    },
  }),
  section("inquiry", "Let’s Collaborate", [
    columns("advertise-form-columns", [
      introPhoto("collaborate", "Let’s Collaborate", "Tell us about your brand and advertising goals. Together, we can explore the right opportunities to connect with our audience.",
        asset("collaborate"), "Two people meeting across a table"),
      inquiryForm("advertise"),
    ], [42, 58], { gap: 80 }),
  ], { minHeight: 822, responsive: { tablet: { minHeight: 0 }, mobile: { minHeight: 0 } } }),
]);

const team = [
  ["Olivia Bennett", "Founder & Editor-in-Chief", "designer"],
  ["Ethan Walker", "Head of Content & Storytelling", "editor"],
  ["Sophia Mitchell", "Creative Director", "researcher"],
  ["Noah Hayes", "Community & Partnerships Lead", "traveler"],
] as const;

export const about = page("about", "About us", "/about", [
  hero("about", "About us", "Introduce your brand to engaged readers through thoughtful advertising and meaningful editorial partnerships.",
    asset("advertise"), "center 36%"),
  section("our-story", "Our story", [
    columns("story-columns", [
      stack("story-beginning", "How Noma began", [
        copy("story-opening", "NOMA began with a simple belief: the most meaningful experiences often lie beyond the familiar.", { fontSize: 29, color: ink }),
        photo("story-team", asset("conversation"), "Colleagues sharing ideas around a table", 271),
      ], { gap: 40 }),
      stack("story-purpose", "Our purpose", [
        photo("story-editorial", asset("audience"), "People reviewing a layout together", 271),
        copy("story-detail", "We share stories of exploration, meaningful experiences, and the beauty of discovering the world around us. NOMA is for the endlessly curious and those who believe there is always more to discover.",
          { fontSize: 29, color: ink }),
      ], { gap: 40 }),
    ], [39, 61], { gap: 56 }),
  ], { minHeight: 683, responsive: { tablet: { minHeight: 0 }, mobile: { minHeight: 0 } } }),
  section("team", "Meet our team", [
    centered("team-intro", "Meet our team", "We are a collective of writers, explorers, photographers, and storytellers brought together by a shared passion for discovery."),
    columns("team-portraits", team.map(([name, role, image], i) => stack(`team-${i}`, name, [
      photo(`team-image-${i}`, `/template-images/journia/team-${image}.webp`, `Sample portrait for ${name}`, 329,
        { cssClass: "noma-portrait", responsive: { tablet: { height: 245 }, mobile: { height: 192 } } }),
      heading(`team-name-${i}`, name, { fontSize: 24, minFontSize: 18, letterSpacing: 0, align: "center" }, "h3"),
      copy(`team-role-${i}`, role, { fontSize: 15, align: "center" }),
    ], { gap: 10 })), [25, 25, 25, 25], { gap: 28 }, [25, 25, 25, 25], [50, 50]),
  ], { minHeight: 834, responsive: { tablet: { minHeight: 0 }, mobile: { minHeight: 0 } } }),
]);

export const contact = page("contact", "Contact", "/contact", [
  hero("contact", "Contact", "Have a question, an idea, or something worth sharing? Connect with our team and let's start a meaningful conversation.",
    asset("contact"), "center 66%"),
  section("contact-details", "Contact Noma", [
    columns("contact-form-columns", [
      stack("contact-info", "Contact information", [
        ...[["Email", "hello@example.com"], ["Phone", "+1 (212) 555-0142"], ["Address", "New York, NY, United States"]].map(([label, value]) =>
          stack(`contact-${label.toLowerCase()}`, label, [
            heading(`contact-label-${label.toLowerCase()}`, label, { fontSize: 18, minFontSize: 18, letterSpacing: 0 }, "h3"),
            copy(`contact-value-${label.toLowerCase()}`, value),
          ], { gap: 6 })),
        photo("contact-photo", asset("collaborate"), "People meeting in an office", 335, { maxWidth: 350,
          responsive: { tablet: { height: 245 }, mobile: { height: 215 } } }),
      ], { gap: 24 }),
      inquiryForm("contact"),
    ], [37, 63], { gap: 55 }),
  ], { minHeight: 822, responsive: { tablet: { minHeight: 0 }, mobile: { minHeight: 0 } } }),
]);

const policy = [
  ["Information We Collect", "We may collect certain information when you interact with our website or subscribe to our newsletter. This information may include:", "Your name and email address. Information submitted through contact forms. Newsletter subscription preferences. Website usage and browsing information. Device and browser information. Information collected through cookies and similar technologies."],
  ["Newsletter Subscriptions", "When you subscribe to our newsletter, we use your email address to deliver articles, updates, insights, and other relevant content directly to your inbox. You can unsubscribe at any time by clicking the unsubscribe option included in our newsletter emails or by contacting us directly."],
  ["Cookies & Tracking Technologies", "Our website may use cookies and similar technologies to enhance your browsing experience, understand website performance, and remember your preferences. You can manage or disable cookies through your browser settings. However, some website features may not function as intended if certain cookies are disabled."],
  ["Sharing Your Information", "We may share limited information with trusted third-party service providers who help us operate our website, deliver newsletters, analyze performance, or provide other essential services. We may also disclose information when required by applicable law or when necessary to protect our rights, users, and services."],
  ["Data Security", "We take reasonable technical and organizational measures to protect your personal information against unauthorized access, misuse, loss, or disclosure. While we work to maintain a secure environment, no method of online transmission or electronic storage can guarantee complete security."],
  ["Third-Party Links", "Our website and newsletters may contain links to external websites, articles, resources, or services. We are not responsible for the privacy practices or content of third-party websites. We encourage you to review their privacy policies before sharing personal information."],
  ["Your Privacy Rights", "Depending on your location and applicable privacy laws, you may have the right to:", "Access your personal information. Request corrections to inaccurate information. Request deletion of your personal data. Withdraw consent where applicable. Opt out of certain communications. Request restrictions on certain data processing activities."],
  ["Data Retention", "We retain personal information only for as long as reasonably necessary to fulfill the purposes outlined in this Privacy Policy, comply with applicable legal obligations, and maintain our services."],
  ["Children's Privacy", "Our website and newsletter are intended for a general audience and are not specifically directed toward children. If we become aware that we have collected personal information from a child without any required authorization, we will take appropriate steps to address it."],
  ["Contact Us", "If you have any questions, concerns, or requests regarding this Privacy Policy or the handling of your personal information, please get in touch."],
];

export const privacy = page("privacy", "Privacy policy", "/privacy", [
  hero("privacy", "Privacy policy", "Learn how we collect, use, and protect your personal information while ensuring transparency and respecting your privacy.",
    asset("footer"), "center 43%"),
  section("privacy-copy", "Privacy policy text", [
    copy("privacy-intro", "This Privacy Policy explains how we handle your information when you visit our website, subscribe to our newsletter, or interact with our content."),
    ...policy.map(([title, ...paragraphs], i) => stack(`policy-section-${i}`, title, [
      heading(`policy-title-${i}`, title, { fontSize: 27, minFontSize: 23, letterSpacing: -.4 }),
      ...paragraphs.map((paragraph, j) => copy(`policy-copy-${i}-${j}`, paragraph, { fontSize: 17, lineHeight: 1.55 })),
      ...(i === policy.length - 1 ? [copy("privacy-contact", "Email: privacy@example.com\nOffice: New York, NY, United States")] : []),
    ], { gap: 15 })),
  ], { maxWidth: 746, gap: 42, minHeight: 2850, responsive: { tablet: { minHeight: 0 }, mobile: { minHeight: 0 } } }),
]);
