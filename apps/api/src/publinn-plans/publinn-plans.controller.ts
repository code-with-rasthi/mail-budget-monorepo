import { Controller, Get, Header } from '@nestjs/common';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { PublinnPlansService } from './publinn-plans.service.js';

/** The Publinn plan of the publication's owner, and what it means here. */
@Controller('publications/:publicationId/publinn-plan')
export class PublinnPlansController {
  constructor(private readonly plans: PublinnPlansService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('publinnPlan.read')
  view(@CurrentMembership() m: Membership) {
    return this.plans.view(m);
  }
}
