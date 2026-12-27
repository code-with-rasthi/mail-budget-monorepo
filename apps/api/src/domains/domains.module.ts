import { Module } from '@nestjs/common';
import { PublinnPlansModule } from '../publinn-plans/publinn-plans.module.js';
import { DomainsController } from './domains.controller.js';
import { DomainsService } from './domains.service.js';

@Module({
  imports: [PublinnPlansModule],
  controllers: [DomainsController],
  providers: [DomainsService],
})
export class DomainsModule {}
