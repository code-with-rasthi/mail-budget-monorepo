import type { MailingAddress } from "@/lib/publication";
import type { RoleLabel } from "./access";

export type PostStatus = "Published" | "Scheduled" | "Draft";
export type SubscriberStatus = "Subscribed" | "Unsubscribed" | "Pending";
export interface Publication {
  id: string;
  name: string;
  description: string;
  slug: string;
  color: string;
  sender: string;
  replyTo: string;
  logo: string;
  /** Uploaded logo image, when the publication has one. */
  logoUrl?: string;
  mailingAddress?: string | null;
  mailingAddressFields?: MailingAddress | null;
  category?: string | null;
  timezone?: string;
  /** What the signed-in person may do here, from the API. Absent for sample publications. */
  permissions?: string[];
  /** Whether Stripe is set up on the server. Paid Plans is hidden without it. */
  paymentsAvailable?: boolean;
  /** Whether Publinn's own plans are switched on. The plan screen is hidden without them. */
  publinnPlansEnabled?: boolean;
  /** The signed-in person's role here. */
  role?: RoleLabel;
  notifications: boolean;
  weeklyReport: boolean;
}
export interface Post {
  id: string;
  publicationId: string;
  title: string;
  excerpt: string;
  status: PostStatus;
  audience: "Everyone" | "Paid only" | "Free + paid preview";
  date: string;
  opens: number | null;
  channels: ("web" | "email")[];
}
export interface Subscriber {
  id: string;
  publicationId: string;
  name: string;
  email: string;
  status: SubscriberStatus;
  plan: "Free" | "Paid";
  joined: string;
  source: string;
  /** Emails opened out of emails sent in the last 30 days; missing until any are sent. */
  recentOpens?: { opened: number; sent: number };
}
export interface Asset {
  id: string;
  publicationId: string;
  name: string;
  url: string;
  kind: "Image" | "Document";
  size: string;
  alt: string;
  date: string;
}
export interface DashboardTemplate {
  id: string;
  publicationId: string | null;
  name: string;
  kind: "Web" | "Newsletter" | "Blog";
  style: "cloud" | "editorial" | "studio" | "letter";
  description: string;
  /** A real screenshot and full preview page, when the template has been built. */
  preview?: { image: string; href: string };
  /** The row it appears in on the Web Templates page. */
  collection?: "Editorial" | "Loud & Clear" | "Personal";
  /** The kinds of publication it suits, used by the Web Templates filter. */
  tags?: ("Newsletter" | "Personal" | "Blog")[];
}
export interface Domain {
  id: string;
  publicationId: string;
  name: string;
  status: "Pending" | "Demo verified";
  purpose?: "website" | "email";
  addedAt?: string;
}
export interface Member {
  id: string;
  publicationId: string;
  name: string;
  email: string;
  role: RoleLabel;
}
export interface Activity {
  id: string;
  publicationId: string;
  text: string;
  time: string;
}
export interface NavLink {
  id: string;
  label: string;
  href: string;
  visible: boolean;
}
export interface WebsiteSettings {
  header: NavLink[];
  footer: NavLink[];
  siteTitle: string;
  metaDescription: string;
  /** Display time of the last demo publish; null until published once. */
  lastPublished: string | null;
  unpublishedChanges: number;
}
export interface DashboardState {
  selectedId: string;
  publications: Publication[];
  posts: Post[];
  subscribers: Subscriber[];
  assets: Asset[];
  templates: DashboardTemplate[];
  domains: Domain[];
  members: Member[];
  activity: Activity[];
  selectedWeb: Record<string, string>;
  selectedEmail: Record<string, string>;
  websites: Record<string, WebsiteSettings>;
}
export const demoDate = "2026-12-09";
export function formatDate(value: string) {
  return new Date(value + "T12:00:00Z").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}
export function initials(value: string) {
  return value
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
}
export function makeId(prefix: string) {
  return prefix + "-" + crypto.randomUUID();
}
