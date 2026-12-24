// One-time rollout step, see docs/segment-membership.md:
//   node dist/initialize-static-segments.js            lists the segments
//   node dist/initialize-static-segments.js --apply    initializes them
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { validateEnv } from './config/env.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { PrismaService } from './prisma/prisma.service.js';
import { initializeStaticSegments } from './segments/initialize-static.js';
import { SegmentMembershipService } from './segments/segment-membership.service.js';
import { SegmentRulesService } from './segments/segment-rules.service.js';

// Not AppModule: that would also start the newsletter and refresh workers.
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    PrismaModule,
  ],
  providers: [SegmentMembershipService, SegmentRulesService],
})
class InitializeModule {}

const app = await NestFactory.createApplicationContext(InitializeModule, {
  logger: ['error', 'warn'],
});
try {
  const { found, failed } = await initializeStaticSegments(
    app.get(PrismaService),
    app.get(SegmentMembershipService),
    process.argv.includes('--apply'),
    (line) => console.log(line),
  );
  console.log(`${found} found, ${failed} failed`);
  if (failed) process.exitCode = 1;
} finally {
  await app.close();
}
