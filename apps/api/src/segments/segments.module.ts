import { Module } from '@nestjs/common';
import { SegmentsController } from './segments.controller.js';
import { SegmentsService } from './segments.service.js';
import { SegmentRulesService } from './segment-rules.service.js';

@Module({
  controllers: [SegmentsController],
  providers: [SegmentsService, SegmentRulesService],
})
export class SegmentsModule {}
