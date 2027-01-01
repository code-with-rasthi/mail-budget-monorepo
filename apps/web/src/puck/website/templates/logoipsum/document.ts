import { logoipsumAssets as a } from "./assets.ts";
import { accountWidgetProps } from "../../model.ts";
import { logoipsumHighlights } from "./highlights.ts";
import { logoipsumGoodReads } from "./good-reads.ts";
import { logoipsumCuriosity } from "./curiosity.ts";
import { logoipsumAboutSections } from "./about.ts";
import { logoipsumTeam, logoipsumTeamPortraits } from "./team.ts";
import { logoipsumBeliefs, logoipsumBeliefsCss } from "./beliefs.ts";
import { logoipsumFeaturedNews } from "./featured-news.ts";
import { logoipsumNewsletterPage } from "./newsletter-archive.ts";
import { logoipsumContactPage } from "./contact.ts";
import { logoipsumPrivacyPage } from "./privacy.ts";
import { logoipsumAdvertisePage } from "./advertise.ts";
import {
  block as b,
  container,
  section,
  text,
  heading,
  sitePart,
  pageRoot,
  type TemplateDocument,
} from "./blocks.ts";
import type { ComponentData } from "@puckeditor/core";
import type { BlockStyle } from "../../../../components/editor/mock-data";

export const logoipsumMenu = [
  { label: "Home", href: "/", pageId: "home" },
  { label: "Advertise", href: logoipsumAdvertisePage.path, pageId: logoipsumAdvertisePage.id },
  { label: "Newsletter", href: logoipsumNewsletterPage.path, pageId: logoipsumNewsletterPage.id },
  { label: "About", href: "/about", pageId: "about" },
  { label: "Contact", href: logoipsumContactPage.path, pageId: logoipsumContactPage.id },
];
const menuTheme = {
  activeColor: "#102A3A",
  hoverColor: "#7B3030",
  popupBackground: "#FFFFFF",
  popupColor: "#283640",
  popupRadius: 6,
  gap: 30,
};
export const logoipsumSignupTheme = {
  background: "#FFFFFF",
  inputColor: "#102A3A",
  placeholderColor: "#76838D",
  buttonBackground: "#7B3030",
  buttonColor: "#FFFFFF",
  radius: 6,
  buttonRadius: 3,
  inputSize: 14,
  buttonSize: 14,
};
const signup = (id: string, name: string, style: Partial<BlockStyle> = {}, footer = false) =>
  b(
    "SubscribeForm",
    id,
    name,
    { widthMode: "Fixed", width: 525, ...style },
    {
      placeholder: "Email address",
      label: "Subscribe",
      compact: false,
      layout: "auto",
      showIcon: false,
      icon: "",
      theme: footer
        ? {
            ...logoipsumSignupTheme,
            background: "#8D6562",
            inputColor: "#FFFFFF",
            placeholderColor: "#F0DEDA",
            buttonBackground: "#FFFFFF",
            buttonColor: "#381311",
            inputSize: 13,
            buttonSize: 12,
          }
        : logoipsumSignupTheme,
      hover: { enabled: true, background: footer ? "#F4E8E2" : "#53201F", duration: 180 },
    },
  );

