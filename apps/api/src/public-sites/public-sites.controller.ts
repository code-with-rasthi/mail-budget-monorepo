import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { Public } from '../auth/auth.decorators.js';
import { PublicSitesService } from './public-sites.service.js';

@Public()
@Controller('public/sites')
export class PublicSitesController {
  constructor(private readonly sites: PublicSitesService) {}

  @Get(':publicationSlug')
  @Header('Cache-Control', 'no-store')
  read(@Param('publicationSlug') slug: string, @Query('path') path: unknown) {
    return this.sites.read(slug, path === undefined ? '/' : path);
  }
}
