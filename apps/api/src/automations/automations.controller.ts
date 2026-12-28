import { Controller, Get, Header, Query } from '@nestjs/common';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { AutomationsService } from './automations.service.js';
import { optionsQuerySchema, type OptionsQuery } from './workflow.schemas.js';

@Controller('publications/:publicationId/automations')
@RequirePermission('publication.update')
export class AutomationsController {
  constructor(private readonly automations: AutomationsService) {}

  @Get('catalog')
  @Header('Cache-Control', 'private, no-store')
  catalog(@CurrentMembership() m: Membership) {
    return this.automations.catalog(m);
  }

  @Get('options')
  @Header('Cache-Control', 'private, no-store')
  options(
    @CurrentMembership() m: Membership,
    @Query({ schema: optionsQuerySchema }) query: OptionsQuery,
  ) {
    return this.automations.options(m, query);
  }
}
