import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module.js';
import { AutomationDraftsService } from './automation-drafts.service.js';
import { AutomationEmailSourcesService } from './automation-email-sources.service.js';
import { AutomationsController } from './automations.controller.js';
import { AutomationsService } from './automations.service.js';
import { WorkflowReferencesService } from './workflow-references.service.js';

@Module({
  imports: [AssetsModule],
  controllers: [AutomationsController],
  providers: [AutomationsService, AutomationDraftsService, AutomationEmailSourcesService, WorkflowReferencesService],
  exports: [AutomationsService, WorkflowReferencesService],
})
export class AutomationsModule {}
