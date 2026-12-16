import type { Article } from "../../queries";
import { cloudlineAssets as a } from "./assets.ts";

export const demoArticles: Article[] = [
  {
    id: "nvidia",
    title: "Nvidia's CEO Is Now at the Centre of a National Security Probe",
    image: a.nvidia,
    publishedAt: "2026-11-10",
    featured: false,
    category: "AI news",
  },
  {
    id: "security",
    title: "NVIDIA’s new 1T/7T model takes on AI systems 10 times its size",
    image: a.security,
    publishedAt: "2026-11-09",
    featured: false,
    category: "AI news",
  },
  {
    id: "qwen",
    title: "Karpathy Warns Most People Haven’t Seen What AI Can Really Do",
    image: a.qwen,
    publishedAt: "2026-11-08",
    featured: false,
    category: "AI news",
  },
  {
    id: "claude",
    title: "Anthropic’s 1,000 AI agents solved a math challenge in just 30 hours.",
    image: a.claude,
    publishedAt: "2026-11-07",
    featured: true,
    category: "Research",
  },
  {
    id: "microsoft",
    title: "Microsoft’s Outlook outage hits day two",
    image: a.microsoft,
    publishedAt: "2026-11-06",
    featured: true,
    category: "AI news",
  },
  {
    id: "ambient",
    title: "AMD and Qblox Develop a Faster Connection Between Quantum and Classical Computers.",
    image: a.ambient,
    publishedAt: "2026-11-05",
    featured: true,
    category: "Research",
  },
].map((post) => ({
  ...post,
  publicationId: "flywill",
  href: `#article-${post.id}`,
  author: "Parveen Jaffery / Mohd Haideri",
  readingMinutes: 4,
  status: "published",
}));

export const defaultMenu = [
  { label: "Home", href: "#home" },
  { label: "Newsletter", href: "#latest" },
  { label: "AI Academy", href: "#academy" },
  { label: "About", href: "#footer" },
  { label: "Services", href: "#footer" },
  { label: "Advertise", href: "#footer" },
];
// Deliberately replaceable demo links; the supplied thumbnails are preserved as supplied.
const demoVideo = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
export const demoVideos = [
  {
    title: "Gemini 4 Argon vs Gemini Flash and Pro: Which Model Should You Use?",
    thumbnail: "",
    url: demoVideo,
    date: "Nov 10, 2026",
    duration: "23:19",
  },
  {
    title: "What’s New With GPT-Live-1.1? ChatGPT’s New Voices and Accents",
    thumbnail: a.chatgpt,
    url: demoVideo,
    date: "Nov 10, 2026",
    duration: "24:18",
  },
  {
    title: "Turn Your X Bookmarks Into a Personal Research Brief With Grok",
    thumbnail: a.grok,
    url: demoVideo,
    date: "Nov 10, 2026",
    duration: "24:19",
  },
];
