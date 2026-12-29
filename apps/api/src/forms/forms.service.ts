import { createHmac, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  handleFormPublishedChanges,
  isFormConfirmationReady,
  recordFormSubmissionEvents,
} from '../automations/automation-form-trigger.js';
import { lockAutomationRegistryExclusive } from '../automations/automation-registry-lock.js';
import { errorName } from '../automations/automation-send-errors.js';
import { apiError } from '../common/errors.js';
import { decodeCursor, toPage } from '../common/pagination.js';
import type { Env } from '../config/env.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  mapOnboardingFields,
  ONBOARDING_FORM,
} from '../subscribers/onboarding-fields.js';
import { canonical } from '../templates/template-design.js';
import {
  checkSubmission,
  definitionOf,
  formBlocks,
  formName,
  type FormDefinition,
} from './form-rules.js';

type Tx = Prisma.TransactionClient;

/** blockId → formId for each published page, so the public site knows where to submit. */
export type PublishedForms = Record<string, Record<string, string>>;

const FORM_SELECT = {
  id: true,
  name: true,
  blockId: true,
  isLive: true,
  acceptingSubmissions: true,
  page: { select: { id: true, path: true, title: true } },
  currentVersion: { select: { id: true, version: true, definition: true } },
  createdAt: true,
  updatedAt: true,
  _count: { select: { submissions: true } },
} satisfies Prisma.FormSelect;

type FormRow = Prisma.FormGetPayload<{ select: typeof FORM_SELECT }>;

function formView({ currentVersion, _count, ...rest }: FormRow, full: boolean) {
  const definition = currentVersion?.definition as FormDefinition | undefined;
  return {
    ...rest,
    version: currentVersion?.version ?? null,
    fieldCount: definition?.fields.length ?? 0,
    /** Asks new subscribers for their preferences; its answers are not messages. */
    subscriberOnboarding: !!definition?.subscriberOnboarding,
    submissionCount: _count.submissions,
    ...(full && { definition: definition ?? null }),
  };
}

const SUBMISSION_SELECT = {
  id: true,
  data: true,
  createdAt: true,
  formVersion: { select: { version: true, definition: true } },
} satisfies Prisma.FormSubmissionSelect;

/** An answer with the fields of the version it answered; multi-select answers hold choice ids. */
function submissionView({
  formVersion,
  ...rest
}: Prisma.FormSubmissionGetPayload<{ select: typeof SUBMISSION_SELECT }>) {
  const { fields } = formVersion.definition as unknown as FormDefinition;
  return {
    ...rest,
    version: formVersion.version,
    fields: fields.map(({ id, label, type, choices }) => ({
      id,
      label,
      type,
      ...(type === 'multi-select' && {
        choices: (choices ?? []).map((choice) => ({
          id: choice.id,
          label: choice.label,
        })),
      }),
    })),
  };
}

const submissionNotFound = () =>
  apiError(404, 'submission_not_found', 'Submission not found');
const formNotFound = () => apiError(404, 'form_not_found', 'Form not found');

const CAPTURE_LOCK_TIMEOUT_MS = 250;
const CAPTURE_STATEMENT_TIMEOUT_MS = 500;
const SUBMIT_TX_TIMEOUT_MS = 10_000;

@Injectable()
export class FormsService {
  private readonly logger = new Logger(FormsService.name);
  private readonly ipSecret: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {
    this.ipSecret = config.get('JWT_SECRET', { infer: true });
  }

