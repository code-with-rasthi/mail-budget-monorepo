import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module.js';
import { EmailModule } from '../email/email.module.js';
import { PublicSitesModule } from '../public-sites/public-sites.module.js';
import { PublinnPlansModule } from '../publinn-plans/publinn-plans.module.js';
import { AutomationActivationService } from './automation-activation.service.js';
import { AutomationAdmissionService } from './automation-admission.service.js';
import { AutomationDiagnosticsService } from './automation-diagnostics.service.js';
import { AutomationDraftsService } from './automation-drafts.service.js';
import { AutomationEmailSourcesService } from './automation-email-sources.service.js';
import { AutomationEmailChecksService } from './automation-email-checks.service.js';
import { AutomationExecutionService } from './automation-execution.service.js';
import { AutomationFormConfirmationsController } from './automation-form-confirmations.controller.js';
import { AutomationFormConfirmationsService } from './automation-form-confirmations.service.js';
import { AutomationFormNoticeService } from './automation-form-notice.service.js';
import { AutomationLifecycleService } from './automation-lifecycle.service.js';
import { AutomationPreflightService } from './automation-preflight.service.js';
import { AutomationReadersListService } from './automation-readers-list.service.js';
import { AutomationReadersService } from './automation-readers.service.js';
import { AutomationReadinessService } from './automation-readiness.service.js';
import { AutomationResultsService } from './automation-results.service.js';
import { AutomationScanService } from './automation-scan.service.js';
import { AutomationSendingService } from './automation-sending.service.js';
import { AutomationTestsService } from './automation-tests.service.js';
import { AutomationsController } from './automations.controller.js';
import { AUTOMATIONS_CLOCK, AutomationsService, ENABLED_TRIGGERS } from './automations.service.js';
import { WorkflowLinksService } from './workflow-links.service.js';
import { WorkflowReferencesService } from './workflow-references.service.js';
import type { TriggerType } from './workflow.schemas.js';

@Module({
  imports: [AssetsModule, EmailModule, PublicSitesModule, PublinnPlansModule],
  controllers: [AutomationsController, AutomationFormConfirmationsController],
  providers: [
    AutomationsService,
    AutomationDraftsService,
    AutomationEmailSourcesService,
    AutomationEmailChecksService,
    AutomationPreflightService,
    AutomationActivationService,
    AutomationLifecycleService,
    AutomationReadersService,
    AutomationResultsService,
    AutomationReadersListService,
    AutomationDiagnosticsService,
    AutomationAdmissionService,
    AutomationExecutionService,
    AutomationFormConfirmationsService,
    AutomationFormNoticeService,
    AutomationSendingService,
    AutomationScanService,
    AutomationTestsService,
    AutomationReadinessService,
    WorkflowLinksService,
    WorkflowReferencesService,
    // Each trigger is added once it is built and tested.
    {
      provide: ENABLED_TRIGGERS,
      useValue: new Set<TriggerType>([
        'SIGNUP',
        'FORM_SUBMITTED', // also needs its switch and confirmation page
        'SEGMENT_JOINED',
        'LINK_CLICKED',
        'QUIET',
        'SPECIAL_DATE',
        'STARTS_PAYING',
        'STOPS_PAYING',
        'PAYMENT_PROBLEM',
        'FREE_OPEN_THRESHOLD',
      ]),
    },
    { provide: AUTOMATIONS_CLOCK, useValue: () => new Date() },
  ],
  exports: [AutomationsService, WorkflowReferencesService],
})
export class AutomationsModule {}
