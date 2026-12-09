import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module.js';
import { PostsController } from './posts.controller.js';
import { PostsService } from './posts.service.js';

@Module({
  imports: [AssetsModule],
  controllers: [PostsController],
  providers: [PostsService],
})
export class PostsModule {}