  /**
   * Called inside the website publish transaction with the pages going live.
   * Creates or updates a form per Form block (identity: page + block id),
   * adds a version when the fields change, and marks forms that left the
   * site as not live. Header/footer forms are not supported.
   */
  async syncPublished(
    tx: Tx,
    website: {
      id: string;
      publicationId: string;
      subscriberOnboardingPageId: string | null;
    },
    pages: { id: string; draft: unknown }[],
  ): Promise<PublishedForms> {
    await lockAutomationRegistryExclusive(tx, website.publicationId);
    const published: PublishedForms = {};
    const seen: string[] = [];
    const versionChanges: {
      id: string;
      name: string;
      oldDefinition: FormDefinition | null;
      newDefinition: FormDefinition;
      newVersionId: string;
    }[] = [];
    for (const page of pages) {
      for (const block of formBlocks(page.draft)) {
        const blockId = block.props.id;
        const definition = definitionOf(block);
        if (
          page.id === website.subscriberOnboardingPageId &&
          blockId === ONBOARDING_FORM.blockId
        ) {
          definition.subscriberOnboarding = {
            fields: await mapOnboardingFields(
              tx,
              website.publicationId,
              definition.fields,
            ),
          };
        }
        const form = await tx.form.upsert({
          where: { pageId_blockId: { pageId: page.id, blockId } },
          create: {
            publicationId: website.publicationId,
            websiteId: website.id,
            pageId: page.id,
            blockId,
            name: formName(block),
          },
          // The name comes from the block once; after that owners rename it in the inbox.
          update: { isLive: true },
          select: {
            id: true,
            name: true,
            currentVersion: { select: { version: true, definition: true } },
          },
        });
        if (
          !form.currentVersion ||
          canonical(form.currentVersion.definition) !== canonical(definition)
        ) {
          const oldDefinition =
            (form.currentVersion?.definition as unknown as FormDefinition) ?? null;
          const version = await tx.formVersion.create({
            data: {
              formId: form.id,
              version: (form.currentVersion?.version ?? 0) + 1,
              definition: definition as unknown as Prisma.InputJsonValue,
            },
            select: { id: true },
          });
          await tx.form.update({
            where: { id: form.id },
            data: { currentVersionId: version.id },
          });
          versionChanges.push({
            id: form.id,
            name: form.name,
            oldDefinition,
            newDefinition: definition,
            newVersionId: version.id,
          });
        }
        (published[page.id] ??= {})[blockId] = form.id;
        seen.push(form.id);
      }
    }
    const removedForms = await tx.form.findMany({
      where: { websiteId: website.id, id: { notIn: seen }, isLive: true },
      select: { id: true, name: true },
    });
    if (removedForms.length) {
      await tx.form.updateMany({
        where: { websiteId: website.id, id: { in: removedForms.map((f) => f.id) }, isLive: true },
        data: { isLive: false },
      });
    }
    await handleFormPublishedChanges(tx, {
      publicationId: website.publicationId,
      removedForms,
      versionChanges,
    });
    return published;
  }

  async list(publicationId: string) {
    const rows = await this.prisma.form.findMany({
      where: { publicationId },
      select: FORM_SELECT,
      orderBy: [{ isLive: 'desc' }, { createdAt: 'asc' }],
    });
    return { items: rows.map((r) => formView(r, false)) };
  }

  async get(publicationId: string, formId: string) {
    const row = await this.prisma.form.findFirst({
      where: { id: formId, publicationId },
      select: FORM_SELECT,
    });
    if (!row) throw formNotFound();
    const versions = await this.prisma.formVersion.findMany({
      where: { formId },
      select: { id: true, version: true, createdAt: true },
      orderBy: { version: 'desc' },
    });
    return { ...formView(row, true), versions };
  }

  /** Rename it in the inbox, or pause/resume submissions. */
  async update(
    publicationId: string,
    formId: string,
    input: { name?: string; acceptingSubmissions?: boolean },
  ) {
    const { count } = await this.prisma.form.updateMany({
      where: { id: formId, publicationId },
      data: input,
    });
    if (!count) throw formNotFound();
    if (input.name !== undefined) {
      await this.prisma.automation.updateMany({
        where: { publicationId, lastFormId: formId, deletedAt: null },
        data: { lastFormName: input.name },
      });
    }
    return this.get(publicationId, formId);
  }