export const logoipsumHeader: TemplateDocument = {
  root: { props: { title: "Global header", partOnly: true } },
  content: [
    container(
      "logoipsum-header",
      "Header bar",
      [
        b(
          "Logo",
          "logoipsum-header-logo",
          "Header logo",
          {
            widthMode: "Fixed",
            width: 150,
            alt: "Logoipsum",
            responsive: { tablet: { width: 140 }, mobile: { width: 116 } },
          },
          { src: a.logo, href: "/" },
        ),
        b(
          "Menu",
          "logoipsum-header-menu",
          "Main navigation",
          { fontSize: 12, color: "#283640" },
          {
            items: logoipsumMenu,
            layout: "horizontal",
            theme: menuTheme,
          },
        ),
        b(
          "Button",
          "logoipsum-header-subscribe",
          "Header subscribe",
          {
            widthMode: "Hug",
            paddingTop: 12,
            paddingRight: 24,
            paddingBottom: 12,
            paddingLeft: 24,
            radius: 4,
            fontSize: 12,
            color: "#525A60",
            background: "#FFFFFF",
            borderWidth: 1,
            borderColor: "#B8BABC",
            label: "Subscribe",
            url: "#subscribe",
            responsive: {
              mobile: {
                paddingTop: 10,
                paddingRight: 14,
                paddingBottom: 10,
                paddingLeft: 14,
                fontSize: 12,
              },
            },
          },
          {
            icon: "none",
            hover: {
              enabled: true,
              background: "#7B3030",
              color: "#FFFFFF",
              borderColor: "#7B3030",
              duration: 180,
            },
          },
        ),
        {
          type: "Account",
          props: {
            ...accountWidgetProps({ color: "#283640", fontSize: 12 }),
            id: "logoipsum-header-account",
          },
        },
      ],
      {
        maxWidth: 1440,
        align: "center",
        direction: "Horizontal",
        verticalAlign: "middle",
        gap: 28,
        paddingTop: 0,
        paddingRight: 40,
        paddingBottom: 24,
        paddingLeft: 40,
        background: "#FFFFFF",
        responsive: {
          tablet: { direction: "Horizontal", paddingLeft: 32, paddingRight: 32, gap: 18 },
          mobile: { direction: "Horizontal", paddingLeft: 12, paddingRight: 12, gap: 6 },
        },
      },
    ),
  ],
};

export const logoipsumHero: ComponentData = section(
  "logoipsum-hero",
  "Logoipsum hero",
  [
    b(
      "Button",
      "logoipsum-explore",
      "Explore articles",
      {
        position: "absolute",
        top: "94px",
        left: "40px",
        widthMode: "Hug",
        zIndex: 2,
        paddingTop: 8,
        paddingRight: 14,
        paddingBottom: 8,
        paddingLeft: 14,
        radius: 99,
        borderWidth: 1,
        borderColor: "#8C969E",
        color: "#FFFFFF",
        fontSize: 12,
        label: "Explore Articles",
        url: logoipsumNewsletterPage.path,
        responsive: {
          tablet: { top: "42px", left: "32px" },
          mobile: { top: "40px", left: "24px" },
        },
      },
      {
        pageId: logoipsumNewsletterPage.id,
        icon: "none",
        hover: {
          enabled: true,
          background: "#FFFFFF",
          color: "#102A3A",
          borderColor: "#FFFFFF",
          duration: 180,
        },
      },
    ),
    container(
      "logoipsum-hero-content",
      "Hero content",
      [
        heading(
          "logoipsum-hero-title",
          "Better ideas.\nMeaningful\nexperiences.",
          {
            fontSize: 58,
            color: "#FFFFFF",
            lineHeight: 1.04,
            letterSpacing: -2.4,
            weight: "Medium",
            responsive: { tablet: { fontSize: 50 }, mobile: { fontSize: 43, letterSpacing: -1.7 } },
          },
          "h1",
        ),
        signup("logoipsum-hero-signup", "Hero signup", { widthMode: "Fill" }),
      ],
      {
        maxWidth: 525,
        gap: 32,
        zIndex: 2,
        responsive: { tablet: { maxWidth: 470 }, mobile: { gap: 26, maxWidth: 0 } },
      },
    ),
    text("logoipsum-hero-caption", "Great reads. Straight to your inbox.", {
      position: "absolute",
      bottom: "42px",
      left: "40px",
      widthMode: "Hug",
      maxWidth: 360,
      fontSize: 14,
      color: "#FFFFFF",
      zIndex: 2,
      responsive: {
        tablet: { left: "32px", maxWidth: 340 },
        mobile: { left: "24px", bottom: "225px", maxWidth: 240, fontSize: 13 },
      },
    }),
    container(
      "logoipsum-hero-inset",
      "Hero inset card",
      [
        text(
          "logoipsum-hero-description",
          "Bringing ideas to life through thoughtful solutions, fresh perspectives, and meaningful connections.",
          { color: "#6A7588", fontSize: 16, lineHeight: 1.35 },
        ),
        b(
          "RichText",
          "logoipsum-hero-read-more",
          "Read more",
          { fontSize: 13, color: "#6A7588", widthMode: "Hug" },
          { html: '<p><a href="/about">Read more</a></p>', accentColor: "#6A7588" },
        ),
      ],
      {
        position: "absolute",
        bottom: "0px",
        right: "0px",
        widthMode: "Fixed",
        width: 430,
        background: "#FFFFFF",
        paddingTop: 32,
        paddingRight: 40,
        paddingBottom: 28,
        paddingLeft: 40,
        radiusTopLeft: 14,
        minHeight: 156,
        gap: 16,
        zIndex: 3,
        responsive: {
          tablet: {
            width: 310,
            paddingTop: 26,
            paddingRight: 28,
            paddingBottom: 24,
            paddingLeft: 28,
          },
          mobile: {
            widthMode: "Fill",
            maxWidth: 0,
            left: "0px",
            paddingTop: 26,
            paddingRight: 24,
            paddingBottom: 26,
            paddingLeft: 24,
            radiusTopRight: 14,
            minHeight: 180,
          },
        },
      },
    ),
  ],
  {
    outerGutter: true,
    maxWidth: 1440,
    align: "center",
    minHeight: 640,
    clip: true,
    radius: 14,
    background: "#0C1D2A",
    backgroundType: "image",
    backgroundImage: a.hero,
    backgroundSize: "cover",
    backgroundPosition: "center center",
    backgroundRepeat: "no-repeat",
    paddingTop: 88,
    paddingRight: 40,
    paddingBottom: 240,
    paddingLeft: 196,
    responsive: {
      tablet: {
        paddingTop: 120,
        paddingLeft: 80,
        paddingRight: 32,
        paddingBottom: 230,
        minHeight: 650,
      },
      mobile: {
        paddingTop: 112,
        paddingLeft: 24,
        paddingRight: 24,
        paddingBottom: 300,
        minHeight: 780,
        backgroundPosition: "59% center",
      },
    },
  },
  "home",
);

