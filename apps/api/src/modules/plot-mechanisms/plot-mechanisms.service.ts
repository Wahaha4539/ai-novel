import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NovelCacheService } from '../../common/cache/novel-cache.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ImportPlotMechanismSeedsDto } from './dto/import-plot-mechanism-seeds.dto';
import { PLOT_MECHANISM_PATTERN_TYPES, PLOT_MECHANISM_PATTERN_TYPE_SET } from './plot-mechanism.constants';
import { normalizePlotMechanismSeed, parsePlotMechanismSeedMarkdown } from './plot-mechanism-seed-parser';

const DEFAULT_PLOT_MECHANISM_LIMIT = 12;

export interface SelectPlotMechanismCandidatesInput {
  projectId: string;
  requestedCategories?: unknown;
  limit?: unknown;
}

export interface PlotMechanismCandidate {
  id: string;
  patternType: string;
  name: string;
  applicableScenes: string[];
  structure: Record<string, unknown>;
  pacingAdvice: Record<string, unknown>;
  emotionalAdvice: Record<string, unknown>;
  conflictAdvice: Record<string, unknown>;
  sourceTrace: {
    sourceType: 'chapter_pattern';
    sourceId: string;
    projectId: string;
  };
}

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

  async selectCandidates(input: SelectPlotMechanismCandidatesInput) {
    const projectId = this.requiredProjectId(input.projectId);
    await this.assertProjectExists(projectId);

    const limit = this.normalizeLimit(input.limit);
    const patternTypes = this.normalizeRequestedCategories(input.requestedCategories);
    const where: Prisma.ChapterPatternWhereInput = {
      projectId,
      status: 'active',
      patternType: { in: patternTypes },
    };

    const [totalActive, rows] = await Promise.all([
      this.prisma.chapterPattern.count({ where }),
      this.prisma.chapterPattern.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }],
        take: limit,
      }),
    ]);

    const candidates = rows
      .map((row) => this.normalizeCandidate(row, projectId))
      .filter((row): row is NonNullable<ReturnType<PlotMechanismsService['normalizeCandidate']>> => Boolean(row));

    return {
      candidates,
      diagnostics: {
        totalActive,
        returned: candidates.length,
        capped: totalActive > limit,
      },
    };
  }

  private resolveImportSeeds(dto: ImportPlotMechanismSeedsDto): unknown[] {
    const seeds = Array.isArray(dto.seeds) ? dto.seeds : [];
    const markdownSeeds = typeof dto.markdown === 'string' && dto.markdown.trim()
      ? parsePlotMechanismSeedMarkdown(dto.markdown)
      : [];
    return [...seeds, ...markdownSeeds];
  }

  private normalizeCandidate(row: Record<string, unknown>, projectId: string) {
    if (!PLOT_MECHANISM_PATTERN_TYPE_SET.has(String(row.patternType))) return undefined;
    const applicableScenes = this.stringArray(row.applicableScenes);
    const structure = this.jsonObject(row.structure);
    const pacingAdvice = this.jsonObject(row.pacingAdvice);
    const emotionalAdvice = this.jsonObject(row.emotionalAdvice);
    const conflictAdvice = this.jsonObject(row.conflictAdvice);
    if (!applicableScenes || !structure || !pacingAdvice || !emotionalAdvice || !conflictAdvice) return undefined;

    const id = typeof row.id === 'string' ? row.id : '';
    const patternType = typeof row.patternType === 'string' ? row.patternType : '';
    const name = typeof row.name === 'string' ? row.name : '';
    if (!id || !patternType || !name) return undefined;

    return {
      id,
      patternType,
      name,
      applicableScenes,
      structure,
      pacingAdvice,
      emotionalAdvice,
      conflictAdvice,
      sourceTrace: {
        sourceType: 'chapter_pattern' as const,
        sourceId: id,
        projectId,
      },
    };
  }

  private normalizeRequestedCategories(value: unknown): string[] {
    if (value === undefined || value === null || value === '') return [...PLOT_MECHANISM_PATTERN_TYPES];
    const raw = Array.isArray(value) ? value : String(value).split(',');
    const requested = raw.map((item) => String(item).trim()).filter(Boolean);
    if (!requested.length) return [...PLOT_MECHANISM_PATTERN_TYPES];
    const invalid = requested.filter((item) => !PLOT_MECHANISM_PATTERN_TYPE_SET.has(item));
    if (invalid.length) {
      throw new BadRequestException(`requestedCategories contains unsupported plot mechanism patternType: ${invalid.join(', ')}`);
    }
    return requested;
  }

  private normalizeLimit(value: unknown): number {
    if (value === undefined || value === null || value === '') return DEFAULT_PLOT_MECHANISM_LIMIT;
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new BadRequestException('limit must be a positive integer.');
    }
    return Math.min(parsed, DEFAULT_PLOT_MECHANISM_LIMIT);
  }

  private requiredProjectId(projectId: unknown): string {
    if (typeof projectId !== 'string' || !projectId.trim()) {
      throw new BadRequestException('projectId is required.');
    }
    return projectId.trim();
  }

  private stringArray(value: unknown): string[] | undefined {
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) return undefined;
    return value.map((item) => item.trim()).filter(Boolean);
  }

  private jsonObject(value: unknown): Record<string, unknown> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    return value as Record<string, unknown>;
  }

  private async assertProjectExists(projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!project) {
      throw new NotFoundException(`Project not found: ${projectId}`);
    }
  }
}
