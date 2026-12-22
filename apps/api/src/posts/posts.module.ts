import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module.js';
import { EmailModule } from '../email/email.module.js';
import { PostsController } from './posts.controller.js';
import { PostsService } from './posts.service.js';

@Module({
  imports: [AssetsModule, EmailModule],
  controllers: [PostsController],
  providers: [PostsService],
})
export class PostsModule {}
