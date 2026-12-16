import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module.js';
import { PublicSitesController } from './public-sites.controller.js';
import { PublicSitesService } from './public-sites.service.js';

@Module({
  imports: [AssetsModule],
  controllers: [PublicSitesController],
  providers: [PublicSitesService],
})
export class PublicSitesModule {}