const photo = (id: string, name: string, src: string, alt: string, style: Partial<BlockStyle>) =>
  b(
    "Image",
    id,
    name,
    {
      widthMode: "Fixed",
      heightMode: "Fixed",
      fit: "Cover",
      clip: true,
      radius: 4,
      position: "absolute",
      zIndex: 1,
      alt,
      ...style,
    },
    { src },
  );
const footerMenu = (
  id: string,
  title: string,
  items: { label: string; href: string; pageId?: string }[],
) =>
  container(
    id,
    title,
    [
      text(`${id}-title`, title, { fontSize: 13, color: "#FFFFFF" }),
      b(
        "Menu",
        `${id}-links`,
        title,
        { fontSize: 12, color: "#EBD7D3", lineHeight: 1.8 },
        {
          items,
          layout: "vertical",
          theme: { ...menuTheme, activeColor: "#FFFFFF", hoverColor: "#FFFFFF", gap: 8 },
        },
      ),
    ],
    { gap: 18 },
  );

export const logoipsumFooter: TemplateDocument = {
  root: { props: { title: "Global footer", partOnly: true } },
  content: [
    section(
      "logoipsum-footer",
      "Footer with subscription CTA",
      [
        section(
          "logoipsum-footer-cta",
          "Newsletter subscription",
          [
            photo(
              "logoipsum-footer-magazine",
              "Editorial magazine",
              a.magazine,
              "An open editorial magazine on a wooden table",
              {
                left: "0px",
                top: "128px",
                width: 180,
                height: 220,
                responsive: {
                  tablet: { width: 120, height: 148, top: "94px" },
                  mobile: { width: 76, height: 94, top: "24px" },
                },
              },
            ),
            photo(
              "logoipsum-footer-reader",
              "Reader by the window",
              a.reader,
              "A reader enjoying a magazine by the window",
              {
                right: "8px",
                top: "8px",
                width: 180,
                height: 150,
                responsive: {
                  tablet: { width: 126, height: 106 },
                  mobile: { width: 88, height: 74, right: "0px" },
                },
              },
            ),
            photo(
              "logoipsum-footer-coffee",
              "Coffee and magazine",
              a.coffee,
              "Coffee beside an open magazine in warm sunlight",
              {
                right: "48px",
                bottom: "48px",
                width: 180,
                height: 150,
                responsive: {
                  tablet: { width: 126, height: 106, right: "8px", bottom: "28px" },
                  mobile: { width: 80, height: 68, bottom: "18px", right: "0px" },
                },
              },
            ),
            container(
              "logoipsum-footer-cta-content",
              "Subscription content",
              [
                text("logoipsum-footer-eyebrow", "✦  Let’s stay connected", {
                  align: "center",
                  fontSize: 12,
                  color: "#F5E5E0",
                  letterSpacing: 0.2,
                }),
                heading(
                  "logoipsum-footer-title",
                  "Get inspiring stories, fresh insights,\nand ideas worth sharing, delivered\ndirectly to your inbox.",
                  {
                    align: "center",
                    color: "#FFFFFF",
                    fontSize: 38,
                    fluidText: true,
                    minFontSize: 34,
                    lineHeight: 1.15,
                    letterSpacing: -1.2,
                    responsive: {
                      tablet: { fontSize: 32, fluidText: false },
                      mobile: { fontSize: 29, letterSpacing: -0.9 },
                    },
                  },
                ),
                signup(
                  "logoipsum-footer-signup",
                  "Footer signup",
                  {
                    width: 440,
                    align: "center",
                    maxWidth: 440,
                    responsive: { mobile: { widthMode: "Fill", maxWidth: 0 } },
                  },
                  true,
                ),
              ],
              {
                maxWidth: 700,
                align: "center",
                gap: 28,
                zIndex: 2,
                paddingTop: 140,
                paddingBottom: 144,
                responsive: {
                  tablet: { maxWidth: 540, paddingTop: 160 },
                  mobile: { paddingTop: 150, paddingBottom: 120, gap: 24 },
                },
              },
            ),
          ],
          { minHeight: 600, gap: 0, responsive: { mobile: { minHeight: 650 } } },
          "subscribe",
        ),
        container("logoipsum-footer-divider", "Footer divider", [], {
          heightMode: "Fixed",
          height: 1,
          background: "#FFFFFF",
          opacity: 14,
          clip: true,
        }),
        container(
          "logoipsum-footer-details",
          "Publication and links",
          [
            container(
              "logoipsum-footer-brand",
              "Publication identity",
              [
                b(
                  "Logo",
                  "logoipsum-footer-logo",
                  "Footer logo",
                  { widthMode: "Fixed", width: 128, alt: "Logoipsum" },
                  { src: a.logoLight, href: "/" },
                ),
                heading(
                  "logoipsum-footer-tagline",
                  "Fresh ideas. Thoughtful\nstories. A world worth\nexploring.",
                  {
                    fontSize: 40,
                    color: "#FFFFFF",
                    maxWidth: 440,
                    lineHeight: 1.08,
                    responsive: { tablet: { fontSize: 36 }, mobile: { fontSize: 31 } },
                  },
                ),
              ],
              { gap: 36 },
            ),
            container(
              "logoipsum-footer-navigation",
              "Footer navigation",
              [
                footerMenu("logoipsum-footer-quick-links", "Quick links", [
                  { label: "Home", href: "/", pageId: "home" },
                  { label: "About us", href: "/about", pageId: "about" },
                  { label: "Services", href: "/services" },
                  { label: "Our team", href: "#team", pageId: "about" },
                  { label: "Contact", href: logoipsumContactPage.path, pageId: logoipsumContactPage.id },
                ]),
                footerMenu("logoipsum-footer-legal", "Legal", [
                  { label: "Privacy policy", href: logoipsumPrivacyPage.path, pageId: logoipsumPrivacyPage.id },
                  { label: "Terms & conditions", href: "/terms" },
                ]),
                container(
                  "logoipsum-footer-contact",
                  "Contact",
                  [
                    text("logoipsum-contact-title", "Contact", { color: "#FFFFFF", fontSize: 13 }),
                    b(
                      "RichText",
                      "logoipsum-contact-details",
                      "Contact details",
                      { color: "#EBD7D3", fontSize: 12, lineHeight: 2.2 },
                      {
                        html: '<p><a href="mailto:hello@example.com">hello@example.com</a></p><p>+1 (000) 000-0000</p><p>Your city, Country</p>',
                        accentColor: "#EBD7D3",
                      },
                    ),
                  ],
                  { gap: 18 },
                ),
              ],
              {
                direction: "Grid",
                columns: 3,
                gap: 28,
                responsive: { tablet: { columns: 3 }, mobile: { columns: 2, gap: 30 } },
              },
            ),
          ],
          {
            direction: "Horizontal",
            gap: 64,
            paddingTop: 40,
            paddingBottom: 40,
            responsive: {
              tablet: { direction: "Vertical", gap: 44 },
              mobile: { gap: 36, paddingTop: 32, paddingBottom: 32 },
            },
          },
        ),
        container("logoipsum-footer-divider-bottom", "Copyright divider", [], {
          heightMode: "Fixed",
          height: 1,
          background: "#FFFFFF",
          opacity: 14,
          clip: true,
        }),
        container(
          "logoipsum-footer-bottom",
          "Copyright and social links",
          [
            text("logoipsum-copyright", "© 2026 Logoipsum. All rights reserved.", {
              fontSize: 12,
              color: "#F0DAD5",
            }),
            container(
              "logoipsum-footer-social",
              "Social profiles",
              [
                ...(
                  [
                    ["Instagram", a.instagram, "https://www.instagram.com/"],
                    ["LinkedIn", a.linkedin, "https://www.linkedin.com/"],
                    ["Facebook", a.facebook, "https://www.facebook.com/"],
                  ] as const
                ).map(([name, src, href]) =>
                  b(
                    "Logo",
                    `logoipsum-social-${name.toLowerCase()}`,
                    name,
                    {
                      widthMode: "Fixed",
                      width: 36,
                      padding: 10,
                      borderWidth: 1,
                      borderColor: "#BF9290",
                      radius: 99,
                      alt: name,
                    },
                    { src, href },
                  ),
                ),
              ],
              {
                direction: "Horizontal",
                widthMode: "Hug",
                gap: 8,
                responsive: {
                  tablet: { direction: "Horizontal" },
                  mobile: { direction: "Horizontal" },
                },
              },
            ),
          ],
          {
            direction: "Horizontal",
            verticalAlign: "middle",
            gap: 24,
            paddingTop: 28,
            responsive: {
              tablet: { direction: "Horizontal" },
              mobile: { direction: "Vertical", gap: 20 },
            },
          },
        ),
      ],
      {
        outerGutter: true,
        maxWidth: 1440,
        align: "center",
        radius: 6,
        paddingRight: 44,
        paddingLeft: 44,
        paddingBottom: 36,
        marginBottom: 16,
        background: "#351211",
        backgroundType: "gradient",
        gradientTo: "#7B3030",
        gradientAngle: 135,
        responsive: {
          tablet: { paddingLeft: 32, paddingRight: 32 },
          mobile: { paddingLeft: 24, paddingRight: 24, paddingBottom: 28 },
        },
      },
      "footer",
    ),
  ],
};

