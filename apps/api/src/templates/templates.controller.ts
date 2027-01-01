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
  Query,
} from '@nestjs/common';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { uuidParam } from '../members/members.schemas.js';
import { CatalogService } from './catalog.service.js';
import {
  catalogKindQuerySchema,
  createTemplateSchema,
  revisionSchema,
  savedEmailSectionSchema,
  templateDraftSchema,
  templateKindQuerySchema,
  updateTemplateSchema,
  type CreateTemplateInput,
  type SavedEmailSectionInput,
  type TemplateDraftInput,
} from './templates.schemas.js';
import { TemplatesService } from './templates.service.js';
import { SavedEmailSectionsService } from './saved-email-sections.service.js';
import { z } from 'zod';

const revisionQuerySchema = z.object({
  revision: z.coerce.number().int().positive(),
});

@Controller('publications/:publicationId/email-sections')
export class SavedEmailSectionsController {
  constructor(private readonly sections: SavedEmailSectionsService) {}

  @Get()
  @RequirePermission('publication.read')
  list(@CurrentMembership() member: Membership) {
    return this.sections.list(member.publicationId);
  }

  @Post()
  @RequirePermission('templates.edit')
  create(@CurrentMembership() member: Membership, @Body({ schema: savedEmailSectionSchema }) input: SavedEmailSectionInput) {
    return this.sections.create(member, input);
  }
}

/** The product catalog: any signed-in user can browse and copy it. */
@Controller('templates')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  list(
    @Query({ schema: catalogKindQuerySchema }) query: { kind: 'EMAIL' | 'WEB' },
  ) {
    return this.catalog.list(query.kind);
  }

  @Get(':templateId')
  get(@Param('templateId', { schema: uuidParam }) id: string) {
    return this.catalog.get(id);
  }
}

/** A publication's own newsletter templates. Everyone who writes posts creates and edits them. */
@Controller('publications/:publicationId/templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  @RequirePermission('publication.read')
  list(
    @CurrentMembership() m: Membership,
    @Query({ schema: templateKindQuerySchema }) query: { kind: 'EMAIL' },
  ) {
    return this.templates.list(m.publicationId, query.kind);
  }

  @Post()
  @RequirePermission('templates.edit')
  create(
    @CurrentMembership() m: Membership,
    @Body({ schema: createTemplateSchema }) body: CreateTemplateInput,
  ) {
    return this.templates.create(m, body);
  }

  @Get(':templateId')
  @RequirePermission('publication.read')
  get(
    @CurrentMembership() m: Membership,
    @Param('templateId', { schema: uuidParam }) id: string,
  ) {
    return this.templates.get(m.publicationId, id);
  }

  @Get(':templateId/versions')
  @RequirePermission('publication.read')
  versions(
    @CurrentMembership() m: Membership,
    @Param('templateId', { schema: uuidParam }) id: string,
  ) {
    return this.templates.versions(m.publicationId, id);
  }

  @Patch(':templateId')
  @RequirePermission('templates.edit')
  update(
    @CurrentMembership() m: Membership,
    @Param('templateId', { schema: uuidParam }) id: string,
    @Body({ schema: updateTemplateSchema })
    body: { revision: number; description: string | null },
  ) {
    return this.templates.updateDetails(m, id, body.revision, body.description);
  }

  @Put(':templateId/draft')
  @RequirePermission('templates.edit')
  updateDraft(
    @CurrentMembership() m: Membership,
    @Param('templateId', { schema: uuidParam }) id: string,
    @Body({ schema: templateDraftSchema }) body: TemplateDraftInput,
  ) {
    return this.templates.updateDraft(m, id, body);
  }

  @Delete(':templateId/draft')
  @RequirePermission('templates.edit')
  discardDraft(
    @CurrentMembership() m: Membership,
    @Param('templateId', { schema: uuidParam }) id: string,
    @Query({ schema: revisionQuerySchema }) query: { revision: number },
  ) {
    return this.templates.discardDraft(m, id, query.revision);
  }

  @Post(':templateId/save')
  @RequirePermission('templates.edit')
  @HttpCode(200)
  save(
    @CurrentMembership() m: Membership,
    @Param('templateId', { schema: uuidParam }) id: string,
    @Body({ schema: revisionSchema }) body: { revision: number },
  ) {
    return this.templates.save(m, id, body.revision);
  }

  @Delete(':templateId')
  @RequirePermission('templates.delete')
  @HttpCode(204)
  async remove(
    @CurrentMembership() m: Membership,
    @Param('templateId', { schema: uuidParam }) id: string,
  ) {
    await this.templates.remove(m, id);
  }
}
