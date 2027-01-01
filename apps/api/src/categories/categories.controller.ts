import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { uuidParam } from '../members/members.schemas.js';
import {
  createCategorySchema,
  updateCategorySchema,
  type CreateCategoryInput,
  type UpdateCategoryInput,
} from './categories.schemas.js';
import { CategoriesService } from './categories.service.js';

@Controller('publications/:publicationId/categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @RequirePermission('publication.read')
  list(@CurrentMembership() m: Membership) {
    return this.categories.list(m.publicationId);
  }

  @Post()
  @RequirePermission('categories.manage')
  create(
    @CurrentMembership() m: Membership,
    @Body({ schema: createCategorySchema }) body: CreateCategoryInput,
  ) {
    return this.categories.create(m.publicationId, body);
  }

  @Patch(':categoryId')
  @RequirePermission('categories.manage')
  update(
    @CurrentMembership() m: Membership,
    @Param('categoryId', { schema: uuidParam }) id: string,
    @Body({ schema: updateCategorySchema }) body: UpdateCategoryInput,
  ) {
    return this.categories.update(m.publicationId, id, body);
  }

  @Delete(':categoryId')
  @RequirePermission('categories.manage')
  @HttpCode(204)
  async remove(
    @CurrentMembership() m: Membership,
    @Param('categoryId', { schema: uuidParam }) id: string,
  ) {
    await this.categories.remove(m.publicationId, id);
  }
}
