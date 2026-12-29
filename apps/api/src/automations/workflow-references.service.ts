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

  /** Validates that every referenced segment, form, tag, plan, send and post belongs to `publicationId`. */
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
    const addRef = (list: RefSite[], id: string | null | undefined, stepId: string | null, path: string) => {
      if (id) list.push({ id: id.toLowerCase(), stepId, path });
    };

    if (graph.audience.type === 'SEGMENT') addRef(segments, graph.audience.segmentId, null, 'audience.segmentId');
    if (graph.trigger.type === 'SEGMENT_JOINED') addRef(segments, graph.trigger.segmentId, null, 'trigger.segmentId');
    if (graph.trigger.type === 'STARTS_PAYING' || graph.trigger.type === 'STOPS_PAYING') {
      addRef(plans, graph.trigger.planId, null, 'trigger.planId');
    }
    if (graph.trigger.type === 'LINK_CLICKED') {
      addRef(sends, graph.trigger.sendId, null, 'trigger.sendId');
      addRef(posts, graph.trigger.postId, null, 'trigger.postId');
    }

    graph.steps.forEach((step, idx) => {
      if (step.type === 'ADD_TAG') addRef(tags, step.tagId, step.id, `steps.${idx}.tagId`);
      else if (step.type === 'CHECK' && step.rule.type === 'IN_SEGMENT') {
        addRef(segments, step.rule.segmentId, step.id, `steps.${idx}.rule.segmentId`);
      } else if (step.type === 'CHECK' && step.rule.type === 'PAID') {
        addRef(plans, step.rule.planId, step.id, `steps.${idx}.rule.planId`);
      }
    });

    const checkRefs = async (
      refs: RefSite[],
      fetchIds: (ids: string[]) => Promise<{ id: string }[]>,
      code: string,
      message: string,
    ) => {
      if (!refs.length) return;
      const found = await fetchIds([...new Set(refs.map((r) => r.id))]);
      const valid = new Set(found.map((r) => r.id.toLowerCase()));
      for (const ref of refs) {
        if (!valid.has(ref.id)) issues.push({ code, stepId: ref.stepId, path: ref.path, message });
      }
    };

    await checkRefs(
      segments,
      (ids) => db.segment.findMany({ where: { publicationId, systemKey: null, id: { in: ids } }, select: { id: true } }),
      'segment_not_found',
      'Choose a segment in this publication',
    );
    await checkRefs(
      plans,
      (ids) => db.paidPlan.findMany({ where: { publicationId, id: { in: ids } }, select: { id: true } }),
      'plan_not_found',
      'Choose a paid plan in this publication',
    );
    await checkRefs(
      tags,
      (ids) => db.tag.findMany({ where: { publicationId, id: { in: ids } }, select: { id: true } }),
      'tag_not_found',
      'Choose a tag in this publication',
    );
    await checkRefs(
      posts,
      (ids) => db.post.findMany({ where: { publicationId, deletedAt: null, id: { in: ids } }, select: { id: true } }),
      'post_not_found',
      'Choose a post in this publication',
    );

    if (sends.length) {
      const foundSends = await db.emailSend.findMany({
        where: { publicationId, id: { in: [...new Set(sends.map((s) => s.id))] } },
        select: { id: true, postId: true },
      });
      const byId = new Map(foundSends.map((s) => [s.id.toLowerCase(), s]));
      for (const ref of sends) {
        const send = byId.get(ref.id);
        if (!send) {
          issues.push({ code: 'send_not_found', stepId: ref.stepId, path: ref.path, message: 'Choose a sent email in this publication' });
        } else if (
          graph.trigger.type === 'LINK_CLICKED' &&
          graph.trigger.postId &&
          send.postId?.toLowerCase() !== graph.trigger.postId.toLowerCase()
        ) {
          issues.push({
            code: 'send_post_mismatch',
            stepId: null,
            path: 'trigger.sendId',
            message: 'The selected email send does not belong to the selected post',
          });
        }
      }
    }

    if (graph.trigger.type === 'FORM_SUBMITTED' && graph.trigger.formId) {
      const formTrigger = graph.trigger;
      const formId = graph.trigger.formId.toLowerCase();
      const form = await db.form.findFirst({
        where: { publicationId, id: formId },
        select: { id: true, isLive: true, pageId: true, currentVersion: { select: { definition: true } } },
      });
      if (!form) {
        issues.push({ code: 'form_not_found', stepId: null, path: 'trigger.formId', message: 'Choose a form in this publication' });
      } else {
        const def = form.currentVersion?.definition as FormDefinition | undefined;
        if (!form.isLive || !form.pageId) {
          issues.push({ code: 'form_not_live', stepId: null, path: 'trigger.formId', message: 'This form is no longer live on your website' });
        }
        if (def?.subscriberOnboarding) {
          issues.push({ code: 'form_onboarding_not_allowed', stepId: null, path: 'trigger.formId', message: 'Subscriber onboarding forms cannot trigger automations' });
        }
        const fields = def?.fields ?? [];
        if (formTrigger.emailFieldId && !fields.some((f) => f.id === formTrigger.emailFieldId && f.type === 'email')) {
          issues.push({ code: 'form_email_field_invalid', stepId: null, path: 'trigger.emailFieldId', message: 'Choose a valid email field on the selected form' });
        }
        if (formTrigger.consentFieldId && !fields.some((f) => f.id === formTrigger.consentFieldId && f.type === 'checkbox')) {
          issues.push({ code: 'form_consent_field_invalid', stepId: null, path: 'trigger.consentFieldId', message: 'Choose a valid confirmation checkbox field on the selected form' });
        }
      }
    }

    return issues;
  }
}
