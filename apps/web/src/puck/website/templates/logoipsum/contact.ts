import { defaultFormTheme, type FormField } from "../../builder-model.ts";
import { logoipsumAssets } from "./assets.ts";
import { block, container, heading, pageRoot, section, sitePart, text, type TemplateDocument } from "./blocks.ts";

const ink = "#061B29";
const muted = "#5D687D";
const burgundy = "#742D2C";
const formClass = "logoipsum-contact-form";

const contactHero = section(
  "logoipsum-contact-hero",
  "Contact hero",
  [
    container(
      "logoipsum-contact-hero-image",
      "City tower banner",
      [
        heading(
          "logoipsum-contact-hero-title",
          "Good\nconversations\nstart here.",
          {
            color: "#FFFFFF",
            fontSize: 65,
            lineHeight: 1.08,
            letterSpacing: -2.8,
            responsive: {
              tablet: { fontSize: 48, letterSpacing: -2 },
              mobile: { fontSize: 38, letterSpacing: -1.4 },
            },
          },
          "h1",
        ),
      ],
      {
        background: "#101F35",
        backgroundType: "image",
        backgroundImage: logoipsumAssets.newsletterHero,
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
            backgroundOpacity: 65,
          },
        },
      },
    ),
    container(
      "logoipsum-contact-hero-inset",
      "Contact introduction",
      [
        text(
          "logoipsum-contact-intro",
          "Have a question, an idea, or something worth sharing? We’d love to hear from you. Let’s start a meaningful conversation.",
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

function contactDetail(id: string, label: string, value: string, href?: string) {
  const prefix = "logoipsum-contact-" + id;
  return container(
    prefix,
    label,
    [
      text(prefix + "-label", label, { color: ink, fontSize: 14, weight: "Medium" }),
      href
        ? block(
            "RichText",
            prefix + "-value",
            label + " link",
            { color: muted, fontSize: 14, lineHeight: 1.45 },
            { html: '<a href="' + href + '">' + value + "</a>", accentColor: muted },
          )
        : text(prefix + "-value", value, { color: muted, fontSize: 14, lineHeight: 1.45 }),
    ],
    { gap: 4 },
  );
}

const contactDetails = container(
  "logoipsum-contact-details-list",
  "Contact details",
  [
    container(
      "logoipsum-contact-direct",
      "Email and phone",
      [
        contactDetail("email", "Email", "hello@example.com", "mailto:hello@example.com"),
        contactDetail("phone", "Phone", "+1 (212) 555-0142", "tel:+12125550142"),
      ],
      {
        direction: "Grid",
        columns: 2,
        columnsTablet: 2,
        columnsMobile: 2,
        gap: 16,
        maxWidth: 400,
      },
    ),
    contactDetail("address", "Address", "125 Westbridge Avenue, Suite 402, New York, NY 10001, United States"),
  ],
  { gap: 26, maxWidth: 430 },
);

const formFields: FormField[] = [
  {
    id: "first-name",
    type: "text",
    label: "First name",
    placeholder: "Enter your first name",
    required: true,
    width: "half",
    options: [],
  },
  {
    id: "last-name",
    type: "text",
    label: "Last name",
    placeholder: "Enter your last name",
    required: true,
    width: "half",
    options: [],
  },
  {
    id: "email",
    type: "email",
    label: "Email address",
    placeholder: "Enter your email address",
    required: true,
    width: "full",
    options: [],
  },
  {
    id: "message",
    type: "textarea",
    label: "Your message",
    placeholder: "Tell us what’s on your mind...",
    required: true,
    width: "full",
    options: [],
  },
];

const contactSection = section(
  "logoipsum-contact-section",
  "Contact information and form",
  [
    container(
      "logoipsum-contact-information",
      "Contact information",
      [
        container(
          "logoipsum-contact-heading-group",
          "Contact section heading",
          [
            text("logoipsum-contact-label", "✱  Contact us", { color: burgundy, fontSize: 15, weight: "Medium" }),
            heading("logoipsum-contact-heading", "We’d love to hear\nfrom you.", {
              color: ink,
              fontSize: 44,
              lineHeight: 1.12,
              responsive: { tablet: { fontSize: 36 }, mobile: { fontSize: 32, letterSpacing: -1 } },
            }),
          ],
          { gap: 14 },
        ),
        contactDetails,
      ],
      { justifyContent: "space-between", gap: 42, responsive: { mobile: { gap: 28 } } },
    ),
    block(
      "Form",
      "logoipsum-contact-form",
      "Contact form",
      { cssClass: formClass, marginTop: 32, responsive: { tablet: { marginTop: 25 }, mobile: { marginTop: 0 } } },
      {
        fields: formFields,
        layout: "two-column",
        submitLabel: "Submit",
        theme: {
          ...defaultFormTheme,
          fieldColor: ink,
          placeholderColor: muted,
          labelColor: "#102A3A",
          borderColor: "#DDE1E6",
          focusColor: burgundy,
          buttonBackground: burgundy,
          buttonHover: "#542120",
          buttonRadius: 5,
          buttonPadding: 13,
          gap: 24,
        },
      },
    ),
  ],
  {
    align: "center",
    maxWidth: 1440,
    direction: "Grid",
    columns: 2,
    columnsTablet: 2,
    columnsMobile: 1,
    alignItems: "stretch",
    gap: 56,
    paddingTop: 58,
    paddingRight: 48,
    paddingBottom: 68,
    paddingLeft: 48,
    responsive: {
      tablet: { gap: 32, paddingTop: 42, paddingRight: 32, paddingBottom: 52, paddingLeft: 32 },
      mobile: { gap: 36, paddingTop: 24, paddingRight: 22, paddingBottom: 42, paddingLeft: 22 },
    },
  },
);

export const logoipsumContactPage = {
  id: "contact",
  name: "Contact",
  path: "/contact",
  data: {
    root: {
      props: {
        ...pageRoot("Contact"),
        customCss: "." + formClass + " form textarea[name] { min-height: clamp(140px, 15cqw, 204px); }",
      },
    },
    content: [
      sitePart("header", "logoipsum-contact-header"),
      contactHero,
      contactSection,
      sitePart("footer", "logoipsum-contact-footer"),
    ],
  } satisfies TemplateDocument,
};
