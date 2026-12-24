import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { Public } from '../auth/auth.decorators.js';
import { uuidParam } from '../members/members.schemas.js';
import { MissingTableFilter } from '../prisma/missing-table.js';
import {
  addReceiverSchema,
  receiverLinkSchema,
  updateReceiversSchema,
} from './forms.schemas.js';
import { FormReceiversService } from './form-receivers.service.js';

/** Who is emailed about new form answers. */
@Controller('publications/:publicationId/form-receivers')
@UseFilters(MissingTableFilter)
export class FormReceiversController {
  constructor(private readonly receivers: FormReceiversService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('forms.read')
  list(@CurrentMembership() m: Membership) {
    return this.receivers.list(m.publicationId);
  }

  /** The switch for all of these emails. */
  @Patch()
  @RequirePermission('forms.manage')
  update(
    @CurrentMembership() m: Membership,
    @Body({ schema: updateReceiversSchema }) body: { enabled: boolean },
  ) {
    return this.receivers.setEnabled(m.publicationId, body.enabled);
  }

  @Post()
  @RequirePermission('forms.manage')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  add(
    @CurrentMembership() m: Membership,
    @Body({ schema: addReceiverSchema }) body: { email: string },
  ) {
    return this.receivers.add(m.publicationId, body.email);
  }

  @Post(':receiverId/confirmation')
  @HttpCode(200)
  @RequirePermission('forms.manage')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  resend(
    @CurrentMembership() m: Membership,
    @Param('receiverId', { schema: uuidParam }) receiverId: string,
  ) {
    return this.receivers.resend(m.publicationId, receiverId);
  }

  @Delete(':receiverId')
  @RequirePermission('forms.manage')
  remove(
    @CurrentMembership() m: Membership,
    @Param('receiverId', { schema: uuidParam }) receiverId: string,
  ) {
    return this.receivers.remove(m.publicationId, receiverId);
  }
}

/** The buttons on the pages that emailed links open. No sign-in: the link is the proof. */
@Controller('public/form-receivers')
@Public()
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 30, ttl: 60_000 } })
@UseFilters(MissingTableFilter)
export class PublicFormReceiversController {
  constructor(private readonly receivers: FormReceiversService) {}

  @Post('confirm')
  @HttpCode(200)
  confirm(@Body({ schema: receiverLinkSchema }) body: { token: string }) {
    return this.receivers.confirm(body.token);
  }

  @Post('stop')
  @HttpCode(204)
  async stop(@Body({ schema: receiverLinkSchema }) body: { token: string }) {
    await this.receivers.stop(body.token);
  }
}
