import { Controller, Get, Param, Query } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../auth/auth.decorators.js';
import { PublicSitesService } from './public-sites.service.js';

const hostQuery = z.object({ host: z.string().trim().min(1).max(300) });
const slugParam = z.string().trim().min(1).max(200);

/**
 * Published websites for readers, looked up by the host they visited. The web
 * app's server calls these when it renders a public site; no sign-in. Not rate
 * limited per IP: every reader's request arrives from the web server, which
 * caches the answers.
 */
@Controller('public/sites')
@Public()
export class PublicSitesController {
  constructor(private readonly sites: PublicSitesService) {}

  @Get()
  site(@Query({ schema: hostQuery }) query: { host: string }) {
    return this.sites.site(query.host);
  }

  @Get('posts/:slug')
  post(
    @Query({ schema: hostQuery }) query: { host: string },
    @Param('slug', { schema: slugParam }) slug: string,
  ) {
    return this.sites.post(query.host, slug);
  }
}
