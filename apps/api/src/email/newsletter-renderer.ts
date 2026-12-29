import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

/** A post in the shape the web app's editor reads (ApiFullPost), from a published snapshot. */
export interface RenderPost {
  id: string;
  status: 'PUBLISHED' | 'DRAFT';
  title: string;
  slug: string;
  excerpt: string;
  coverUrl: string | null;
  body: unknown;
  emailSubject: string;
  emailPreheader: string;
  emailLayout: unknown;
  featured: boolean;
  readingMinutes: number | null;
  sendEmail: boolean;
  publishOnWeb: boolean;
  publishedAt: string | null;
  updatedAt: string;
  byline: string;
  authorIds: string[];
  authors: {
    id: string;
    displayName: string;
    bio: string | null;
    avatarUrl: string | null;
  }[];
  categories: { id: string; name: string; slug: string }[];
}

export interface RenderInput {
  post: RenderPost;
  /** Used when the post has no email layout of its own: the publication's default template. */
  template: unknown;
  publication: {
    name: string;
    logoUrl: string | null;
    mailingAddress: string | null;
  };
  /** "Read online" link, when the post is on the website. */
  /** The "Read online" link; null when the writer turned it off. */
  publicHref: string | null;
  /** Where the post is on the website, for buttons without a link; null for email-only posts. */
  postUrl: string | null;
  /** The publication's website, for short links such as /about. */
  siteUrl: string;
  /** Origin for the template's bundled images (/templates/...). */
  baseUrl: string;
}

/** The publication's welcome email, as saved in Settings > Welcome email. */
export interface WelcomeRenderInput {
  /** `design` is null for a welcome email saved before designs existed. */
  welcome: { subject: string; body: string; design: unknown };
  publication: RenderInput['publication'];
  siteUrl: string;
  baseUrl: string;
}

/**
 * The finished email. `{{unsubscribe_url}}` and `{{first_name}}` are left in place and
 * filled in for each subscriber, so a send is rendered once, however many recipients.
 */
export interface RenderedNewsletter {
  html: string;
  subject: string;
  preheader: string;
}

/** The post itself can't be rendered (a missing body block, a broken image link...). */
export class RenderError extends Error {}

/**
 * Renders newsletters with the web app's renderer, the same code as the editor's
 * preview, through its internal route. The API and the web app run in the same task.
 */
@Injectable()
export class NewsletterRenderer {
  private readonly url: string;
  private readonly token: string | undefined;

  constructor(config: ConfigService<Env, true>) {
    this.url = config.get('RENDER_URL', { infer: true });
    this.token = config.get('RENDER_TOKEN', { infer: true });
  }

  render(input: RenderInput) {
    return this.request(input, input.post.title);
  }

  renderWelcome(input: WelcomeRenderInput) {
    return this.request(input, input.welcome.subject);
  }

  private async request(
    input: RenderInput | WelcomeRenderInput,
    fallbackSubject: string,
  ): Promise<RenderedNewsletter> {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
      },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => null)) as
      (Partial<RenderedNewsletter> & { message?: string }) | null;
    if (res.status === 422)
      throw new RenderError(body?.message ?? 'This email can’t be rendered.');
    if (!res.ok || typeof body?.html !== 'string')
      throw new Error(`Renderer answered ${res.status}`);
    return {
      html: body.html,
      subject: body.subject ?? fallbackSubject,
      preheader: body.preheader ?? '',
    };
  }
}
