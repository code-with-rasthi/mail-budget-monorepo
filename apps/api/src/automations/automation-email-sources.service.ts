import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AssetsService } from '../assets/assets.service.js';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import type { PuckDocument } from '../documents/puck-document.js';
import type { PostAudience, Prisma } from '../generated/prisma/client.js';
import { lockedEmailBody } from '../posts/post-opening.js';
import { byline } from '../posts/post-rules.js';
import type { EmailSource } from './automation-drafts.schemas.js';
import { SENT_EMAIL } from './automations.service.js';
import { sentEmailDesign } from './sent-email-design.js';
import { createEmailStarter } from './workflow-starters.js';
import { validateEmailDesignDraft } from './workflow-validation.js';

type Tx = Prisma.TransactionClient;
type SentEmailSource = Extract<EmailSource, { type: 'SENT_EMAIL' }>;

/**
 * Where an email's content came from, kept with every revision of it. `paidPost` with the
 * FULL variant means free readers were not meant to get this text for free; copies of
 * the email keep both fields.
 */
export type Provenance = {
  type: EmailSource['type'] | 'WORKFLOW_STARTER';
  id: string;
  version?: number;
  stepId?: string;
  variant?: 'FULL' | 'OPENING';
  paidPost?: boolean;
};
type Notice = { code: string; message: string };
type LoadedEmail = { design: unknown; source: Provenance; notices: Notice[] };

const notFound = () => apiError(404, 'source_not_found', 'The email to copy was not found');
const unavailable = () =>
  apiError(422, 'source_unavailable', 'This email can’t be copied because its original design was not kept.');

/** A copy of paid content stays marked as such, however often it is copied. */
export function copiedFrom(id: string, source: unknown): Provenance {
  const { variant, paidPost } = (source ?? {}) as Partial<Provenance>;
  return { type: 'AUTOMATION_EMAIL', id, ...(variant && { variant, paidPost }) };
}

