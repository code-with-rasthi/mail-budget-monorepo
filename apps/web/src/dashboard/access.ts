import { automationsAvailable } from "./automation-source.ts";

/** What each role is called and which parts of the dashboard it opens. The API enforces the same rules. */

export type RoleLabel = "Owner" | "Admin" | "Member" | "Contributor";
export type ApiRole = "OWNER" | "ADMIN" | "EDITOR" | "WRITER";

/** The API keeps its stored role names; people see these. */
export const ROLE_LABELS: Record<ApiRole, RoleLabel> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  EDITOR: "Member",
  WRITER: "Contributor",
};

export const roleLabel = (apiRole: string): RoleLabel =>
  ROLE_LABELS[apiRole.toUpperCase() as ApiRole] ?? "Contributor";

/** The roles someone can be invited to or changed to, with one line on what each adds. */
export const ASSIGNABLE_ROLES: { value: Exclude<ApiRole, "OWNER">; label: RoleLabel; summary: string }[] = [
  { value: "WRITER", label: "Contributor", summary: "Writes and edits drafts, but can’t publish." },
  { value: "EDITOR", label: "Member", summary: "Also publishes, and runs the website, subscribers and settings." },
  { value: "ADMIN", label: "Admin", summary: "Also manages the team, domains and subscriber exports." },
];

/** Whether the signed-in person may do something here. Sample publications have no permissions and allow all. */
export const can = (publication: { permissions?: string[] }, permission: string) =>
  publication.permissions?.includes(permission) ?? true;

interface NavLink {
  label: string;
  href: string;
  icon: string;
  /** The permission the page needs; none means everyone. */
  needs?: string;
  /** Hidden until the API can take payments. */
  payments?: boolean;
  /** Built, but switched off for everyone. */
  off?: boolean;
}

/** What decides which pages someone sees. */
interface Access {
  permissions?: string[];
  paymentsAvailable?: boolean;
}

export const navigation: { group: string; links: NavLink[] }[] = [
  {
    group: "Main",
    links: [
      { label: "Dashboard", href: "/dashboard", icon: "grid" },
      { label: "Posts", href: "/dashboard/posts", icon: "posts", needs: "posts.edit" },
      { label: "Subscribers", href: "/dashboard/subscribers", icon: "users", needs: "subscribers.manage" },
      { label: "Paid Plans", href: "/dashboard/paid-plans", icon: "wallet", needs: "plans.manage", payments: true },
      { label: "Media", href: "/dashboard/media", icon: "image", needs: "assets.upload" },
    ],
  },
  {
    group: "Website",
    links: [
      { label: "Website", href: "/dashboard/website", icon: "globe", needs: "website.edit" },
      { label: "Messages", href: "/dashboard/messages", icon: "message", needs: "forms.read" },
      { label: "Web Templates", href: "/dashboard/web-templates", icon: "template", needs: "website.edit" },
    ],
  },
  {
    group: "Email",
    links: [
      { label: "Email", href: "/dashboard/email", icon: "mail", needs: "publication.update" },
      { label: "Email Templates", href: "/dashboard/email-templates", icon: "template", needs: "templates.edit" },
      { label: "Automations", href: "/dashboard/automations", icon: "bolt", needs: "publication.update", off: !automationsAvailable },
    ],
  },
  {
    group: "Manage",
    links: [
      { label: "Domains", href: "/dashboard/domains", icon: "domain", needs: "domains.manage" },
      { label: "Publications", href: "/dashboard/publications", icon: "publication" },
      { label: "Settings", href: "/dashboard/settings", icon: "settings", needs: "publication.update" },
    ],
  },
];

const links = navigation.flatMap((group) => group.links);

export const pageTitle = (pathname: string) => links.find((link) => link.href === pathname)?.label;

const linkFor = (pathname: string) =>
  links.find(({ href }) => href === pathname || (href !== "/dashboard" && pathname.startsWith(href + "/")));

/** Whether the signed-in person may open a dashboard page. A page below another, such as Segments, follows its rule. */
export function canOpen(publication: Access, pathname: string) {
  const link = linkFor(pathname);
  return !isUnavailable(publication, pathname) && (!link?.needs || can(publication, link.needs));
}

/** Whether a page is switched off for everyone, whatever their role. */
export const isUnavailable = (publication: Access, pathname: string) =>
  !!linkFor(pathname)?.off || (!!linkFor(pathname)?.payments && !publication.paymentsAvailable);

/** The menu for a role, without groups that would be empty. */
export const navigationFor = (publication: Access) =>
  navigation
    .map(({ group, links: all }) => ({ group, links: all.filter((link) => canOpen(publication, link.href)) }))
    .filter((group) => group.links.length);

const SETTINGS_TABS: { value: string; label: string; needs?: string; publinnPlans?: boolean }[] = [
  { value: "general", label: "General" },
  { value: "team", label: "Team", needs: "members.manage" },
  { value: "billing", label: "Plan & billing", needs: "publinnPlan.read", publinnPlans: true },
  { value: "payments", label: "Payments", needs: "members.manage" },
  { value: "notifications", label: "Notifications" },
  { value: "welcome-email", label: "Welcome email" },
  { value: "subscriber-onboarding", label: "Subscriber onboarding" },
];

export const isSettingsTab = (tab: string) => SETTINGS_TABS.some(({ value }) => value === tab);

/** The sections of Settings a role sees. The page itself needs `publication.update`. */
export const settingsTabsFor = (publication: { permissions?: string[]; publinnPlansEnabled?: boolean }) =>
  SETTINGS_TABS.filter(({ needs, publinnPlans }) =>
    (!needs || can(publication, needs)) && (!publinnPlans || publication.publinnPlansEnabled))
   .map(({ value, label }) => ({ value, label }));

interface PostState {
  status: string;
  publishedAt: string | null;
  createdById?: string | null;
}

/** Contributors change posts only until the first publish. */
export const canEditPost = (publication: { permissions?: string[] }, post: PostState) =>
  can(publication, "posts.publish") || (post.status === "DRAFT" && !post.publishedAt);

/** Contributors delete only their own posts, and only until the first publish. */
export const canDeletePost = (
  publication: { permissions?: string[] },
  post: PostState,
  userId: string,
) =>
  can(publication, "posts.delete") ||
  (post.createdById === userId && post.status === "DRAFT" && !post.publishedAt);
