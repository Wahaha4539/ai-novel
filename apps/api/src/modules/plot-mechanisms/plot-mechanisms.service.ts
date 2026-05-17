import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NovelCacheService } from '../../common/cache/novel-cache.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ImportPlotMechanismSeedsDto } from './dto/import-plot-mechanism-seeds.dto';
import { PLOT_MECHANISM_PATTERN_TYPES, PLOT_MECHANISM_PATTERN_TYPE_SET } from './plot-mechanism.constants';
import { normalizePlotMechanismSeed, parsePlotMechanismSeedMarkdown } from './plot-mechanism-seed-parser';

const DEFAULT_PLOT_MECHANISM_LIMIT = 12;
const DEFAULT_PLOT_MECHANISM_SUMMARY_LIMIT_PER_CATEGORY = 50;
const MAX_PLOT_MECHANISM_SUMMARY_LIMIT_PER_CATEGORY = 50;
const MAX_PLOT_MECHANISM_SUMMARY_TOTAL = 150;

export interface SelectPlotMechanismCandidatesInput {
  projectId: string;
  requestedCategories?: unknown;
  limit?: unknown;
}

export interface ListPlotMechanismSummariesInput {
  projectId: string;
  requestedCategories?: unknown;
  limitPerCategory?: unknown;
  maxTotal?: unknown;
}

export interface GetPlotMechanismCandidatesByIdsInput {
  projectId: string;
  ids?: unknown;
  limit?: unknown;
}

export interface PlotMechanismSummary {
  id: string;
  patternType: string;
  name: string;
  applicableScenes: string[];
  overview: {
    premise?: string;
    mechanism?: string;
    trigger?: string;
    turn?: string;
    payoff?: string;
  };
  fitHints: {
    bestPosition: string[];
    intensity?: number;
    targetMood: string[];
    avoid: string[];
  };
  sourceTrace: {
    sourceType: 'chapter_pattern';
    sourceId: string;
    projectId: string;
  };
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

  async listActiveSummaries(input: ListPlotMechanismSummariesInput) {
    const projectId = this.requiredProjectId(input.projectId);
    await this.assertProjectExists(projectId);

    const patternTypes = this.normalizeRequestedCategories(input.requestedCategories);
    const limitPerCategory = this.normalizeSummaryLimit(input.limitPerCategory);
    const maxTotal = this.normalizeSummaryTotal(input.maxTotal);
    const where: Prisma.ChapterPatternWhereInput = {
      projectId,
      status: 'active',
      patternType: { in: patternTypes },
    };

    const [totalActive, groupedRows] = await Promise.all([
      this.prisma.chapterPattern.count({ where }),
      Promise.all(patternTypes.map((patternType) =>
        this.prisma.chapterPattern.findMany({
          where: { projectId, status: 'active', patternType },
          orderBy: [{ updatedAt: 'desc' }],
          take: limitPerCategory,
        }),
      )),
    ]);

    const rows = groupedRows.flat().slice(0, maxTotal);
    const summaries = rows
      .map((row) => this.normalizeSummary(row, projectId))
      .filter((row): row is NonNullable<ReturnType<PlotMechanismsService['normalizeSummary']>> => Boolean(row));

    return {
      summaries,
      diagnostics: {
        totalActive,
        returned: summaries.length,
        capped: totalActive > rows.length,
        limitPerCategory,
        maxTotal,
      },
    };
  }

  async getActiveCandidatesByIds(input: GetPlotMechanismCandidatesByIdsInput) {
    const projectId = this.requiredProjectId(input.projectId);
    await this.assertProjectExists(projectId);

    const ids = this.normalizeRequestedIds(input.ids);
    if (!ids.length) {
      return {
        candidates: [],
        diagnostics: { requested: 0, returned: 0 },
      };
    }

    const limit = this.normalizeLimit(input.limit);
    if (ids.length > limit) {
      throw new BadRequestException(`ids cannot contain more than ${limit} plot mechanisms.`);
    }

    const rows = await this.prisma.chapterPattern.findMany({
      where: {
        projectId,
        status: 'active',
        id: { in: ids },
      },
    });
    const candidatesById = new Map<string, PlotMechanismCandidate>();
    for (const row of rows) {
      const candidate = this.normalizeCandidate(row, projectId);
      if (candidate) candidatesById.set(candidate.id, candidate);
    }

    const missing = ids.filter((id) => !candidatesById.has(id));
    if (missing.length) {
      throw new BadRequestException(`Requested plot mechanism ids are not active in this project or failed structure validation: ${missing.join(', ')}`);
    }

    const candidates = ids.map((id) => candidatesById.get(id)).filter((item): item is PlotMechanismCandidate => Boolean(item));
    return {
      candidates,
      diagnostics: {
        requested: ids.length,
        returned: candidates.length,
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

  private normalizeSummary(row: Record<string, unknown>, projectId: string) {
    const candidate = this.normalizeCandidate(row, projectId);
    if (!candidate) return undefined;
    return {
      id: candidate.id,
      patternType: candidate.patternType,
      name: candidate.name,
      applicableScenes: candidate.applicableScenes.slice(0, 8),
      overview: {
        ...this.optionalTextField(candidate.structure, 'premise'),
        ...this.optionalTextField(candidate.structure, 'mechanism'),
        ...this.optionalTextField(candidate.structure, 'trigger'),
        ...this.optionalTextField(candidate.structure, 'turn'),
        ...this.optionalTextField(candidate.structure, 'payoff'),
      },
      fitHints: {
        bestPosition: this.stringArray(candidate.pacingAdvice.bestPosition) ?? [],
        intensity: this.optionalNumber(candidate.pacingAdvice.intensity),
        targetMood: this.stringArray(candidate.emotionalAdvice.targetMood) ?? [],
        avoid: [
          ...(this.stringArray(candidate.conflictAdvice.avoid) ?? []),
          ...(this.stringArray(candidate.emotionalAdvice.tonalRisk) ?? []),
        ].slice(0, 6),
      },
      sourceTrace: candidate.sourceTrace,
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

  private normalizeSummaryLimit(value: unknown): number {
    if (value === undefined || value === null || value === '') return DEFAULT_PLOT_MECHANISM_SUMMARY_LIMIT_PER_CATEGORY;
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new BadRequestException('limitPerCategory must be a positive integer.');
    }
    return Math.min(parsed, MAX_PLOT_MECHANISM_SUMMARY_LIMIT_PER_CATEGORY);
  }

  private normalizeSummaryTotal(value: unknown): number {
    if (value === undefined || value === null || value === '') return MAX_PLOT_MECHANISM_SUMMARY_TOTAL;
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new BadRequestException('maxTotal must be a positive integer.');
    }
    return Math.min(parsed, MAX_PLOT_MECHANISM_SUMMARY_TOTAL);
  }

  private normalizeRequestedIds(value: unknown): string[] {
    if (!Array.isArray(value)) {
      throw new BadRequestException('ids must be an array of plot mechanism ids.');
    }
    const ids = value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
    if (ids.length !== value.length) {
      throw new BadRequestException('ids must contain only non-empty strings.');
    }
    return [...new Set(ids)];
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

  private optionalTextField(record: Record<string, unknown>, key: string): Record<string, string> {
    const value = record[key];
    const text = typeof value === 'string' ? value.trim() : '';
    return text ? { [key]: text.slice(0, 240) } : {};
  }

  private optionalNumber(value: unknown): number | undefined {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : undefined;
  }

  private async assertProjectExists(projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!project) {
      throw new NotFoundException(`Project not found: ${projectId}`);
    }
  }
}
