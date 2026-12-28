import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module.js';
import { EmailModule } from '../email/email.module.js';
import { PublicSitesModule } from '../public-sites/public-sites.module.js';
import { PublinnPlansModule } from '../publinn-plans/publinn-plans.module.js';
import { AutomationDraftsService } from './automation-drafts.service.js';
import { AutomationEmailSourcesService } from './automation-email-sources.service.js';
import { AutomationEmailChecksService } from './automation-email-checks.service.js';
import { AutomationPreflightService } from './automation-preflight.service.js';
import { AutomationReadinessService } from './automation-readiness.service.js';
import { AutomationsController } from './automations.controller.js';
import { AutomationsService, ENABLED_TRIGGERS } from './automations.service.js';
import { WorkflowLinksService } from './workflow-links.service.js';
import { WorkflowReferencesService } from './workflow-references.service.js';

@Module({
  imports: [AssetsModule, EmailModule, PublicSitesModule, PublinnPlansModule],
  controllers: [AutomationsController],
  providers: [
    AutomationsService,
    AutomationDraftsService,
    AutomationEmailSourcesService,
    AutomationEmailChecksService,
    AutomationPreflightService,
    AutomationReadinessService,
    WorkflowLinksService,
    WorkflowReferencesService,
    // None works yet. Later slices add each trigger once it is built and tested.
    { provide: ENABLED_TRIGGERS, useValue: new Set() },
  ],
  exports: [AutomationsService, WorkflowReferencesService],
})
export class AutomationsModule {}
