import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NovelCacheService } from '../../common/cache/novel-cache.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateStoryMaterialDto } from './dto/create-story-material.dto';
import { ListStoryMaterialsQueryDto } from './dto/list-story-materials-query.dto';
import { UpdateStoryMaterialDto } from './dto/update-story-material.dto';

@Injectable()
export class StoryMaterialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cacheService: NovelCacheService,
  ) {}

  async create(projectId: string, dto: CreateStoryMaterialDto) {
    await this.assertProjectExists(projectId);
    const sourceNoteIds = this.normalizeStringArray(dto.sourceNoteIds, 'sourceNoteIds');
    await this.assertSourceNotesInProject(projectId, sourceNoteIds);

    const row = await this.prisma.storyMaterial.create({
      data: {
        projectId,
        materialType: this.requiredText(dto.materialType, 'materialType'),
        title: this.requiredText(dto.title, 'title'),
        platformTarget: dto.platformTarget,
        genreTags: this.normalizeStringArray(dto.genreTags, 'genreTags') as Prisma.InputJsonValue,
        summary: this.requiredText(dto.summary, 'summary'),
        structure: this.normalizeRequiredJsonObject(dto.structure, 'structure') as Prisma.InputJsonValue,
        fitCriteria: this.normalizeJsonObject(dto.fitCriteria, 'fitCriteria') as Prisma.InputJsonValue,
        risks: this.normalizeJsonArray(dto.risks, 'risks') as Prisma.InputJsonValue,
        sourceNoteIds: sourceNoteIds as Prisma.InputJsonValue,
        sourceTrace: this.normalizeSourceTrace(dto.sourceTrace, sourceNoteIds) as Prisma.InputJsonValue,
        status: dto.status ?? 'active',
      },
    });
    await this.invalidateProjectCaches(projectId);
    return row;
  }

  async list(projectId: string, query: ListStoryMaterialsQueryDto = {}) {
    await this.assertProjectExists(projectId);
    const rows = await this.prisma.storyMaterial.findMany({
      where: this.buildWhere(projectId, query),
      orderBy: [{ materialType: 'asc' }, { updatedAt: 'desc' }],
    });
    return this.filterByGenreTag(rows, query.genreTag);
  }

  search(projectId: string, query: ListStoryMaterialsQueryDto = {}) {
    return this.list(projectId, query);
  }

  async get(projectId: string, materialId: string) {
    const row = await this.prisma.storyMaterial.findFirst({ where: { id: materialId, projectId } });
    if (!row) throw new NotFoundException(`StoryMaterial not found: ${materialId}`);
    return row;
  }

  async update(projectId: string, materialId: string, dto: UpdateStoryMaterialDto) {
    await this.get(projectId, materialId);
    const sourceNoteIds = dto.sourceNoteIds === undefined
      ? undefined
      : this.normalizeStringArray(dto.sourceNoteIds, 'sourceNoteIds');
    if (sourceNoteIds) {
      await this.assertSourceNotesInProject(projectId, sourceNoteIds);
    }

    const row = await this.prisma.storyMaterial.update({
      where: { id: materialId },
      data: {
        ...(dto.materialType !== undefined && { materialType: this.requiredText(dto.materialType, 'materialType') }),
        ...(dto.title !== undefined && { title: this.requiredText(dto.title, 'title') }),
        ...(dto.platformTarget !== undefined && { platformTarget: dto.platformTarget }),
        ...(dto.genreTags !== undefined && { genreTags: this.normalizeStringArray(dto.genreTags, 'genreTags') as Prisma.InputJsonValue }),
        ...(dto.summary !== undefined && { summary: this.requiredText(dto.summary, 'summary') }),
        ...(dto.structure !== undefined && { structure: this.normalizeRequiredJsonObject(dto.structure, 'structure') as Prisma.InputJsonValue }),
        ...(dto.fitCriteria !== undefined && { fitCriteria: this.normalizeJsonObject(dto.fitCriteria, 'fitCriteria') as Prisma.InputJsonValue }),
        ...(dto.risks !== undefined && { risks: this.normalizeJsonArray(dto.risks, 'risks') as Prisma.InputJsonValue }),
        ...(sourceNoteIds !== undefined && { sourceNoteIds: sourceNoteIds as Prisma.InputJsonValue }),
        ...(dto.sourceTrace !== undefined && { sourceTrace: this.normalizeSourceTrace(dto.sourceTrace, sourceNoteIds ?? []) as Prisma.InputJsonValue }),
        ...(dto.status !== undefined && { status: dto.status }),
      },
    });
    await this.invalidateProjectCaches(projectId);
    return row;
  }

  async archive(projectId: string, materialId: string) {
    await this.get(projectId, materialId);
    const row = await this.prisma.storyMaterial.update({ where: { id: materialId }, data: { status: 'archived' } });
    await this.invalidateProjectCaches(projectId);
    return { archived: true, id: row.id, status: row.status };
  }

  private buildWhere(projectId: string, query: ListStoryMaterialsQueryDto): Prisma.StoryMaterialWhereInput {
    return {
      projectId,
      ...(query.materialType ? { materialType: query.materialType } : {}),
      ...(query.platformTarget ? { platformTarget: query.platformTarget } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: 'insensitive' } },
              { summary: { contains: query.q, mode: 'insensitive' } },
              { materialType: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  private async assertProjectExists(projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!project) throw new NotFoundException(`Project not found: ${projectId}`);
  }

  private async assertSourceNotesInProject(projectId: string, sourceNoteIds: string[]) {
    if (!sourceNoteIds.length) return;
    const rows = await this.prisma.deconstructionNote.findMany({
      where: { projectId, id: { in: sourceNoteIds } },
      select: { id: true },
    });
    const found = new Set(rows.map((row) => row.id));
    const missing = sourceNoteIds.filter((id) => !found.has(id));
    if (missing.length) {
      throw new BadRequestException(`sourceNoteIds are not available in project: ${missing.join(', ')}`);
    }
  }

  private normalizeStringArray(value: unknown, field: string): string[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
      throw new BadRequestException(`${field} must be an array of strings.`);
    }
    return [...new Set(value.map((item) => item.trim()).filter(Boolean))];
  }

  private normalizeJsonObject(value: unknown, field: string): Record<string, unknown> {
    if (value === undefined || value === null) return {};
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException(`${field} must be a JSON object.`);
    }
    return value as Record<string, unknown>;
  }

  private normalizeRequiredJsonObject(value: unknown, field: string): Record<string, unknown> {
    const object = this.normalizeJsonObject(value, field);
    if (Object.keys(object).length === 0) {
      throw new BadRequestException(`${field} must be a non-empty JSON object.`);
    }
    return object;
  }

  private normalizeJsonArray(value: unknown, field: string): unknown[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) {
      throw new BadRequestException(`${field} must be a JSON array.`);
    }
    return value;
  }

  private normalizeSourceTrace(value: unknown, sourceNoteIds: string[]): Record<string, unknown> {
    const trace = this.normalizeJsonObject(value, 'sourceTrace');
    return Object.keys(trace).length > 0
      ? trace
      : sourceNoteIds.length > 0
        ? { sourceType: 'deconstruction_note', sourceNoteIds, capturedBy: 'resource_api' }
        : { sourceType: 'manual_story_material', capturedBy: 'resource_api' };
  }

  private requiredText(value: unknown, field: string): string {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text) throw new BadRequestException(`${field} is required.`);
    return text;
  }

  private filterByGenreTag<T extends { genreTags: unknown }>(rows: T[], genreTag?: string): T[] {
    if (!genreTag) return rows;
    const normalized = genreTag.trim().toLowerCase();
    return rows.filter((row) =>
      Array.isArray(row.genreTags) && row.genreTags.some((tag) => typeof tag === 'string' && tag.trim().toLowerCase() === normalized),
    );
  }

  private async invalidateProjectCaches(projectId: string) {
    await Promise.all([
      this.cacheService.deleteProjectRecallResults(projectId),
      this.cacheService.deleteProjectSnapshot(projectId),
    ]);
  }
}
