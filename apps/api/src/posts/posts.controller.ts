import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseFilters,
} from '@nestjs/common';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { MissingTableFilter } from '../prisma/missing-table.js';
import { uuidParam } from '../members/members.schemas.js';
import {
  createPostSchema,
  listPostsQuerySchema,
  publishPostSchema,
  sendPostSchema,
  updatePostSchema,
  type CreatePostInput,
  type ListPostsQuery,
  type PublishPostInput,
  type SendPostInput,
  type UpdatePostInput,
} from './posts.schemas.js';
import { PostsService } from './posts.service.js';

/**
 * Everyone on the team writes and previews posts. Members and above also publish
 * them; what contributors may change or delete is in post-rules.ts.
 */
@Controller('publications/:publicationId/posts')
export class PostsController {
  constructor(private readonly posts: PostsService) {}

  @Get()
  list(
    @CurrentMembership() m: Membership,
    @Query({ schema: listPostsQuerySchema }) query: ListPostsQuery,
  ) {
    return this.posts.list(m, query);
  }

  @Post()
  @RequirePermission('posts.edit')
  create(
    @CurrentMembership() m: Membership,
    @Body({ schema: createPostSchema }) body: CreatePostInput,
  ) {
    return this.posts.create(m, body);
  }

  @Get(':postId')
  get(
    @CurrentMembership() m: Membership,
    @Param('postId', { schema: uuidParam }) postId: string,
  ) {
    return this.posts.get(m, postId);
  }

  @Patch(':postId')
  @RequirePermission('posts.edit')
  update(
    @CurrentMembership() m: Membership,
    @Param('postId', { schema: uuidParam }) postId: string,
    @Body({ schema: updatePostSchema }) body: UpdatePostInput,
  ) {
    return this.posts.update(m, postId, body);
  }

  @Post(':postId/publish')
  @RequirePermission('posts.publish')
  @HttpCode(200)
  publish(
    @CurrentMembership() m: Membership,
    @Param('postId', { schema: uuidParam }) postId: string,
    @Body({ schema: publishPostSchema }) body: PublishPostInput,
  ) {
    return this.posts.publish(m, postId, body);
  }

  /** Emails the post, now or at a chosen time, and publishes it when the email goes out. */
  @Post(':postId/send')
  @RequirePermission('posts.publish')
  @UseFilters(MissingTableFilter)
  @HttpCode(200)
  send(
    @CurrentMembership() m: Membership,
    @Param('postId', { schema: uuidParam }) postId: string,
    @Body({ schema: sendPostSchema }) body: SendPostInput,
  ) {
    return this.posts.send(m, postId, body);
  }

  @Post(':postId/unpublish')
  @RequirePermission('posts.publish')
  @HttpCode(200)
  unpublish(
    @CurrentMembership() m: Membership,
    @Param('postId', { schema: uuidParam }) postId: string,
  ) {
    return this.posts.unpublish(m, postId);
  }

  @Post(':postId/request-review')
  @RequirePermission('posts.edit')
  @HttpCode(200)
  requestReview(
    @CurrentMembership() m: Membership,
    @Param('postId', { schema: uuidParam }) postId: string,
  ) {
    return this.posts.requestReview(m, postId);
  }

  @Delete(':postId')
  @RequirePermission('posts.edit')
  @HttpCode(204)
  async remove(
    @CurrentMembership() m: Membership,
    @Param('postId', { schema: uuidParam }) postId: string,
  ) {
    await this.posts.remove(m, postId);
  }
}
