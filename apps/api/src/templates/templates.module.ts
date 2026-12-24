import { Module } from '@nestjs/common';
import { CatalogService } from './catalog.service.js';
import {
  CatalogController,
  SavedEmailSectionsController,
  TemplatesController,
} from './templates.controller.js';
import { TemplatesService } from './templates.service.js';
import { SavedEmailSectionsService } from './saved-email-sections.service.js';

@Module({
  controllers: [CatalogController, TemplatesController, SavedEmailSectionsController],
  providers: [CatalogService, TemplatesService, SavedEmailSectionsService],
  exports: [TemplatesService],
})
export class TemplatesModule {}
