import { Injectable } from '@nestjs/common';
import type { FormDefinition } from '../forms/form-rules.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { WorkflowGraph } from './workflow.schemas.js';
import type { WorkflowIssue } from './workflow-validation.js';

type RefSite = { id: string; stepId: string | null; path: string };

@Injectable()
export class WorkflowReferencesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Validates that every segment, form, tag, plan, send and post referenced by `graph`
   * belongs to `publicationId` (and that referenced forms/fields are live and usable).
   */
  async validateTenantReferences(
    publicationId: string,
    graph: WorkflowGraph,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<WorkflowIssue[]> {
    const issues: WorkflowIssue[] = [];
    const segments: RefSite[] = [];
    const plans: RefSite[] = [];
    const tags: RefSite[] = [];
    const sends: RefSite[] = [];
    const posts: RefSite[] = [];

    if (graph.audience.type === 'SEGMENT' && graph.audience.segmentId) {
      segments.push({
        id: graph.audience.segmentId,
        stepId: null,
        path: 'audience.segmentId',
      });
    }

    if (graph.trigger.type === 'SEGMENT_JOINED' && graph.trigger.segmentId) {
      segments.push({
        id: graph.trigger.segmentId,
        stepId: null,
        path: 'trigger.segmentId',
      });
    }
    if (
      (graph.trigger.type === 'STARTS_PAYING' ||
        graph.trigger.type === 'STOPS_PAYING') &&
      graph.trigger.planId
    ) {
      plans.push({
        id: graph.trigger.planId,
        stepId: null,
        path: 'trigger.planId',
      });
    }
    if (graph.trigger.type === 'LINK_CLICKED') {
      if (graph.trigger.sendId) {
        sends.push({
          id: graph.trigger.sendId,
          stepId: null,
          path: 'trigger.sendId',
        });
      }
      if (graph.trigger.postId) {
        posts.push({
          id: graph.trigger.postId,
          stepId: null,
          path: 'trigger.postId',
        });
      }
    }

    graph.steps.forEach((step, idx) => {
      if (step.type === 'ADD_TAG' && step.tagId) {
        tags.push({
          id: step.tagId,
          stepId: step.id,
          path: `steps.${idx}.tagId`,
        });
      } else if (step.type === 'CHECK') {
        if (step.rule.type === 'IN_SEGMENT' && step.rule.segmentId) {
          segments.push({
            id: step.rule.segmentId,
            stepId: step.id,
            path: `steps.${idx}.rule.segmentId`,
          });
        } else if (step.rule.type === 'PAID' && step.rule.planId) {
          plans.push({
            id: step.rule.planId,
            stepId: step.id,
            path: `steps.${idx}.rule.planId`,
          });
        }
      }
    });

    if (segments.length) {
      const ids = [...new Set(segments.map((s) => s.id))];
      const found = await db.segment.findMany({
        where: { publicationId, systemKey: null, id: { in: ids } },
        select: { id: true },
      });
      const valid = new Set(found.map((r) => r.id));
      for (const ref of segments) {
        if (!valid.has(ref.id)) {
          issues.push({
            code: 'segment_not_found',
            stepId: ref.stepId,
            path: ref.path,
            message: 'Choose a segment in this publication',
          });
        }
      }
    }

    if (plans.length) {
      const ids = [...new Set(plans.map((p) => p.id))];
      const found = await db.paidPlan.findMany({
        where: { publicationId, id: { in: ids } },
        select: { id: true },
      });
      const valid = new Set(found.map((r) => r.id));
      for (const ref of plans) {
        if (!valid.has(ref.id)) {
          issues.push({
            code: 'plan_not_found',
            stepId: ref.stepId,
            path: ref.path,
            message: 'Choose a paid plan in this publication',
          });
        }
      }
    }

    if (tags.length) {
      const ids = [...new Set(tags.map((t) => t.id))];
      const found = await db.tag.findMany({
        where: { publicationId, id: { in: ids } },
        select: { id: true },
      });
      const valid = new Set(found.map((r) => r.id));
      for (const ref of tags) {
        if (!valid.has(ref.id)) {
          issues.push({
            code: 'tag_not_found',
            stepId: ref.stepId,
            path: ref.path,
            message: 'Choose a tag in this publication',
          });
        }
      }
    }

    if (sends.length) {
      const ids = [...new Set(sends.map((s) => s.id))];
      const found = await db.emailSend.findMany({
        where: { publicationId, id: { in: ids } },
        select: { id: true },
      });
      const valid = new Set(found.map((r) => r.id));
      for (const ref of sends) {
        if (!valid.has(ref.id)) {
          issues.push({
            code: 'send_not_found',
            stepId: ref.stepId,
            path: ref.path,
            message: 'Choose a sent email in this publication',
          });
        }
      }
    }

    if (posts.length) {
      const ids = [...new Set(posts.map((p) => p.id))];
      const found = await db.post.findMany({
        where: { publicationId, deletedAt: null, id: { in: ids } },
        select: { id: true },
      });
      const valid = new Set(found.map((r) => r.id));
      for (const ref of posts) {
        if (!valid.has(ref.id)) {
          issues.push({
            code: 'post_not_found',
            stepId: ref.stepId,
            path: ref.path,
            message: 'Choose a post in this publication',
          });
        }
      }
    }

    if (graph.trigger.type === 'FORM_SUBMITTED' && graph.trigger.formId) {
      const formTrigger = graph.trigger;
      const formId = graph.trigger.formId;
      const form = await db.form.findFirst({
        where: { publicationId, id: formId },
        select: {
          id: true,
          isLive: true,
          currentVersion: { select: { definition: true } },
        },
      });
      if (!form) {
        issues.push({
          code: 'form_not_found',
          stepId: null,
          path: 'trigger.formId',
          message: 'Choose a form in this publication',
        });
      } else {
        const definition = form.currentVersion?.definition as
          | FormDefinition
          | undefined;
        if (!form.isLive) {
          issues.push({
            code: 'form_not_live',
            stepId: null,
            path: 'trigger.formId',
            message: 'This form is no longer live on your website',
          });
        }
        if (definition?.subscriberOnboarding) {
          issues.push({
            code: 'form_onboarding_not_allowed',
            stepId: null,
            path: 'trigger.formId',
            message: 'Subscriber onboarding forms cannot trigger automations',
          });
        }
        const fields = definition?.fields ?? [];
        if (formTrigger.emailFieldId) {
          const emailField = fields.find(
            (f) => f.id === formTrigger.emailFieldId && f.type === 'email',
          );
          if (!emailField) {
            issues.push({
              code: 'form_email_field_invalid',
              stepId: null,
              path: 'trigger.emailFieldId',
              message: 'Choose a valid email field on the selected form',
            });
          }
        }
        if (formTrigger.consentFieldId) {
          const consentField = fields.find(
            (f) =>
              f.id === formTrigger.consentFieldId && f.type === 'checkbox',
          );
          if (!consentField) {
            issues.push({
              code: 'form_consent_field_invalid',
              stepId: null,
              path: 'trigger.consentFieldId',
              message:
                'Choose a valid confirmation checkbox field on the selected form',
            });
          }
        }
      }
    }

    return issues;
  }
}
