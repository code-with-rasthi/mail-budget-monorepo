import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AssetsService } from '../assets/assets.service.js';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import type { PuckDocument } from '../documents/puck-document.js';
import { byline } from '../posts/post-rules.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { NewsletterDesign } from '../templates/template-design.js';
import type { EmailSource } from './automation-drafts.schemas.js';
import { SENT_EMAIL } from './automations.service.js';
import { sentEmailDesign } from './sent-email-design.js';
import { createEmailStarter } from './workflow-starters.js';
import { validateEmailDesignDraft } from './workflow-validation.js';

const notFound = () => apiError(404, 'source_not_found', 'The email to copy was not found');
const unavailable = () =>
  apiError(422, 'source_unavailable', 'This email can’t be copied because its original design was not kept.');

/** Reads the emails that an automation email can start from. Every result is a detached design. */
@Injectable()
export class AutomationEmailSourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async load(publicationId: string, source: EmailSource): Promise<unknown> {
    switch (source.type) {
      case 'STARTER':
        return createEmailStarter(source.id, await this.starterPublication(publicationId)).design;
      case 'TEMPLATE': {
        const template = await this.prisma.template.findFirst({
          where: { id: source.id, publicationId, kind: 'EMAIL', isArchived: false },
          select: { name: true, content: true },
        });
        if (!template) throw notFound();
        return { name: template.name, ...(template.content as object) };
      }
      case 'AUTOMATION_EMAIL': {
        const revision = await this.prisma.automationEmailRevision.findFirst({
          where: { id: source.id, publicationId, automation: { deletedAt: null } },
          select: { design: true },
        });
        if (!revision) throw notFound();
        return revision.design;
      }
      case 'SENT_EMAIL':
        return this.sentEmail(publicationId, source.id);
    }
  }

  /** `siteUrl` is null until the website is published, so starters never link to a missing page. */
  async starterPublication(publicationId: string) {
    const publication = await this.prisma.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: { name: true, brandColor: true, website: { select: { publishedVersionId: true } } },
    });
    return {
      name: publication.name,
      brandColor: publication.brandColor,
      siteUrl: publication.website?.publishedVersionId ? await this.siteOrigin(publicationId) : null,
    };
  }

  /** The same address the newsletter sender links to. */
  private async siteOrigin(publicationId: string) {
    const { slug, domains } = await this.prisma.publication.findUniqueOrThrow({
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
  private async sentEmail(publicationId: string, sendId: string): Promise<NewsletterDesign> {
    const send = await this.prisma.emailSend.findFirst({
      where: { id: sendId, publicationId, ...SENT_EMAIL },
      select: { subject: true, previewText: true, postVersionId: true, plan: { select: { templateVersionId: true } } },
    });
    if (!send) throw notFound();
    const version = send.postVersionId
      ? await this.prisma.postVersion.findFirst({
          where: { id: send.postVersionId, post: { publicationId } },
          include: { post: { select: { publishedAt: true } } },
        })
      : null;
    if (!version) throw unavailable();

    const templateVersion =
      !version.emailLayout && send.plan?.templateVersionId
        ? await this.prisma.templateVersion.findFirst({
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
      ? await this.prisma.asset.findFirst({
          where: { id: version.coverAssetId, publicationId, status: 'READY', deletedAt: null },
          select: { storageKey: true },
        })
      : null;
    const design = sentEmailDesign({
      subject: send.subject,
      preheader: send.previewText ?? '',
      body: captured.design.body,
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
      postUrl:
        (version.publishOnWeb ?? true)
          ? `${await this.siteOrigin(publicationId)}/articles/${encodeURIComponent(version.slug)}`
          : null,
    });
    if (!validateEmailDesignDraft(design).valid) throw unavailable();
    return design;
  }
}
