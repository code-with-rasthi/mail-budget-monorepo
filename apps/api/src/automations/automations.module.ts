import { Module } from '@nestjs/common';
import { AutomationsController } from './automations.controller.js';
import { AutomationsService } from './automations.service.js';
import { WorkflowReferencesService } from './workflow-references.service.js';

@Module({
  controllers: [AutomationsController],
  providers: [AutomationsService, WorkflowReferencesService],
  exports: [AutomationsService, WorkflowReferencesService],
})
export class AutomationsModule {}
