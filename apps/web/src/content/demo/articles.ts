import type { ArticleDocument, AuthorProfile, BodyData } from "../model";
import { defaultBodyStyle } from "../model.ts";
import type { Article } from "../../puck/website/queries";

export const DEMO_PUBLICATION_ID = "demo-publication";
export const DEMO_ASSET_ROOT = "/demo-content";

export type DemoTaxonomy = {
  id: string;
  publicationId: string;
  slug: string;
  name: string;
  description: string;
};

/** Complete fictional records for building websites; never seed these into saved drafts. */
export type DemoArticle = ArticleDocument & {
  demo: true;
  subtitle: string;
  tags: DemoTaxonomy[];
  categories: DemoTaxonomy[];
  authorIds: string[];
  authors: AuthorProfile[];
  imageAlt: string;
  imageWidth: number;
  imageHeight: number;
  updatedAt: string;
  access: "free" | "premium";
  language: "en";
};
export type DemoArticleDataset = {
  publicationId: string;
  authors: AuthorProfile[];
  categories: DemoTaxonomy[];
  tags: DemoTaxonomy[];
  articles: DemoArticle[];
};

const categories = [
  ["ideas", "Ideas", "Small discoveries and fresh perspectives."],
  ["design", "Design", "Thoughtful spaces, objects and experiences."],
  ["technology", "Technology", "Useful tools and the way we use them."],
  ["lifestyle", "Lifestyle", "Everyday habits, work and wellbeing."],
  ["culture", "Culture", "Creative communities, stories and traditions."],
  ["business", "Business", "Sustainable work and practical decisions."],
] as const;
const tags = [
  ["creativity", "Creativity"],
  ["practical-guides", "Practical guides"],
  ["future-of-work", "Future of work"],
  ["slow-living", "Slow living"],
  ["community", "Community"],
  ["research", "Research"],
  ["inspiration", "Inspiration"],
  ["sustainability", "Sustainability"],
] as const;
const authors = [
  [
    "alex-taylor",
    "Alex Taylor",
    "AT",
    "Fictional demo writer exploring ideas and everyday creativity.",
  ],
  [
    "jordan-lee",
    "Jordan Lee",
    "JL",
    "Fictional demo editor covering design, culture and thoughtful spaces.",
  ],
  [
    "sam-rivera",
    "Sam Rivera",
    "SR",
    "Fictional demo contributor writing about technology and practical work.",
  ],
  [
    "casey-morgan",
    "Casey Morgan",
    "CM",
    "Fictional demo researcher interested in communities and sustainable living.",
  ],
] as const;
const images = [
  { file: "article-landscape.svg", width: 1200, height: 800, label: "landscape" },
  { file: "article-square.svg", width: 1000, height: 1000, label: "square" },
  { file: "article-portrait.svg", width: 800, height: 1000, label: "portrait" },
  { file: "article-wide.svg", width: 1600, height: 900, label: "wide" },
] as const;
// Each entry has its own title, short subtitle and excerpt. Fixed dates/IDs make previews repeatable.
const stories = [
  [
    "small-ideas-big-difference",
    "Small ideas that make a big difference",
    "Start with one useful change.",
    "A sample story about noticing the small decisions that make everyday life a little more thoughtful.",
  ],
  [
    "art-of-seeing-differently",
    "The art of seeing things differently",
    "A fresh perspective on familiar things.",
    "Explore how a change in perspective can reveal a new question, a better solution or an unexpected source of inspiration.",
  ],
  [
    "tools-for-thoughtful-work",
    "Tools for more thoughtful work",
    "Choose tools that support your attention.",
    "This fictional guide looks at simple ways to organize information, reduce interruptions and make room for focused work.",
  ],
  [
    "calmer-morning",
    "A calmer way to begin the morning",
    "A slower start can change the day.",
    "A short sample article about building a morning routine around time, attention and the things that matter to you.",
  ],
  [
    "places-that-bring-us-together",
    "The places that bring us together",
    "Why shared spaces matter.",
    "From a small library to a neighbourhood garden, this sample story explores the spaces where communities take shape.",
  ],
  [
    "building-for-long-term",
    "Building a business for the long term",
    "Make progress at a sustainable pace.",
    "A fictional introduction to clear priorities, useful feedback and small experiments that help a business grow with care.",
  ],
  [
    "finding-clarity",
    "Finding clarity in a world full of noise",
    "Make space for a clear thought.",
    "A sample essay on selecting what deserves your attention and learning to leave a little space between the headlines.",
  ],
  [
    "spaces-for-everyday-life",
    "Designing spaces for everyday life",
    "Comfort, usefulness and a sense of place.",
    "Good spaces respond to the people who use them. This fictional feature considers light, flexibility and the value of simple materials.",
  ],
  [
    "technology-with-purpose",
    "Technology with a little more purpose",
    "Useful progress begins with a real need.",
    "A demo article about asking better questions before adopting a new tool, from who it helps to what it changes in daily life.",
  ],
  [
    "return-to-simplicity",
    "The return to simplicity",
    "Finding value in having a little less.",
    "This sample story explores small changes that can make a home, a schedule or a creative practice feel easier to live with.",
  ],
  [
    "stories-we-pass-on",
    "The stories we pass on",
    "Every community has something to share.",
    "A fictional cultural feature about the recipes, objects and everyday stories that help connect one generation with the next.",
  ],
  [
    "better-questions-better-decisions",
    "Better questions, better decisions",
    "A practical pause before the next step.",
    "A sample business guide to comparing options, making assumptions visible and deciding what evidence would change your mind.",
  ],
  [
    "creative-work-starts-small",
    "Creative work starts small",
    "Begin before the idea feels finished.",
    "An encouraging fictional story about collecting observations, trying a rough draft and allowing a project to develop through practice.",
  ],
  [
    "meaning-of-modern-living",
    "The new meaning of modern living",
    "Rethinking the spaces we call home.",
    "A sample design feature about adaptable rooms, shared resources and the balance between personal comfort and community.",
  ],
  [
    "understanding-new-tools",
    "A practical guide to understanding new tools without losing sight of the people, habits and questions that matter most",
    "A deliberately long title for testing card layouts.",
    "This longer fictional excerpt helps test wrapping, line limits and spacing. It introduces a practical way to compare unfamiliar tools while keeping the people who use them at the centre of the conversation.",
  ],
  [
    "a-little-room",
    "A little room",
    "Small spaces, useful possibilities.",
    "A short demo excerpt.",
  ],
  [
    "everyday-creativity",
    "Where everyday creativity begins",
    "Pay attention to the ordinary.",
    "A fictional feature on the small experiments, local traditions and unexpected combinations that keep creative communities moving.",
  ],
  [
    "progress-worth-measuring",
    "Progress worth measuring",
    "Choose measures that help you learn.",
    "This sample article considers how a small team can use a few meaningful measures without losing sight of the work behind the numbers.",
  ],
  [
    "draft-next-chapter",
    "Planning the next chapter",
    "A draft article for query testing.",
    "This fictional draft is intentionally excluded from published article queries.",
  ],
  [
    "draft-ideas-in-progress",
    "Ideas still in progress",
    "Another unpublished example.",
    "An unpublished demo story for checking that drafts stay out of public grids and carousels.",
  ],
] as const;

