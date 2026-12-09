import { Module } from '@nestjs/common';
import { WebsiteModule } from '../website/website.module.js';
import { ImportsController } from './imports.controller.js';
import { ImportsService } from './imports.service.js';

@Module({
  imports: [WebsiteModule],
  controllers: [ImportsController],
  providers: [ImportsService],
})
export class ImportsModule {}
