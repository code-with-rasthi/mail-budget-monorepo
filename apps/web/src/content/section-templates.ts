import { clonePageData } from "../components/editor/workspace-model.ts";
import type { NewsletterData } from "../puck/newsletter/model";
import { banner, emailSection } from "../puck/newsletter/post-sections.ts";
import { emailStyle } from "../puck/newsletter/render.ts";
import { aeraNewsletterTemplate } from "./aera-newsletter.ts";
import { avenueNewsletterTemplate } from "./avenue-newsletter.ts";
import { formaNewsletterTemplate } from "./forma-newsletter.ts";

type EmailBlock = NewsletterData["content"][number];
export type NewsletterSectionCategory = "Header" | "Story" | "Pictures" | "Lists" | "Footer";
export type NewsletterSectionTemplate = {
  id: string;
  name: string;
  category: NewsletterSectionCategory | "Saved";
  section: EmailBlock;
  images?: string[];
  tone?: "dark";
};

const room = "/templates/aera/ocean-view-room.png";
const reading = "/templates/forma/publication-coffee.png";
const print = "/templates/forma/publication-magazine.png";
const copy = emailStyle({ padding: 0, paddingBottom: 10, background: "transparent", lineHeight: 1.5 });

const heading = (id: string, text: string, paddingTop = 0): EmailBlock => ({
  type: "EmailHeading", props: { id, name: "Heading", text, style: { ...copy, fontSize: 24, weight: "Bold", paddingTop, paddingBottom: 12 } },
});
const story = (id: string, gapAbove = 0): EmailBlock[] => [
  heading(id + "-title", "Your story goes here", gapAbove),
  { type: "EmailText", props: { id: id + "-copy", name: "Story text", text: "Share an idea, a recent discovery, or something your readers can try.", style: copy } },
];

export const newsletterSectionTemplates: NewsletterSectionTemplate[] = [
  { id: "photo-header", name: "Photo header", category: "Header", section: avenueNewsletterTemplate.email.content[0], images: ["/templates/email/avenue/masthead.png"] },
  { id: "color-header", name: "Color header", category: "Header", section: formaNewsletterTemplate.email.content[0], images: ["/templates/email/forma/masthead.png"] },
  {
    id: "picture-story", name: "Big picture", category: "Story", images: [room],
    section: emailSection("picture-story", "Big picture", [banner("story-image", room, "An ocean-view room"), ...story("story", 14)], { padding: 24 }),
  },
  {
    id: "side-story", name: "Side by side", category: "Story", images: [reading],
    section: emailSection("side-story", "Side by side", [{
      type: "EmailColumns", props: { id: "story-columns", name: "Story columns", left: [banner("side-photo", reading, "A cup of coffee and reading material")], right: story("side"),
        columnLayout: { desktop: [45, 55] }, stackOnMobile: true, style: emailStyle({ background: "transparent", padding: 0, gap: 16 }) },
    }], { padding: 24 }),
  },
  ...([2, 3] as const).map((count): NewsletterSectionTemplate => {
    const name = count === 2 ? "Two pictures" : "Three pictures";
    const images = [room, reading, print].slice(0, count);
    return {
      id: `pictures-${count}`, name, category: "Pictures", images,
      section: emailSection(`pictures-${count}`, name, [{
        type: "EmailColumns", props: {
          id: "picture-columns", name, stackOnMobile: true,
          left: [banner("picture-room", room, "An ocean-view room")],
          right: [banner("picture-coffee", reading, "Coffee and reading material")],
          ...(count === 3 ? { third: [banner("picture-print", print, "A magazine")], columnLayout: { desktop: [34, 33, 33] } } : {}),
          style: emailStyle({ background: "transparent", padding: 0, gap: 12 }),
        },
      }], { padding: 24 }),
    };
  }),
  {
    id: "in-brief", name: "In brief", category: "Lists",
    section: emailSection("in-brief", "In brief", [heading("brief-heading", "In this edition"), {
      type: "EmailText", props: { id: "brief-list", name: "List", text: "What we’re reading\nWhat we’re working on\nOne thing to try",
        inlineContent: { html: "<ul><li>What we’re reading</li><li>What we’re working on</li><li>One thing to try</li></ul>" }, style: copy },
    }], { padding: 24 }),
  },
  { id: "light-footer", name: "Light footer", category: "Footer", section: formaNewsletterTemplate.email.content.at(-1)! },
  { id: "dark-footer", name: "Dark footer", category: "Footer", section: aeraNewsletterTemplate.email.content.at(-1)!, tone: "dark" },
];

export function insertNewsletterSection(data: NewsletterData, preset: NewsletterSectionTemplate, index: number) {
  const [copy] = clonePageData({ root: { props: {} }, content: [preset.section] }, crypto.randomUUID()).content;
  const content = data.content.slice();
  content.splice(index, 0, { ...copy, props: { ...copy.props, name: preset.name } } as EmailBlock);
  return { ...data, content };
}