function bodyFor(
  id: string,
  title: string,
  excerpt: string,
  image: DemoArticle["image"],
  alt: string,
): BodyData {
  return {
    root: { props: {} },
    content: [
      {
        type: "BodyText",
        props: {
          id: `${id}-intro`,
          name: "Introduction",
          style: { ...defaultBodyStyle },
          html: `<p><strong>Demo article.</strong> ${excerpt}</p>`,
        },
      },
      {
        type: "BodyHeading",
        props: {
          id: `${id}-heading`,
          name: "Story heading",
          style: { ...defaultBodyStyle, fontSize: 28 },
          level: "h2",
          html: title,
        },
      },
      {
        type: "BodyText",
        props: {
          id: `${id}-story`,
          name: "Story",
          style: { ...defaultBodyStyle },
          html: "<p>This is fictional sample content for testing website and newsletter layouts. Replace it with your publication’s own writing.</p><p>A useful place to start is one clear question. Gather a few observations, try a small experiment and reflect on what you learn.</p>",
        },
      },
      {
        type: "BodyImage",
        props: {
          id: `${id}-image`,
          name: "Demo image",
          style: { ...defaultBodyStyle },
          src: image,
          alt,
        },
      },
      {
        type: "BodyHeading",
        props: {
          id: `${id}-takeaways`,
          name: "Takeaways",
          style: { ...defaultBodyStyle, fontSize: 24 },
          level: "h2",
          html: "A few ideas to take with you",
        },
      },
      {
        type: "BodyText",
        props: {
          id: `${id}-list`,
          name: "Takeaway list",
          style: { ...defaultBodyStyle },
          html: "<ul><li>Start with the people and the problem.</li><li>Make space for a different perspective.</li><li>Keep one practical next step in mind.</li></ul>",
        },
      },
    ],
  };
}

