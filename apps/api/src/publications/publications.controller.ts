import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/token.service.js';
import {
  createPublicationSchema,
  slugQuerySchema,
  updatePublicationSchema,
  type CreatePublicationInput,
  type UpdatePublicationInput,
} from './publications.schemas.js';
import { PublicationsService } from './publications.service.js';

@Controller('publications')
export class PublicationsController {
  constructor(private readonly publications: PublicationsService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    return { items: await this.publications.listForUser(user.id) };
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createPublicationSchema }) body: CreatePublicationInput,
  ) {
    return this.publications.create(user.id, body);
  }

  /** For the onboarding form: is this subdomain free? Declared before :publicationId. */
  @Get('slug-availability')
  slugAvailability(
    @Query({ schema: slugQuerySchema }) query: { slug: string },
  ) {
    return this.publications.slugAvailability(query.slug);
  }

  @Get(':publicationId')
  get(@CurrentMembership() m: Membership) {
    return this.publications.get(m.publicationId, m.role);
  }

  @Patch(':publicationId')
  @RequirePermission('publication.update')
  update(
    @CurrentMembership() m: Membership,
    @Body({ schema: updatePublicationSchema }) body: UpdatePublicationInput,
  ) {
    return this.publications.update(m.publicationId, m.role, body);
  }

  @Delete(':publicationId')
  @RequirePermission('publication.delete')
  @HttpCode(204)
  async remove(@CurrentMembership() m: Membership) {
    await this.publications.remove(m.publicationId);
  }
}
