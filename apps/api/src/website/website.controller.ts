import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { uuidParam } from '../members/members.schemas.js';
import {
  applyTemplateSchema,
  createPageSchema,
  partParam,
  publishWebsiteSchema,
  reorderPagesSchema,
  subscriberOnboardingSchema,
  subscriberOnboardingTemplateSchema,
  updatePageSchema,
  updatePartSchema,
  type CreatePageInput,
  type PartKey,
  type UpdatePageInput,
  type UpdatePartInput,
} from './website.schemas.js';
import { WebsiteService } from './website.service.js';

/**
 * Members and above read, change and publish the website. Contributors get only
 * what previewing a post needs (article-preview).
 */
@Controller('publications/:publicationId/website')
@RequirePermission('website.edit')
export class WebsiteController {
  constructor(private readonly website: WebsiteService) {}

  @Get()
  overview(@CurrentMembership() m: Membership) {
    return this.website.overview(m.publicationId);
  }

  @Post()
  createBlank(@CurrentMembership() m: Membership) {
    return this.website.createBlank(m);
  }

  @Post('apply-template')
  @HttpCode(200)
  applyTemplate(
    @CurrentMembership() m: Membership,
    @Body({ schema: applyTemplateSchema })
    body: { templateId: string; replace: boolean },
  ) {
    return this.website.applyTemplate(m, body.templateId, body.replace);
  }

  @Post('publish')
  @HttpCode(200)
  publish(
    @CurrentMembership() m: Membership,
    @Body({ schema: publishWebsiteSchema }) body: { revision: number },
  ) {
    return this.website.publish(m, body.revision);
  }

  /** The article layout, header and footer around a post, with page links but no page content. */
  @Get('article-preview')
  @RequirePermission('posts.edit')
  articlePreview(@CurrentMembership() m: Membership) {
    return this.website.articlePreview(m.publicationId);
  }

  @Get('versions')
  versions(@CurrentMembership() m: Membership) {
    return this.website.versions(m.publicationId);
  }

  @Get('subscriber-onboarding')
  @RequirePermission('publication.update')
  subscriberOnboarding(@CurrentMembership() m: Membership) {
    return this.website.subscriberOnboarding(m.publicationId);
  }

  @Put('subscriber-onboarding')
  @RequirePermission('publication.update')
  setSubscriberOnboarding(
    @CurrentMembership() m: Membership,
    @Body({ schema: subscriberOnboardingSchema }) body: { enabled: boolean },
  ) {
    return this.website.setSubscriberOnboarding(m, body.enabled);
  }

  @Put('subscriber-onboarding/template')
  @RequirePermission('publication.update')
  applySubscriberOnboardingTemplate(
    @CurrentMembership() m: Membership,
    @Body({ schema: subscriberOnboardingTemplateSchema })
    body: { template: 'split-image'; version: number },
  ) {
    return this.website.applySubscriberOnboardingTemplate(m, body.version);
  }

  @Post('pages')
  createPage(
    @CurrentMembership() m: Membership,
    @Body({ schema: createPageSchema }) body: CreatePageInput,
  ) {
    return this.website.createPage(m, body);
  }

  @Put('pages/order')
  reorder(
    @CurrentMembership() m: Membership,
    @Body({ schema: reorderPagesSchema }) body: { pageIds: string[] },
  ) {
    return this.website.reorderPages(m, body.pageIds);
  }

  @Get('pages/:pageId')
  getPage(
    @CurrentMembership() m: Membership,
    @Param('pageId', { schema: uuidParam }) pageId: string,
  ) {
    return this.website.getPage(m.publicationId, pageId);
  }

  @Patch('pages/:pageId')
  updatePage(
    @CurrentMembership() m: Membership,
    @Param('pageId', { schema: uuidParam }) pageId: string,
    @Body({ schema: updatePageSchema }) body: UpdatePageInput,
  ) {
    return this.website.updatePage(m, pageId, body);
  }

  @Delete('pages/:pageId')
  @HttpCode(204)
  async deletePage(
    @CurrentMembership() m: Membership,
    @Param('pageId', { schema: uuidParam }) pageId: string,
  ) {
    await this.website.deletePage(m, pageId);
  }

  @Get('parts/:part')
  getPart(
    @CurrentMembership() m: Membership,
    @Param('part', { schema: partParam }) part: PartKey,
  ) {
    return this.website.getPart(m.publicationId, part);
  }

  @Put('parts/:part')
  updatePart(
    @CurrentMembership() m: Membership,
    @Param('part', { schema: partParam }) part: PartKey,
    @Body({ schema: updatePartSchema }) body: UpdatePartInput,
  ) {
    return this.website.updatePart(m, part, body.version, body.data);
  }
}
