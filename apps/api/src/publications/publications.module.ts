import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module.js';
import { PublinnPlansModule } from '../publinn-plans/publinn-plans.module.js';
import { PublicationsController } from './publications.controller.js';
import { PublicationsService } from './publications.service.js';

@Module({
  imports: [AssetsModule, PublinnPlansModule],
  controllers: [PublicationsController],
  providers: [PublicationsService],
})
export class PublicationsModule {}