/** Reads the emails that an automation email can start from. Every result is a detached design. */
@Injectable()
export class AutomationEmailSourcesService {
  constructor(
    private readonly assets: AssetsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async load(tx: Tx, publicationId: string, source: EmailSource): Promise<LoadedEmail> {
    switch (source.type) {
      case 'STARTER':
        return { design: createEmailStarter(source.id, await this.starterPublication(tx, publicationId)).design, source, notices: [] };
      case 'TEMPLATE': {
        const template = await tx.template.findFirst({
          where: { id: source.id, publicationId, kind: 'EMAIL', isArchived: false },
          select: { name: true, content: true },
        });
        if (!template) throw notFound();
        return { design: { name: template.name, ...(template.content as object) }, source, notices: [] };
      }
      case 'AUTOMATION_EMAIL': {
        const revision = await tx.automationEmailRevision.findFirst({
          where: { id: source.id, publicationId, automation: { deletedAt: null } },
          select: { design: true, source: true },
        });
        if (!revision) throw notFound();
        return { design: revision.design, source: copiedFrom(source.id, revision.source), notices: [] };
      }
      case 'SENT_EMAIL':
        return this.sentEmail(tx, publicationId, source);
    }
  }

  /** `siteUrl` is null until the website is published, so starters never link to a missing page. */
  async starterPublication(tx: Tx, publicationId: string) {
    const publication = await tx.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: { name: true, brandColor: true, website: { select: { publishedVersionId: true } } },
    });
    return {
      name: publication.name,
      brandColor: publication.brandColor,
      siteUrl: publication.website?.publishedVersionId ? await this.siteOrigin(tx, publicationId) : null,
    };
  }

  /** The same address the newsletter sender links to. */
  private async siteOrigin(tx: Tx, publicationId: string) {
    const { slug, domains } = await tx.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: {
        slug: true,
        domains: { where: { purpose: 'WEBSITE', status: 'VERIFIED' }, select: { hostname: true }, take: 1 },
      },
    });
    return `https://${domains[0]?.hostname ?? `${slug}.${this.config.get('SITE_DOMAIN', { infer: true })}`}`;
  }

  /**
   * Rebuilt from the snapshot that was emailed and the layout kept with it, never from the
   * post or template as they are now, and never from the finished HTML.
   */
  private async sentEmail(tx: Tx, publicationId: string, source: SentEmailSource): Promise<LoadedEmail> {
    const send = await tx.emailSend.findFirst({
      where: { id: source.id, publicationId, ...SENT_EMAIL },
      select: { audience: true, subject: true, previewText: true, postVersionId: true, plan: { select: { templateVersionId: true } } },
    });
    if (!send) throw notFound();
    const version = send.postVersionId
      ? await tx.postVersion.findFirst({
          where: { id: send.postVersionId, post: { publicationId } },
          include: { post: { select: { publishedAt: true } } },
        })
      : null;
    if (!version) throw unavailable();
    const hasOpening = !!(await tx.emailSend.count({ where: { id: source.id, lockedHtml: { not: null } } }));
    const variant = sentVariant(hasOpening ? send.audience : null, source.variant);

    const templateVersion =
      !version.emailLayout && send.plan?.templateVersionId
        ? await tx.templateVersion.findFirst({
            where: {
              id: send.plan.templateVersionId,
              template: { OR: [{ publicationId }, { publicationId: null }] },
            },
            select: { content: true },
          })
        : null;
    // Without either, the send used the publication's default template, which may have changed.
    const layout = version.emailLayout ?? (templateVersion?.content as { email?: unknown } | undefined)?.email;
    const captured = validateEmailDesignDraft({ name: 'Sent email', body: version.body, email: layout });
    if (!captured.design) throw unavailable();

    const cover = version.coverAssetId
      ? await tx.asset.findFirst({
          where: { id: version.coverAssetId, publicationId, status: 'READY', deletedAt: null },
          select: { storageKey: true },
        })
      : null;
    const origin = await this.siteOrigin(tx, publicationId);
    const postUrl = (version.publishOnWeb ?? true) ? `${origin}/articles/${encodeURIComponent(version.slug)}` : null;
    const { design, previewTextCut } = sentEmailDesign({
      subject: send.subject,
      preheader: send.previewText ?? '',
      body: variant === 'OPENING' ? lockedEmailBody(captured.design.body, postUrl ?? `${origin}/subscribe/plan`) : captured.design.body,
      email: captured.design.email as PuckDocument,
      post: {
        title: version.title,
        excerpt: version.excerpt,
        byline: byline((version.authors as { displayName: string }[]).map((a) => a.displayName)),
        publishedAt: version.post.publishedAt,
        readingMinutes: version.readingMinutes ?? 3, // as the renderer shows it
        categories: (version.categories as { name: string }[]).map((c) => c.name).join(', '),
        coverUrl: (cover && this.assets.urlFor(cover.storageKey)) || version.coverUrl || '',
      },
      postUrl,
    });
    if (!validateEmailDesignDraft(design).valid) throw unavailable();
    return {
      design,
      source: { type: source.type, id: source.id, variant, paidPost: version.audience === 'PAID' },
      notices: previewTextCut
        ? [{ code: 'preview_text_shortened', message: 'The preview text was longer than 300 characters, so its end was cut off. Check it before you use this email.' }]
        : [],
    };
  }
}

/** `audience` is null when every reader got the whole post, as in NewslettersService.deliver. */
function sentVariant(audience: PostAudience | null, asked: SentEmailSource['variant']) {
  if (audience === 'EVERYONE') {
    if (asked) return asked;
    const message = 'Paid readers got the whole post and free readers got its opening. Choose which one to copy.';
    throw apiError(422, 'variant_required', message, [{ path: 'source.variant', message }], { variants: ['FULL', 'OPENING'] });
  }
  const sent = audience === 'FREE' ? 'OPENING' : 'FULL';
  if (asked && asked !== sent) {
    const message = sent === 'FULL' ? 'Everyone got the whole post in this email.' : 'Everyone got only the opening in this email.';
    throw apiError(422, 'variant_unavailable', message, [{ path: 'source.variant', message }], { variants: [sent] });
  }
  return sent;
}
