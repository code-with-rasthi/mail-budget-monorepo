import { Module } from '@nestjs/common';
import { FormsModule } from '../forms/forms.module.js';
import { WebsiteController } from './website.controller.js';
import { WebsiteService } from './website.service.js';

@Module({
  imports: [FormsModule],
  controllers: [WebsiteController],
  providers: [WebsiteService],
  exports: [WebsiteService],
})
export class WebsiteModule {}
