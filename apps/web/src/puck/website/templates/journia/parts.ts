import type { ComponentData } from "@puckeditor/core";
import type { BlockStyle } from "../../../../components/editor/mock-data";
import { logoipsumHeader } from "../logoipsum/document.ts";
import { journiaAssets as a } from "./assets.ts";
import { block, button, dark, grid, group, heading, ink, paper, section, text } from "./blocks.ts";

const nav = [
  { label: "Home", href: "/", pageId: "home" },
  { label: "Advertise", href: "/advertise", pageId: "advertise" },
  { label: "Newsletter", href: "/newsletter", pageId: "newsletter" },
  { label: "About", href: "/about", pageId: "about" },
  { label: "Contact", href: "/advertise#inquiry", pageId: "advertise" },
];
export const menu = (id: string, items = nav, color = ink, layout = "horizontal", cssClass?: string) =>
  block(
    "Menu",
    id,
    id,
    { fontSize: 14, color, widthMode: "Hug", cssClass },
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
      { widthMode: "Fixed", width: 26, alt: "Journia", heightMode: "Fixed", height: 26, fit: "Contain" },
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
const [headerBar] = logoipsumHeader.content;
const [, headerMenu, headerSubscribe, headerAccount] = headerBar.props.content as ComponentData[];

export const header = {
  ...logoipsumHeader,
  content: [
    {
      ...headerBar,
      props: {
        ...headerBar.props,
        id: "journia-header",
        name: "Journia header",
        anchor: "header",
        style: {
          ...(headerBar.props.style as BlockStyle),
          cssClass: "journia-header", background: paper, alignItems: "center", paddingTop: 12, paddingBottom: 12,
        },
        content: [
          brand,
          {
            ...headerMenu,
            props: {
              ...headerMenu.props,
              id: "journia-Main navigation", items: nav,
              style: { ...headerMenu.props.style, color: ink, cssClass: "journia-nav" },
              theme: { ...headerMenu.props.theme, activeColor: ink, hoverColor: ink, popupBackground: paper, popupColor: ink },
            },
          },
          group("header-actions", "Reader actions", [
            {
              ...headerSubscribe,
              props: {
                ...headerSubscribe.props,
                id: "journia-header-subscribe", pageId: "home",
                style: { ...headerSubscribe.props.style, url: "/#subscribe", color: ink, background: paper },
                hover: { ...headerSubscribe.props.hover, background: ink, borderColor: ink },
              },
            },
            {
              ...headerAccount,
              props: {
                ...headerAccount.props,
                id: "journia-account",
                style: { ...headerAccount.props.style, color: ink },
              },
            },
          ], {
            direction: "Horizontal", widthMode: "Hug", alignItems: "center", gap: 8,
            responsive: { mobile: { direction: "Horizontal", widthMode: "Hug", gap: 4 } },
          }),
        ],
      },
    },
  ],
};
export const footer = {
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
          { ...grid(), align: "center", alignItems: "start", maxWidth: 1200, gap: 70, responsive: { mobile: { gap: 30 } } },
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
          { ...grid(), align: "center", maxWidth: 1200, borderTopWidth: 1, borderColor: "#456070", paddingTop: 26 },
        ),
      ],
      { ...dark, maxWidth: 0, gradientAngle: 180, paddingTop: 60, paddingBottom: 34, cssClass: "journia-footer" },
    ),
  ],
};

