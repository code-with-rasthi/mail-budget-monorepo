import { Body, Controller, Get, Header, Headers, HttpCode, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { LimitPerUser } from '../common/limit-per-user.js';
import type { PageQuery } from '../common/pagination.js';
import { uuidParam } from '../members/members.schemas.js';
import {
  activateAutomationSchema,
  copyAutomationSchema,
  copyEmailSchema,
  createAutomationSchema,
  listAutomationsSchema,
  preflightSchema,
  renameAutomationSchema,
  saveDraftSchema,
  saveEmailSchema,
  type ActivateAutomationInput,
  type CopyAutomationInput,
  type CopyEmailInput,
  type CreateAutomationInput,
  type PreflightInput,
  type RenameAutomationInput,
  type SaveDraftInput,
  type SaveEmailInput,
} from './automation-drafts.schemas.js';
import { AutomationActivationService } from './automation-activation.service.js';
import { AutomationDraftsService } from './automation-drafts.service.js';
import { AutomationPreflightService } from './automation-preflight.service.js';
import { AutomationsService } from './automations.service.js';
import { optionsQuerySchema, stepIdSchema, type OptionsQuery } from './workflow.schemas.js';

@Controller('publications/:publicationId/automations')
@RequirePermission('publication.update')
export class AutomationsController {
  constructor(
    private readonly automations: AutomationsService,
    private readonly drafts: AutomationDraftsService,
    private readonly preflights: AutomationPreflightService,
    private readonly activation: AutomationActivationService,
  ) {}

  @Get()
  @RequirePermission('analytics.read')
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentMembership() m: Membership, @Query({ schema: listAutomationsSchema }) query: PageQuery) {
    return this.drafts.list(m.publicationId, query);
  }

  @Post()
  create(
    @CurrentMembership() m: Membership,
    @Headers('idempotency-key') key: string | undefined,
    @Body({ schema: createAutomationSchema }) body: CreateAutomationInput,
  ) {
    return this.drafts.create(m, key, body);
  }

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

  @Get(':automationId')
  @Header('Cache-Control', 'private, no-store')
  get(@CurrentMembership() m: Membership, @Param('automationId', { schema: uuidParam }) id: string) {
    return this.drafts.get(m.publicationId, id);
  }

  @Patch(':automationId')
  rename(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Body({ schema: renameAutomationSchema }) body: RenameAutomationInput,
  ) {
    return this.drafts.rename(m, id, body);
  }

  @Put(':automationId/draft')
  saveDraft(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Body({ schema: saveDraftSchema }) body: SaveDraftInput,
  ) {
    return this.drafts.saveDraft(m, id, body);
  }

  @Post(':automationId/preflight')
  @HttpCode(200)
  @LimitPerUser(10)
  preflight(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Body({ schema: preflightSchema }) body: PreflightInput,
  ) {
    return this.preflights.preflight(m, id, body);
  }

  @Post(':automationId/activate')
  async activate(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body({ schema: activateAutomationSchema }) body: ActivateAutomationInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.activation.activate(m, id, key, body);
    res.status(result.batchId ? 202 : 200);
    return result;
  }

  @Get(':automationId/operations/:operationId')
  @RequirePermission('publication.read')
  @Header('Cache-Control', 'private, no-store')
  getOperation(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Param('operationId', { schema: uuidParam }) operationId: string,
  ) {
    return this.activation.getOperation(m, id, operationId);
  }

  @Post(':automationId/copy')
  copy(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body({ schema: copyAutomationSchema }) body: CopyAutomationInput,
  ) {
    return this.drafts.copy(m, id, key, body);
  }

  @Get(':automationId/emails/:stepId')
  @Header('Cache-Control', 'private, no-store')
  getEmail(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Param('stepId', { schema: stepIdSchema }) stepId: string,
  ) {
    return this.drafts.getEmail(m.publicationId, id, stepId);
  }

  @Put(':automationId/emails/:stepId')
  saveEmail(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Param('stepId', { schema: stepIdSchema }) stepId: string,
    @Body({ schema: saveEmailSchema }) body: SaveEmailInput,
  ) {
    return this.drafts.saveEmail(m, id, stepId, body);
  }

  @Post(':automationId/emails/:stepId/copy')
  copyEmail(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Param('stepId', { schema: stepIdSchema }) stepId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body({ schema: copyEmailSchema }) body: CopyEmailInput,
  ) {
    return this.drafts.copyEmail(m, id, stepId, key, body);
  }
}
