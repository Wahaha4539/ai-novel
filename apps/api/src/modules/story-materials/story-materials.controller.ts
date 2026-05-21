import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CreateStoryMaterialDto } from './dto/create-story-material.dto';
import { ListStoryMaterialsQueryDto } from './dto/list-story-materials-query.dto';
import { UpdateStoryMaterialDto } from './dto/update-story-material.dto';
import { StoryMaterialsService } from './story-materials.service';

@Controller()
export class StoryMaterialsController {
  constructor(private readonly storyMaterialsService: StoryMaterialsService) {}

  @Post('projects/:projectId/story-materials')
  create(@Param('projectId') projectId: string, @Body() dto: CreateStoryMaterialDto) {
    return this.storyMaterialsService.create(projectId, dto);
  }

  @Get('projects/:projectId/story-materials')
  list(@Param('projectId') projectId: string, @Query() query: ListStoryMaterialsQueryDto) {
    return this.storyMaterialsService.list(projectId, query);
  }

  @Get('projects/:projectId/story-materials/search')
  search(@Param('projectId') projectId: string, @Query() query: ListStoryMaterialsQueryDto) {
    return this.storyMaterialsService.search(projectId, query);
  }

  @Get('projects/:projectId/story-materials/:materialId')
  get(@Param('projectId') projectId: string, @Param('materialId') materialId: string) {
    return this.storyMaterialsService.get(projectId, materialId);
  }

  @Patch('projects/:projectId/story-materials/:materialId')
  update(
    @Param('projectId') projectId: string,
    @Param('materialId') materialId: string,
    @Body() dto: UpdateStoryMaterialDto,
  ) {
    return this.storyMaterialsService.update(projectId, materialId, dto);
  }

  @Delete('projects/:projectId/story-materials/:materialId')
  archive(@Param('projectId') projectId: string, @Param('materialId') materialId: string) {
    return this.storyMaterialsService.archive(projectId, materialId);
  }
}
