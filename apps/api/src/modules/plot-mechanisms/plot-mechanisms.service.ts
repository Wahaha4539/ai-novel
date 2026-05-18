import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PrismaService } from '../../prisma/prisma.service';
import { PLOT_MECHANISM_PATTERN_TYPES, PLOT_MECHANISM_PATTERN_TYPE_SET } from './plot-mechanism.constants';
import { normalizePlotMechanismSeed, parsePlotMechanismSeedMarkdown, type NormalizedPlotMechanismSeed } from './plot-mechanism-seed-parser';

const BUILT_IN_SEED_RELATIVE_PATH = path.join('docs', 'seed-data', 'plot-mechanism-library-seed.md');
const DEFAULT_PLOT_MECHANISM_LIMIT = 12;
const DEFAULT_PLOT_MECHANISM_SUMMARY_LIMIT_PER_CATEGORY = 50;
const MAX_PLOT_MECHANISM_SUMMARY_LIMIT_PER_CATEGORY = 50;
const MAX_PLOT_MECHANISM_SUMMARY_TOTAL = 500;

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

export interface PlotMechanismSourceTrace {
  sourceType: 'built_in_seed';
  sourceId: string;
  scope: 'global';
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
  sourceTrace: PlotMechanismSourceTrace;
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
  sourceTrace: PlotMechanismSourceTrace;
}

@Injectable()
export class PlotMechanismsService {
  private builtInCandidatesCache?: PlotMechanismCandidate[];

  constructor(private readonly prisma: PrismaService) {}

  async selectCandidates(input: SelectPlotMechanismCandidatesInput) {
    const projectId = this.requiredProjectId(input.projectId);
    await this.assertProjectExists(projectId);

    const limit = this.normalizeLimit(input.limit);
    const patternTypes = this.normalizeRequestedCategories(input.requestedCategories);
    const matching = this.loadBuiltInCandidates().filter((candidate) => patternTypes.includes(candidate.patternType));
    const candidates = matching.slice(0, limit);

    return {
      candidates,
      diagnostics: {
        totalActive: matching.length,
        totalAvailable: matching.length,
        returned: candidates.length,
        capped: matching.length > candidates.length,
        scope: 'global' as const,
      },
    };
  }

  async listActiveSummaries(input: ListPlotMechanismSummariesInput) {
    const projectId = this.requiredProjectId(input.projectId);
    await this.assertProjectExists(projectId);

    const patternTypes = this.normalizeRequestedCategories(input.requestedCategories);
    const limitPerCategory = this.normalizeSummaryLimit(input.limitPerCategory);
    const maxTotal = this.normalizeSummaryTotal(input.maxTotal);
    const candidates = this.loadBuiltInCandidates();
    const matching = candidates.filter((candidate) => patternTypes.includes(candidate.patternType));
    const perCategory = patternTypes.flatMap((patternType) =>
      candidates
        .filter((candidate) => candidate.patternType === patternType)
        .slice(0, limitPerCategory),
    );
    const summaries = perCategory.slice(0, maxTotal).map((candidate) => this.normalizeSummary(candidate));

    return {
      summaries,
      diagnostics: {
        totalActive: matching.length,
        totalAvailable: matching.length,
        returned: summaries.length,
        capped: matching.length > summaries.length,
        limitPerCategory,
        maxTotal,
        scope: 'global' as const,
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
        diagnostics: { requested: 0, returned: 0, scope: 'global' as const },
      };
    }

    const limit = this.normalizeLimit(input.limit);
    if (ids.length > limit) {
      throw new BadRequestException(`ids cannot contain more than ${limit} plot mechanisms.`);
    }

    const candidatesById = new Map(this.loadBuiltInCandidates().map((candidate) => [candidate.id, candidate]));
    const missing = ids.filter((id) => !candidatesById.has(id));
    if (missing.length) {
      throw new BadRequestException(`Requested plot mechanism ids are not available in the built-in global library: ${missing.join(', ')}`);
    }

    const candidates = ids.map((id) => candidatesById.get(id)).filter((item): item is PlotMechanismCandidate => Boolean(item));
    return {
      candidates,
      diagnostics: {
        requested: ids.length,
        returned: candidates.length,
        scope: 'global' as const,
      },
    };
  }

  private loadBuiltInCandidates(): PlotMechanismCandidate[] {
    if (this.builtInCandidatesCache) return this.builtInCandidatesCache;

    const seedPath = this.resolveBuiltInSeedPath();
    const markdown = readFileSync(seedPath, 'utf8');
    const seeds = parsePlotMechanismSeedMarkdown(markdown);
    if (!seeds.length) {
      throw new Error(`Built-in plot mechanism seed file contains no parseable rows: ${seedPath}`);
    }

    const candidates = seeds.map((seed, index) => this.normalizeBuiltInCandidate(normalizePlotMechanismSeed(seed, index), index));
    const duplicateIds = candidates
      .map((candidate) => candidate.id)
      .filter((id, index, ids) => ids.indexOf(id) !== index);
    if (duplicateIds.length) {
      throw new Error(`Built-in plot mechanism seed file contains duplicate ids: ${[...new Set(duplicateIds)].join(', ')}`);
    }

    this.builtInCandidatesCache = candidates;
    return candidates;
  }

  private normalizeBuiltInCandidate(seed: NormalizedPlotMechanismSeed, index: number): PlotMechanismCandidate {
    const id = this.builtInCandidateId(seed, index);
    return {
      id,
      patternType: seed.patternType,
      name: seed.name,
      applicableScenes: seed.applicableScenes,
      structure: seed.structure,
      pacingAdvice: seed.pacingAdvice,
      emotionalAdvice: seed.emotionalAdvice,
      conflictAdvice: seed.conflictAdvice,
      sourceTrace: {
        sourceType: 'built_in_seed',
        sourceId: id,
        scope: 'global',
      },
    };
  }

  private builtInCandidateId(seed: NormalizedPlotMechanismSeed, index: number): string {
    const seedId = seed.seedId?.trim() || `seed-${index + 1}`;
    return `${seed.patternType}:${seedId}`;
  }

  private normalizeSummary(candidate: PlotMechanismCandidate): PlotMechanismSummary {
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

  private resolveBuiltInSeedPath(): string {
    const candidates = [
      path.resolve(process.cwd(), BUILT_IN_SEED_RELATIVE_PATH),
      path.resolve(process.cwd(), '..', '..', BUILT_IN_SEED_RELATIVE_PATH),
      path.resolve(__dirname, '..', '..', '..', '..', '..', BUILT_IN_SEED_RELATIVE_PATH),
    ];
    const seedPath = candidates.find((candidate) => existsSync(candidate));
    if (!seedPath) {
      throw new Error(`Built-in plot mechanism seed file not found. Tried: ${candidates.join(', ')}`);
    }
    return seedPath;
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
    return [...new Set(requested)];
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
