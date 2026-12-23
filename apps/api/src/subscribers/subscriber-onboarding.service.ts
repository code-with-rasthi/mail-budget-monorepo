import { Injectable } from '@nestjs/common';
import { apiError } from '../common/errors.js';
import { checkSubmission, type FormDefinition } from '../forms/form-rules.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { jsonObject, ONBOARDING_FORM } from './onboarding-fields.js';
import { OnboardingTokens } from './onboarding-tokens.js';

const unavailable = () =>
  apiError(
    409,
    'onboarding_unavailable',
    'This onboarding form is no longer available.',
  );
const invalidSession = () =>
  apiError(
    401,
    'invalid_onboarding_session',
    'This signup session is no longer available.',
  );

@Injectable()
export class SubscriberOnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: OnboardingTokens,
  ) {}

  async complete(slug: string, token: string, values: Record<string, unknown>) {
    const claims = await this.tokens.verify(token);
    if (!claims) throw invalidSession();
    const { sub: subscriberId, publicationId, pageId } = claims;

    await this.prisma.$transaction(async (tx) => {
      // Hold the live definition steady while accepting a response.
      const [website] = await tx.$queryRaw<{ id: string }[]>`
        SELECT website.id
        FROM websites AS website
        JOIN publications AS publication ON publication.id = website.publication_id
        WHERE publication.id = ${publicationId}::uuid
          AND publication.slug = ${slug}
          AND publication.deleted_at IS NULL
          AND website.subscriber_onboarding_enabled
          AND website.subscriber_onboarding_page_id = ${pageId}::uuid
          AND website.published_version_id IS NOT NULL
        FOR SHARE OF website
      `;
      if (!website) throw unavailable();

      // The first completed request wins, even if the browser retries after a lost response.
      const [subscriber] = await tx.$queryRaw<{ metadata: Prisma.JsonValue }[]>`
        SELECT metadata FROM subscribers
        WHERE id = ${subscriberId}::uuid AND publication_id = ${publicationId}::uuid
          AND status = 'ACTIVE'
        FOR NO KEY UPDATE
      `;
      if (!subscriber) throw invalidSession();
      const metadata = jsonObject(subscriber.metadata);
      if (typeof metadata.onboardingCompletedAt === 'string') return;

      const form = await tx.form.findFirst({
        where: {
          publicationId,
          websiteId: website.id,
          pageId,
          blockId: ONBOARDING_FORM.blockId,
          isLive: true,
          acceptingSubmissions: true,
        },
        select: { currentVersion: { select: { definition: true } } },
      });
      const definition = form?.currentVersion?.definition as unknown as
        FormDefinition | undefined;
      const mappings = definition?.subscriberOnboarding?.fields;
      if (!definition || !mappings || !Object.keys(mappings).length)
        throw unavailable();
      const checked = checkSubmission(definition, values);
      if ('errors' in checked) {
        throw apiError(
          400,
          'invalid_submission',
          checked.errors[0].message,
          checked.errors,
        );
      }

      const name = checked.values[ONBOARDING_FORM.nameFieldId];
      const selections = checked.values[ONBOARDING_FORM.interestsFieldId];
      const interests = mappings[ONBOARDING_FORM.interestsFieldId];
      const updatedMetadata = {
        ...metadata,
        onboardingCompletedAt: new Date().toISOString(),
      };
      const data: Prisma.SubscriberUpdateInput = { metadata: updatedMetadata };
      if (
        mappings[ONBOARDING_FORM.nameFieldId]?.kind === 'built-in' &&
        typeof name === 'string' &&
        name
      )
        data.name = name;

      if (interests?.kind === 'custom' && Array.isArray(selections)) {
        const field = await tx.subscriberCustomField.findUnique({
          where: { id: interests.fieldId, publicationId },
          select: { id: true },
        });
        if (!field) throw unavailable();
        data.metadata = {
          ...updatedMetadata,
          customFields: {
            ...jsonObject(metadata.customFields),
            [field.id]: selections,
          },
        };
      }

      await tx.subscriber.update({
        where: { id: subscriberId, publicationId },
        data,
      });
    });
  }
}
