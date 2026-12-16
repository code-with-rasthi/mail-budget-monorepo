import { Module } from '@nestjs/common';
import { PublicSitesController } from './public-sites.controller.js';
import { PublicSitesService } from './public-sites.service.js';

@Module({
  controllers: [PublicSitesController],
  providers: [PublicSitesService],
})
export class PublicSitesModule {}
