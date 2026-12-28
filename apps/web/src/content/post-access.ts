/** Who can read a post on the website. Who gets it by email is a separate choice. */
export type PostAccess = "EVERYONE" | "FREE" | "PAID";

export const POST_ACCESS: Record<PostAccess, string> = {
  EVERYONE: "Free",
  FREE: "Sign-in required",
  PAID: "Paid",
};

export const NO_PLAN_FOR_SALE = "To make a post paid, first put a paid plan on sale.";

/** What the choice means for this post, in one or two sentences. */
export function postAccessHint(access: PostAccess, { web, email }: { web: boolean; email: boolean }) {
  if (access === "EVERYONE") return web ? "Anyone can read all of it." : "";
  if (access === "FREE")
    return !web
      ? "This only applies on your website. The email has the whole post."
      : "Visitors see the opening, then your sign-in paywall." + (email ? " The email has the whole post." : "");
  return (web ? "Only paying readers can open all of it. Others see the opening and your paywall." : "")
    + (email ? (web ? " " : "") + "In the email, others get only the opening." : "");
}