/** Each call returns detached records scoped to its requested publication.
 * Templates share fixture definitions, never mutable customer content or storage. */
export function createDemoArticleDataset(publicationId = DEMO_PUBLICATION_ID): DemoArticleDataset {
  const categoryRecords: DemoTaxonomy[] = categories.map(([slug, name, description]) => ({
    id: `demo-category-${slug}`,
    publicationId,
    slug,
    name,
    description,
  }));
  const tagRecords: DemoTaxonomy[] = tags.map(([slug, name]) => ({
    id: `demo-tag-${slug}`,
    publicationId,
    slug,
    name,
    description: `Demo articles about ${name.toLowerCase()}.`,
  }));
  const authorRecords: AuthorProfile[] = authors.map(([slug, displayName, , bio]) => ({
    id: `demo-author-${slug}`,
    publicationId,
    displayName,
    bio,
    avatarUrl: `${DEMO_ASSET_ROOT}/authors/${slug}.svg`,
  }));
  const articles: DemoArticle[] = stories.map(([slug, title, subtitle, excerpt], index) => {
    const id = `shared-demo-${String(index + 1).padStart(2, "0")}`;
    const cover = images[index % images.length];
    const category = categoryRecords[index % categoryRecords.length];
    const selectedCategories =
      index % 4 === 0
        ? [category, categoryRecords[(index + 1) % categoryRecords.length]]
        : [category];
    const selectedAuthors =
      index % 3 === 0
        ? [authorRecords[index % 4], authorRecords[(index + 1) % 4]]
        : [authorRecords[index % 4]];
    const selectedTags = [tagRecords[index % tags.length], tagRecords[(index + 3) % tags.length]];
    const image = `${DEMO_ASSET_ROOT}/articles/${cover.file}`;
    const imageAlt = `Demo ${cover.label} image placeholder for ${title}`;
    return {
      id,
      publicationId,
      demo: true,
      slug: `demo-${slug}`,
      title,
      subtitle,
      excerpt,
      href: `#demo-${id}`,
      image,
      imageAlt,
      imageWidth: cover.width,
      imageHeight: cover.height,
      publishedAt: `2026-11-${String(28 - index).padStart(2, "0")}T09:00:00.000Z`,
      updatedAt: `2026-11-${String(28 - index).padStart(2, "0")}T12:00:00.000Z`,
      readingMinutes: 2 + (index % 7),
      category: category.name,
      categories: structuredClone(selectedCategories),
      tags: structuredClone(selectedTags),
      author: selectedAuthors.map((item) => item.displayName).join(" & "),
      authorIds: selectedAuthors.map((item) => item.id),
      authors: structuredClone(selectedAuthors),
      featured: index < 18 && index % 3 === 0,
      status: index < 18 ? "published" : "draft",
      access: index % 5 === 0 ? "premium" : "free",
      language: "en",
      emailSubject: title,
      emailPreheader: subtitle,
      body: bodyFor(id, title, excerpt, image, imageAlt),
    };
  });
  return {
    publicationId,
    categories: categoryRecords,
    tags: tagRecords,
    authors: authorRecords,
    articles,
  };
}

export function isDemoArticle(article: Article): article is DemoArticle {
  return "demo" in article && article.demo === true && article.id.startsWith("shared-demo-");
}
