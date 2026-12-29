import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module.js';
import { EmailModule } from '../email/email.module.js';
import { PublicSitesModule } from '../public-sites/public-sites.module.js';
import { PublinnPlansModule } from '../publinn-plans/publinn-plans.module.js';
import { AutomationActivationService } from './automation-activation.service.js';
import { AutomationAdmissionService } from './automation-admission.service.js';
import { AutomationDraftsService } from './automation-drafts.service.js';
import { AutomationEmailSourcesService } from './automation-email-sources.service.js';
import { AutomationEmailChecksService } from './automation-email-checks.service.js';
import { AutomationExecutionService } from './automation-execution.service.js';
import { AutomationLifecycleService } from './automation-lifecycle.service.js';
import { AutomationPreflightService } from './automation-preflight.service.js';
import { AutomationReadersService } from './automation-readers.service.js';
import { AutomationReadinessService } from './automation-readiness.service.js';
import { AutomationSendingService } from './automation-sending.service.js';
import { AutomationsController } from './automations.controller.js';
import { AUTOMATIONS_CLOCK, AutomationsService, ENABLED_TRIGGERS } from './automations.service.js';
import { WorkflowLinksService } from './workflow-links.service.js';
import { WorkflowReferencesService } from './workflow-references.service.js';
import type { TriggerType } from './workflow.schemas.js';

@Module({
  imports: [AssetsModule, EmailModule, PublicSitesModule, PublinnPlansModule],
  controllers: [AutomationsController],
  providers: [
    AutomationsService,
    AutomationDraftsService,
    AutomationEmailSourcesService,
    AutomationEmailChecksService,
    AutomationPreflightService,
    AutomationActivationService,
    AutomationLifecycleService,
    AutomationReadersService,
    AutomationAdmissionService,
    AutomationExecutionService,
    AutomationSendingService,
    AutomationReadinessService,
    WorkflowLinksService,
    WorkflowReferencesService,
    // Later slices add each trigger once it is built and tested.
    { provide: ENABLED_TRIGGERS, useValue: new Set<TriggerType>(['SIGNUP']) },
    { provide: AUTOMATIONS_CLOCK, useValue: () => new Date() },
  ],
  exports: [AutomationsService, WorkflowReferencesService],
})
export class AutomationsModule {}
