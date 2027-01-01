import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import type { AuthorStatus } from '../generated/prisma/client.js';
import { uuidParam } from '../members/members.schemas.js';
import {
  createAuthorSchema,
  listAuthorsQuerySchema,
  updateAuthorSchema,
  type CreateAuthorInput,
  type UpdateAuthorInput,
} from './authors.schemas.js';
import { AuthorsService } from './authors.service.js';

@Controller('publications/:publicationId/authors')
export class AuthorsController {
  constructor(private readonly authors: AuthorsService) {}

  @Get()
  @RequirePermission('publication.read')
  list(
    @CurrentMembership() m: Membership,
    @Query({ schema: listAuthorsQuerySchema }) q: { status?: AuthorStatus },
  ) {
    return this.authors.list(m, q.status);
  }

  @Post()
  @RequirePermission('authors.guests')
  create(
    @CurrentMembership() m: Membership,
    @Body({ schema: createAuthorSchema }) body: CreateAuthorInput,
  ) {
    return this.authors.create(m, body);
  }

  /** Contributors edit guests and their own profile (checked in the service). */
  @Patch(':authorId')
  @RequirePermission('authors.guests')
  update(
    @CurrentMembership() m: Membership,
    @Param('authorId', { schema: uuidParam }) authorId: string,
    @Body({ schema: updateAuthorSchema }) body: UpdateAuthorInput,
  ) {
    return this.authors.update(m, authorId, body);
  }
}