export const logoipsumHome: TemplateDocument = {
  root: { props: pageRoot("Logoipsum") },
  content: [
    sitePart("header", "logoipsum-home-header"),
    logoipsumHero,
    logoipsumHighlights,
    logoipsumGoodReads,
    logoipsumCuriosity,
    logoipsumFeaturedNews,
    sitePart("footer", "logoipsum-home-footer", {
      marginTop: 96,
      responsive: { mobile: { marginTop: 64 } },
    }),
  ],
};
function blankPage(id: string, title: string): TemplateDocument {
  return {
    root: { props: pageRoot(title) },
    content: [
      sitePart("header", `logoipsum-${id}-header`),
      section(`logoipsum-${id}-content`, "Your content", [], { minHeight: 350, padding: 32 }),
      sitePart("footer", `logoipsum-${id}-footer`),
    ],
  };
}
export const logoipsumBlank = blankPage("blank", "Blank page");
export const logoipsumAboutPage = {
  id: "about",
  name: "About",
  path: "/about",
  data: {
    root: { props: { ...pageRoot("About"), customCss: logoipsumBeliefsCss } },
    content: [
      sitePart("header", "logoipsum-about-header"),
      ...logoipsumAboutSections,
      logoipsumBeliefs,
      logoipsumTeam,
      logoipsumTeamPortraits,
      sitePart("footer", "logoipsum-about-footer"),
    ],
  } satisfies TemplateDocument,
};
