import { timingSafeEqual } from "node:crypto";
import { prepareArticleEmail } from "@/content/email-template";
import { toArticle, type ApiFullPost } from "@/content/remote-post";
import { renderWelcomeEmail, type SavedWelcomeEmail } from "@/content/welcome-email";
import type { EmailFooterPublication } from "@/puck/newsletter/footer";
import type { NewsletterData } from "@/puck/newsletter/model";
import { FIRST_NAME_PLACEHOLDER } from "@/puck/shared/first-name";

/**
 * Renders a newsletter or welcome email for the API's sender, with the same code as the
 * editor's email preview. The API and this app run in the same task; RENDER_TOKEN keeps the route
 * private (outside production it may be left unset).
 *
 * Personal parts are left as {{unsubscribe_url}}, {{first_name}} and {{first_name|fallback}}: the API renders a
 * send once and fills them in for each subscriber.
 */
interface RenderRequest {
  post: ApiFullPost;
  template: NewsletterData | null;
  publication: EmailFooterPublication;
  /** The "Read online" link; null when the writer turned it off. */
  publicHref: string | null;
  /** Where the post is on the website, for buttons without a link; null for email-only posts. */
  postUrl: string | null;
  /** The publication's website, for short links such as /about. */
  siteUrl?: string;
  baseUrl: string;
}

interface WelcomeRequest {
  welcome: SavedWelcomeEmail;
  publication: EmailFooterPublication;
  siteUrl?: string;
  baseUrl: string;
}

export async function POST(request: Request) {
  if (!authorized(request.headers.get("authorization")))
    return Response.json({ message: "Not found" }, { status: 404 });

  const input = (await request.json().catch(() => null)) as
    | (RenderRequest & { welcome?: never })
    | (WelcomeRequest & { post?: never })
    | null;
  if (input?.welcome && typeof input.baseUrl === "string")
    return rendered(() => renderWelcomeEmail(input.welcome, input.publication, input.baseUrl, input.siteUrl));
  if (!input?.post || typeof input.post !== "object" || typeof input.baseUrl !== "string")
    return Response.json({ message: "Invalid render request" }, { status: 400 });

  const article = {
    ...toArticle({ ...input.post, categories: input.post.categories ?? [] }),
    ...(input.publicHref ? { publicHref: input.publicHref } : {}),
  };
  const template = article.emailTemplate ?? input.template;
  if (!template?.content)
    return Response.json(
      {
        message:
          "This post has no email layout. Open it in the editor and choose an email template.",
      },
      { status: 422 },
    );
  return rendered(() =>
    prepareArticleEmail(article, template, input.baseUrl, new Date().toISOString(), {
      publication: input.publication,
      siteUrl: input.siteUrl,
      postUrl: input.postUrl,
      unsubscribeUrl: "{{unsubscribe_url}}",
      firstName: FIRST_NAME_PLACEHOLDER,
    }),
  );
}

function rendered(render: () => { html: string; subject: string; preheader: string }) {
  try {
    const email = render();
    return Response.json(
      { html: email.html, subject: email.subject, preheader: email.preheader },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    // The email itself has a problem the writer can fix, such as a missing body block.
    return Response.json(
      { message: err instanceof Error ? err.message : String(err) },
      { status: 422 },
    );
  }
}

function authorized(header: string | null) {
  const token = process.env.RENDER_TOKEN;
  if (!token) return process.env.NODE_ENV !== "production";
  const given = Buffer.from(header?.replace(/^Bearer /, "") ?? "");
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
