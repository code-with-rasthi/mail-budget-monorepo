import { Module } from '@nestjs/common';
import { CatalogService } from './catalog.service.js';
import {
  CatalogController,
  TemplatesController,
} from './templates.controller.js';
import { TemplatesService } from './templates.service.js';

@Module({
  controllers: [CatalogController, TemplatesController],
  providers: [CatalogService, TemplatesService],
  exports: [TemplatesService],
})
export class TemplatesModule {}
