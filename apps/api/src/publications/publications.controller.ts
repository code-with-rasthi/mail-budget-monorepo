import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Patch,
  Post,
  Put,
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
  mailingAddressUpdateSchema,
  slugQuerySchema,
  updateEmailSettingsSchema,
  updatePublicationSchema,
  updateWelcomeDesignSchema,
  welcomeEmailSchema,
  welcomeEnabledSchema,
  type CreatePublicationInput,
  type MailingAddressUpdate,
  type UpdatePublicationInput,
  type UpdateEmailSettings,
  type UpdateWelcomeDesign,
  type WelcomeEmailInput,
  type WelcomeEnabledInput,
} from './publications.schemas.js';
import { PublicationsService } from './publications.service.js';

@Controller('publications')
export class PublicationsController {
  constructor(private readonly publications: PublicationsService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    return { items: await this.publications.listForUser(user.id) };
  }

  @Get('overview')
  @Header('Cache-Control', 'private, no-store')
  async overview(@CurrentUser() user: AuthUser) {
    return { items: await this.publications.overviewForUser(user.id) };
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
  @RequirePermission('publication.read')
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

  @Put(':publicationId/mailing-address')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('publication.update')
  saveMailingAddress(
    @CurrentMembership() m: Membership,
    @Body({ schema: mailingAddressUpdateSchema }) { address }: MailingAddressUpdate,
  ) {
    return this.publications.saveMailingAddress(m.publicationId, m.role, address);
  }

  @Get(':publicationId/email-settings')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('publication.read')
  getEmailSettings(@CurrentMembership() m: Membership) {
    return this.publications.getEmailSettings(m.publicationId, m.role);
  }

  @Patch(':publicationId/email-settings')
  @RequirePermission('publication.update')
  updateEmailSettings(
    @CurrentMembership() m: Membership,
    @Body({ schema: updateEmailSettingsSchema }) body: UpdateEmailSettings,
  ) {
    return this.publications.updateEmailSettings(m.publicationId, body);
  }

  @Get(':publicationId/welcome-email')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('publication.update')
  getWelcomeEmail(@CurrentMembership() m: Membership) {
    return this.publications.getWelcomeEmail(m.publicationId);
  }

  @Put(':publicationId/welcome-email')
  @RequirePermission('publication.update')
  saveWelcomeEmail(
    @CurrentMembership() m: Membership,
    @Body({ schema: welcomeEmailSchema }) body: WelcomeEmailInput,
  ) {
    return this.publications.saveWelcomeEmail(m.publicationId, body);
  }

  @Get(':publicationId/welcome-email/design')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('publication.update')
  getWelcomeDesign(@CurrentMembership() m: Membership) {
    return this.publications.getWelcomeDesign(m.publicationId);
  }

  @Put(':publicationId/welcome-email/design')
  @RequirePermission('publication.update')
  saveWelcomeDesign(
    @CurrentMembership() m: Membership,
    @Body({ schema: updateWelcomeDesignSchema }) input: UpdateWelcomeDesign,
  ) {
    return this.publications.saveWelcomeDesign(m.publicationId, input);
  }

  @Patch(':publicationId/welcome-email')
  @RequirePermission('publication.update')
  setWelcomeEnabled(
    @CurrentMembership() m: Membership,
    @Body({ schema: welcomeEnabledSchema }) { enabled, revision }: WelcomeEnabledInput,
  ) {
    return this.publications.setWelcomeEnabled(m.publicationId, enabled, revision);
  }

  @Delete(':publicationId')
  @RequirePermission('publication.delete')
  @HttpCode(204)
  async remove(@CurrentMembership() m: Membership) {
    await this.publications.remove(m.publicationId);
  }
}
