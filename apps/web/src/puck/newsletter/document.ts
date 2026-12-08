import type { NewsletterData } from "./model";
import { DEFAULT_EMAIL_IMAGE, emailStyle } from "./render";

export const initialNewsletter: NewsletterData = {
  root: {
    props: {
      subject: "A fresh perspective for your week",
      preheader: "A few good ideas, delivered with care.",
    },
  },
  content: [
    {
      type: "EmailHeader",
      props: {
        id: "email-header",
        name: "Publication header",
        text: "THE BUDGETLY LETTER",
        style: emailStyle({
          fontSize: 13,
          weight: "Bold",
          letterSpacing: 2,
          color: "#D76A4B",
          padding: 28,
        }),
      },
    },
    {
      type: "EmailText",
      props: {
        id: "email-title",
        name: "Lead heading",
        text: "A fresh perspective.\nA better kind of inbox.",
        style: emailStyle({
          fontSize: 32,
          weight: "Bold",
          lineHeight: 1.2,
          padding: 28,
        }),
      },
    },
    {
      type: "EmailText",
      props: {
        id: "email-intro",
        name: "Introduction",
        text: "Hello, curious reader.\n\nHere are a few stories and ideas worth making time for this week. Settle in, find something new, and make it your own.",
        style: emailStyle({ padding: 28, color: "#6F7B8F" }),
      },
    },
    {
      type: "EmailImage",
      props: {
        id: "email-image",
        name: "Featured image",
        src: DEFAULT_EMAIL_IMAGE,
        style: emailStyle({ padding: 28, alt: "A fresh perspective" }),
      },
    },
    {
      type: "EmailButton",
      props: {
        id: "email-button",
        name: "Read the latest",
        style: emailStyle({
          widthMode: "Hug",
          padding: 14,
          fontSize: 14,
          weight: "Bold",
          background: "#E8734F",
          color: "#FFFFFF",
          radius: 5,
          label: "Read the latest story →",
          url: "https://example.com/latest",
        }),
      },
    },
    {
      type: "EmailDivider",
      props: {
        id: "email-divider",
        name: "Story divider",
        style: emailStyle({ padding: 28, borderWidth: 1 }),
      },
    },
    {
      type: "EmailColumns",
      props: {
        id: "email-columns",
        name: "This week in two stories",
        style: emailStyle({ padding: 20, gap: 20 }),
        left: [
          {
            type: "EmailText",
            props: {
              id: "email-left-title",
              name: "Left story heading",
              text: "A different point of view",
              style: emailStyle({
                fontSize: 20,
                weight: "Bold",
                lineHeight: 1.3,
                padding: 8,
              }),
            },
          },
          {
            type: "EmailText",
            props: {
              id: "email-left-text",
              name: "Left story summary",
              text: "A small idea can lead to a new way of seeing things.",
              style: emailStyle({ fontSize: 14, padding: 8, color: "#6F7B8F" }),
            },
          },
        ],
        right: [
          {
            type: "EmailText",
            props: {
              id: "email-right-title",
              name: "Right story heading",
              text: "Something to take with you",
              style: emailStyle({
                fontSize: 20,
                weight: "Bold",
                lineHeight: 1.3,
                padding: 8,
              }),
            },
          },
          {
            type: "EmailText",
            props: {
              id: "email-right-text",
              name: "Right story summary",
              text: "A useful thought to carry into the rest of your week.",
              style: emailStyle({ fontSize: 14, padding: 8, color: "#6F7B8F" }),
            },
          },
        ],
      },
    },
    {
      type: "EmailFooter",
      props: {
        id: "email-footer",
        name: "Publication footer",
        text: "The Budgetly Letter\nYour publication address",
        unsubscribeLabel: "Unsubscribe",
        unsubscribeUrl: "{{unsubscribe_url}}",
        style: emailStyle({
          fontSize: 12,
          padding: 28,
          background: "#F7F8FA",
          color: "#8A91A0",
          align: "center",
        }),
      },
    },
  ],
};
