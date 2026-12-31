import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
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
  publishAutomationChangesSchema,
  renameAutomationSchema,
  saveDraftSchema,
  saveEmailSchema,
  type ActivateAutomationInput,
  type CopyAutomationInput,
  type CopyEmailInput,
  type CreateAutomationInput,
  type PreflightInput,
  type PublishAutomationChangesInput,
  type RenameAutomationInput,
  type SaveDraftInput,
  type SaveEmailInput,
} from './automation-drafts.schemas.js';
import { AutomationActivationService } from './automation-activation.service.js';
import { AutomationDraftsService } from './automation-drafts.service.js';
import { repairFormSchema, type RepairFormInput } from './automation-form-repair.js';
import {
  turnOffAutomationSchema,
  undoAutomationSchema,
  type TurnOffAutomationInput,
  type UndoAutomationInput,
} from './automation-lifecycle.schemas.js';
import { AutomationLifecycleService } from './automation-lifecycle.service.js';
import { AutomationPreflightService } from './automation-preflight.service.js';
import {
  addReadersSchema,
  listReadersSchema,
  previewReadersSchema,
  sendNextSchema,
  type AddReadersInput,
  type ListReadersQuery,
  type PreviewReadersInput,
  type SendNextInput,
} from './automation-readers.schemas.js';
import { AutomationReadersListService } from './automation-readers-list.service.js';
import { AutomationReadersService } from './automation-readers.service.js';
import { AutomationResultsService } from './automation-results.service.js';
import { testAutomationSchema, type TestAutomationInput } from './automation-tests.schemas.js';
import { AutomationTestsService } from './automation-tests.service.js';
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
    private readonly lifecycle: AutomationLifecycleService,
    private readonly readers: AutomationReadersService,
    private readonly results: AutomationResultsService,
    private readonly readersList: AutomationReadersListService,
    private readonly tests: AutomationTestsService,
  ) {}

  @Get()
  @RequirePermission('analytics.read')
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentMembership() m: Membership, @Query({ schema: listAutomationsSchema }) query: PageQuery) {
    return this.drafts.list(m.publicationId, query, m.userId);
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
    return this.drafts.get(m.publicationId, id, m.userId);
  }

  @Get(':automationId/results')
  @RequirePermission('analytics.read')
  @Header('Cache-Control', 'private, no-store')
  getResults(@CurrentMembership() m: Membership, @Param('automationId', { schema: uuidParam }) id: string) {
    return this.results.getResults(m.publicationId, id);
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

  @Post(':automationId/tests')
  @HttpCode(202)
  @LimitPerUser(5)
  startTest(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body({ schema: testAutomationSchema }) body: TestAutomationInput,
  ) {
    return this.tests.start(m, id, key, body);
  }

  @Get(':automationId/tests/:runId')
  @Header('Cache-Control', 'private, no-store')
  getTest(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Param('runId', { schema: uuidParam }) runId: string,
  ) {
    return this.tests.get(m, id, runId);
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

  @Post(':automationId/changes')
  @RequirePermission('publication.update')
  @HttpCode(200)
  publishChanges(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body({ schema: publishAutomationChangesSchema }) body: PublishAutomationChangesInput,
  ) {
    return this.activation.publishChanges(m, id, key, body);
  }

  @Post(':automationId/turn-off')
  @HttpCode(200)
  turnOff(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body({ schema: turnOffAutomationSchema }) body: TurnOffAutomationInput,
  ) {
    return this.lifecycle.turnOff(m, id, key, body);
  }

  @Post(':automationId/repair-form')
  @RequirePermission('publication.update')
  @HttpCode(200)
  repairForm(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body({ schema: repairFormSchema }) body: RepairFormInput,
  ) {
    return this.activation.repairForm(m, id, key, body);
  }

  @Delete(':automationId')
  remove(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
  ) {
    return this.lifecycle.remove(m, id, key, ifMatch);
  }

  @Post(':automationId/undo')
  @HttpCode(200)
  undo(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body({ schema: undoAutomationSchema }) body: UndoAutomationInput,
  ) {
    return this.lifecycle.undo(m, id, key, body);
  }

  @Get(':automationId/readers')
  @RequirePermission('subscribers.manage')
  @Header('Cache-Control', 'private, no-store')
  listReaders(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Query({ schema: listReadersSchema }) query: ListReadersQuery,
  ) {
    return this.readersList.list(m, id, query);
  }

  @Post(':automationId/readers/preview')
  @RequirePermission('subscribers.manage')
  @HttpCode(200)
  previewReaders(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Body({ schema: previewReadersSchema }) body: PreviewReadersInput,
  ) {
    return this.readers.preview(m, id, body);
  }

  @Post(':automationId/readers')
  @RequirePermission('subscribers.manage')
  @HttpCode(202)
  addReaders(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body({ schema: addReadersSchema }) body: AddReadersInput,
  ) {
    return this.readers.add(m, id, key, body);
  }

  @Post(':automationId/readers/:enrollmentId/send-next')
  @RequirePermission('subscribers.manage')
  @HttpCode(200)
  sendNext(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Param('enrollmentId', { schema: uuidParam }) enrollmentId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body({ schema: sendNextSchema }) body: SendNextInput,
  ) {
    return this.readers.sendNext(m, id, enrollmentId, key, body);
  }

  @Delete(':automationId/readers/:enrollmentId')
  @RequirePermission('subscribers.manage')
  takeOut(
    @CurrentMembership() m: Membership,
    @Param('automationId', { schema: uuidParam }) id: string,
    @Param('enrollmentId', { schema: uuidParam }) enrollmentId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
  ) {
    return this.readers.takeOut(m, id, enrollmentId, key, ifMatch);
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
