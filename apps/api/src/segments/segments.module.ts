import { Module } from '@nestjs/common';
import { SegmentsController } from './segments.controller.js';
import { SegmentsService } from './segments.service.js';
import { SegmentMembershipService } from './segment-membership.service.js';
import { SegmentRefreshService } from './segment-refresh.service.js';
import { SegmentRulesService } from './segment-rules.service.js';

@Module({
  controllers: [SegmentsController],
  providers: [
    SegmentsService,
    SegmentRulesService,
    SegmentMembershipService,
    SegmentRefreshService,
  ],
  exports: [SegmentMembershipService],
})
export class SegmentsModule {}