  /** Newest first. Each item carries the fields of the version it answered. */
  async submissions(
    publicationId: string,
    formId: string,
    query: { limit: number; cursor?: string },
  ) {
    await this.get(publicationId, formId);
    const after = query.cursor
      ? decodeCursor(query.cursor, ['createdAt', 'id'] as const)
      : null;
    const rows = await this.prisma.formSubmission.findMany({
      where: {
        formId,
        publicationId,
        ...(after && {
          OR: [
            { createdAt: { lt: new Date(after.createdAt) } },
            { createdAt: new Date(after.createdAt), id: { lt: after.id } },
          ],
        }),
      },
      select: SUBMISSION_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    return toPage(
      rows,
      query.limit,
      (r) => ({ createdAt: r.createdAt.toISOString(), id: r.id }),
      submissionView,
    );
  }

  async submission(
    publicationId: string,
    formId: string,
    submissionId: string,
  ) {
    const row = await this.prisma.formSubmission.findFirst({
      where: { id: submissionId, formId, publicationId },
      select: SUBMISSION_SELECT,
    });
    if (!row) throw submissionNotFound();
    return submissionView(row);
  }

  async deleteSubmission(
    publicationId: string,
    formId: string,
    submissionId: string,
  ) {
    const { count } = await this.prisma.formSubmission.deleteMany({
      where: { id: submissionId, formId, publicationId },
    });
    if (!count) throw submissionNotFound();
  }

  /**
   * A visitor's response to a live form. The publication comes from the
   * form, never the request. With an Idempotency-Key, a retry returns the
   * first submission instead of storing a duplicate.
   */
  async submit(
    formId: string,
    values: Record<string, unknown>,
    meta: {
      idempotencyKey?: string;
      trap?: string;
      ip?: string;
      userAgent?: string;
    },
  ): Promise<{
    submission: { id: string; receivedAt: Date };
    created: boolean;
  }> {
    const form = await this.prisma.form.findFirst({
      where: { id: formId, isLive: true, publication: { deletedAt: null } },
      select: {
        id: true,
        publicationId: true,
        acceptingSubmissions: true,
        currentVersion: { select: { id: true, definition: true } },
      },
    });
    if (!form?.currentVersion) throw formNotFound();
    const definition = form.currentVersion
      .definition as unknown as FormDefinition;
    if (!form.acceptingSubmissions || definition.subscriberOnboarding)
      throw apiError(
        409,
        'form_closed',
        'This form is not accepting responses right now',
      );

    // A bot. It gets the usual answer, so it doesn't learn that nothing was saved.
    if (meta.trap)
      return {
        submission: { id: randomUUID(), receivedAt: new Date() },
        created: true,
      };

    if (meta.idempotencyKey) {
      const earlier = await this.prisma.formSubmission.findUnique({
        where: {
          formId_idempotencyKey: {
            formId,
            idempotencyKey: meta.idempotencyKey,
          },
        },
        select: { id: true, createdAt: true },
      });
      if (earlier)
        return {
          submission: { id: earlier.id, receivedAt: earlier.createdAt },
          created: false,
        };
    }

    const result = checkSubmission(definition, values);
    if ('errors' in result) {
      throw apiError(
        400,
        'invalid_submission',
        result.errors[0].message,
        result.errors,
      );
    }

    const formVersionId = form.currentVersion.id;
    const ipHash = meta.ip
      ? createHmac('sha256', this.ipSecret)
          .update(`form-ip:${meta.ip}`)
          .digest('hex')
      : null;
    const submissionData = {
      publicationId: form.publicationId,
      formId,
      formVersionId,
      data: result.values,
      idempotencyKey: meta.idempotencyKey ?? null,
      ipHash,
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
    };

    try {
      const confirmationReady = isFormConfirmationReady(this.config);
      const row = !confirmationReady
        ? await this.prisma.formSubmission.create({
            data: submissionData,
            select: { id: true, createdAt: true },
          })
        : await this.prisma.$transaction(
            async (tx) => {
              const created = await tx.formSubmission.create({
                data: submissionData,
                select: { id: true, createdAt: true },
              });
              // Bound event capture with short local lock/statement timeouts inside a
              // savepoint and restore them afterwards, so slow or failing capture never
              // delays, times out or loses an ordinary contact submission.
              const [{ prevLock, prevStmt }] = await tx.$queryRaw<
                { prevLock: string; prevStmt: string }[]
              >`
                SELECT current_setting('lock_timeout') AS "prevLock",
                       current_setting('statement_timeout') AS "prevStmt"`;
              await tx.$executeRawUnsafe('SAVEPOINT form_automation_event');
              try {
                await tx.$queryRaw`
                  SELECT set_config('lock_timeout', ${`${CAPTURE_LOCK_TIMEOUT_MS}ms`}, true),
                         set_config('statement_timeout', ${`${CAPTURE_STATEMENT_TIMEOUT_MS}ms`}, true)`;
                await recordFormSubmissionEvents(tx, {
                  publicationId: form.publicationId,
                  formId,
                  formVersionId,
                  definition,
                  submissionId: created.id,
                  values: result.values,
                  ipHash,
                  enabled: true,
                  submittedAt: created.createdAt,
                });
                await tx.$executeRawUnsafe('RELEASE SAVEPOINT form_automation_event');
              } catch (captureErr) {
                await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT form_automation_event');
                this.logger.warn(`Form automation event capture skipped (${errorName(captureErr)})`);
              } finally {
                await tx.$queryRaw`
                  SELECT set_config('lock_timeout', ${prevLock}, true),
                         set_config('statement_timeout', ${prevStmt}, true)`;
              }
              return created;
            },
            // Match generations as of the submission insert, even if activation commits during capture.
            { timeout: SUBMIT_TX_TIMEOUT_MS, isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
          );
      return {
        submission: { id: row.id, receivedAt: row.createdAt },
        created: true,
      };
    } catch (err) {
      // The same key raced in at the same moment: return that one.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002' &&
        meta.idempotencyKey
      ) {
        return this.submit(formId, values, meta);
      }
      throw err;
    }
  }
}
