import { logoipsumAssets } from "./assets.ts";
import { block, container, heading, pageRoot, section, sitePart, text, type TemplateDocument } from "./blocks.ts";

const ink = "#061B29";
const muted = "#5D687D";
const burgundy = "#742D2C";

const privacyHero = section(
  "logoipsum-privacy-hero",
  "Privacy hero",
  [
    container(
      "logoipsum-privacy-hero-image",
      "Glass sphere banner",
      [
        heading("logoipsum-privacy-title", "Privacy\nPolicy", {
          color: "#FFFFFF",
          fontSize: 65,
          lineHeight: 1.08,
          letterSpacing: -2.8,
          responsive: {
            tablet: { fontSize: 48, letterSpacing: -2 },
            mobile: { fontSize: 38, letterSpacing: -1.4 },
          },
        }, "h1"),
      ],
      {
        background: "#201711",
        backgroundType: "image",
        backgroundImage: logoipsumAssets.privacyHero,
        backgroundPosition: "center center",
        radius: 14,
        minHeight: 490,
        paddingTop: 92,
        paddingRight: 38,
        paddingBottom: 128,
        paddingLeft: 148,
        responsive: {
          tablet: { minHeight: 358, paddingTop: 68, paddingBottom: 98, paddingLeft: 56 },
          mobile: {
            minHeight: 245,
            paddingTop: 56,
            paddingRight: 22,
            paddingBottom: 36,
            paddingLeft: 22,
            backgroundOpacity: 68,
          },
        },
      },
    ),
    container(
      "logoipsum-privacy-intro-card",
      "Privacy introduction",
      [
        text(
          "logoipsum-privacy-intro",
          "Your privacy matters to us. This policy explains what information we collect when you visit our website or subscribe to our newsletter, how we use it, and the choices you have.",
          { color: muted, fontSize: 18, lineHeight: 1.38, responsive: { mobile: { fontSize: 16 } } },
        ),
      ],
      {
        widthMode: "Fixed",
        width: 480,
        position: "absolute",
        bottom: "0px",
        right: "0px",
        radiusTopLeft: 14,
        background: "#FFFFFF",
        padding: 40,
        responsive: {
          tablet: { width: 320, padding: 25 },
          mobile: { position: "relative", widthMode: "Fill", radiusTopLeft: 0, padding: 20 },
        },
      },
    ),
  ],
  { outerGutter: true, maxWidth: 1440, align: "center", gap: 0 },
);

const policySections = [
  {
    id: "information-collected",
    title: "Information We Collect",
    html: "<p>We collect information when you subscribe, get in touch, or use the website. Examples of information to describe here include:</p>"
      + "<ul><li>[Subscription details, such as email address and name]</li>"
      + "<li>[Information you include when contacting us]</li>"
      + "<li>[Website usage or device information, if collected]</li></ul>",
  },
  {
    id: "information-use",
    title: "How We Use Your Information",
    html: "<p>We use the information we collect for [list the purposes that apply to your publication]. Common examples include:</p>"
      + "<ul><li>Delivering the newsletter and managing subscriptions.</li>"
      + "<li>Responding to messages and requests.</li>"
      + "<li>Understanding and improving the website and newsletter.</li></ul>",
  },
  {
    id: "subscriptions",
    title: "Newsletter Subscriptions",
    html: "<p>When you sign up, we collect [subscription information] to deliver [newsletter name]. "
      + "You can manage your subscription by [describe the unsubscribe or preferences process].</p>",
  },
  {
    id: "cookies",
    title: "Cookies & Tracking Technologies",
    html: "<p>We use [cookies and similar technologies used on your website or in your newsletter] for [their purposes]. "
      + "You can manage your preferences through [available settings or controls].</p>",
  },
  {
    id: "sharing",
    title: "Sharing Your Information",
    html: "<p>We share [types of information] with [service providers or other recipients] to [describe why the information is shared]. "
      + "[Describe any other situations where information may be shared.]</p>",
  },
  {
    id: "security",
    title: "Data Security",
    html: "<p>We protect the information we handle through [describe the safeguards your publication uses]. "
      + "If you have a security concern, contact [the appropriate contact or reporting channel].</p>",
  },
  {
    id: "third-party-links",
    title: "Third-Party Links",
    html: "<p>Our articles and newsletters may link to other websites. When you follow a link, the destination website’s own privacy practices apply.</p>",
  },
  {
    id: "rights",
    title: "Your Privacy Rights",
    html: "<p>Depending on where you live, you may have choices about how your information is handled. "
      + "[Describe the rights that apply to your readers and how to submit a request.]</p>",
  },
  {
    id: "retention",
    title: "Data Retention",
    html: "<p>We keep [types of information] for [retention periods or criteria]. "
      + "[Explain what happens to the information after that period or after a subscription ends.]</p>",
  },
  {
    id: "children",
    title: "Children’s Privacy",
    html: "<p>[Describe the intended audience for your website and newsletter and how you handle information about children.]</p>",
  },
  {
    id: "contact",
    title: "Contact Us",
    html: '<p>For questions or requests about this policy, email <a href="mailto:hello@example.com">hello@example.com</a>.</p>'
      + "<p>[Publication name and mailing address]</p>",
  },
];

const privacyBody = section(
  "logoipsum-privacy-body",
  "Privacy policy content",
  [
    text(
      "logoipsum-privacy-effective-date",
      "Effective date: [Date]. This sample is editable. Replace the example details with your publication’s practices before publishing.",
      { color: muted, fontSize: 15, lineHeight: 1.6 },
    ),
    ...policySections.map(({ id, title, html }) =>
      container(
        "logoipsum-privacy-" + id,
        title,
        [
          heading("logoipsum-privacy-" + id + "-title", title, {
            color: ink,
            fontSize: 28,
            lineHeight: 1.2,
            letterSpacing: -0.6,
            responsive: { mobile: { fontSize: 24, letterSpacing: -0.4 } },
          }),
          block(
            "RichText",
            "logoipsum-privacy-" + id + "-copy",
            title + " text",
            { color: "#34404A", fontSize: 16, lineHeight: 1.6 },
            { html, accentColor: burgundy },
          ),
        ],
        { gap: 10 },
      ),
    ),
  ],
  {
    align: "center",
    maxWidth: 800,
    cssClass: "logoipsum-privacy-copy",
    gap: 42,
    paddingTop: 64,
    paddingRight: 32,
    paddingBottom: 76,
    paddingLeft: 32,
    responsive: {
      tablet: { gap: 36, paddingTop: 48, paddingBottom: 60 },
      mobile: { gap: 30, paddingTop: 20, paddingRight: 22, paddingBottom: 44, paddingLeft: 22 },
    },
  },
);

export const logoipsumPrivacyPage = {
  id: "privacy",
  name: "Privacy Policy",
  path: "/privacy",
  data: {
    root: {
      props: {
        ...pageRoot("Privacy Policy"),
        customCss: ".logoipsum-privacy-copy ul { list-style: disc; padding-inline-start: 1.25em; }",
      },
    },
    content: [
      sitePart("header", "logoipsum-privacy-header"),
      privacyHero,
      privacyBody,
      sitePart("footer", "logoipsum-privacy-footer"),
    ],
  } satisfies TemplateDocument,
};
