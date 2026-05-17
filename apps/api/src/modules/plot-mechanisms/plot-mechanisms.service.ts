import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NovelCacheService } from '../../common/cache/novel-cache.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ImportPlotMechanismSeedsDto } from './dto/import-plot-mechanism-seeds.dto';
import { normalizePlotMechanismSeed, parsePlotMechanismSeedMarkdown } from './plot-mechanism-seed-parser';

@Injectable()
export class PlotMechanismsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cacheService: NovelCacheService,
  ) {}

  async importSeeds(projectId: string, dto: ImportPlotMechanismSeedsDto) {
    await this.assertProjectExists(projectId);

    const rawSeeds = this.resolveImportSeeds(dto);
    if (!rawSeeds.length) {
      throw new BadRequestException('No plot mechanism seeds were provided.');
    }

    const rows = rawSeeds.map((seed, index) => {
      const normalized = normalizePlotMechanismSeed(seed, index);
      return {
        projectId,
        patternType: normalized.patternType,
        name: normalized.name,
        applicableScenes: normalized.applicableScenes as Prisma.InputJsonValue,
        structure: normalized.structure as Prisma.InputJsonValue,
        pacingAdvice: normalized.pacingAdvice as Prisma.InputJsonValue,
        emotionalAdvice: normalized.emotionalAdvice as Prisma.InputJsonValue,
        conflictAdvice: normalized.conflictAdvice as Prisma.InputJsonValue,
        status: 'draft',
        metadata: normalized.metadata as Prisma.InputJsonValue,
      };
    });

    const created = [];
    for (const data of rows) {
      created.push(await this.prisma.chapterPattern.create({ data }));
    }

    await this.cacheService.deleteProjectRecallResults(projectId);
    return {
      importedCount: created.length,
      status: 'draft',
      patterns: created,
    };
  }

  private resolveImportSeeds(dto: ImportPlotMechanismSeedsDto): unknown[] {
    const seeds = Array.isArray(dto.seeds) ? dto.seeds : [];
    const markdownSeeds = typeof dto.markdown === 'string' && dto.markdown.trim()
      ? parsePlotMechanismSeedMarkdown(dto.markdown)
      : [];
    return [...seeds, ...markdownSeeds];
  }

  private async assertProjectExists(projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!project) {
      throw new NotFoundException(`Project not found: ${projectId}`);
    }
  }
}
