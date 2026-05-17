import { BadRequestException } from '@nestjs/common';
import { PLOT_MECHANISM_PATTERN_TYPE_SET } from './plot-mechanism.constants';

export interface PlotMechanismSeedInput {
  id?: string;
  category?: string;
  patternType?: string;
  name?: string;
  mechanism?: string;
  applicableScenes?: unknown;
  tags?: unknown;
  structure?: unknown;
  pacingAdvice?: unknown;
  emotionalAdvice?: unknown;
  conflictAdvice?: unknown;
  metadata?: unknown;
  sourceNotes?: unknown;
  qualityRules?: unknown;
}

export interface NormalizedPlotMechanismSeed {
  seedId?: string;
  patternType: string;
  name: string;
  applicableScenes: string[];
  structure: Record<string, unknown>;
  pacingAdvice: Record<string, unknown>;
  emotionalAdvice: Record<string, unknown>;
  conflictAdvice: Record<string, unknown>;
  metadata: Record<string, unknown>;
}

export function parsePlotMechanismSeedMarkdown(markdown: string): PlotMechanismSeedInput[] {
  const seeds: PlotMechanismSeedInput[] = [];
  let currentCategory: string | undefined;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    const heading = line.match(/^##\s+(plot_[a-z_]+)[：:]/);
    if (heading) {
      currentCategory = heading[1];
      continue;
    }
    if (!currentCategory || !line.startsWith('|')) continue;
    if (/^\|\s*-+/.test(line) || /\|\s*ID\s*\|/.test(line)) continue;

    const cells = splitMarkdownTableRow(line);
    if (cells.length < 3) continue;
    const [id, name, mechanism] = cells;
    if (!id || !name || !mechanism) continue;
    seeds.push({ id, category: currentCategory, name, mechanism });
  }

  return seeds;
}

export function normalizePlotMechanismSeed(input: unknown, index = 0): NormalizedPlotMechanismSeed {
  const seed = assertRecord(input, `seeds[${index}]`);
  const patternType = stringValue(seed.patternType ?? seed.category, `seeds[${index}].category`);
  if (!PLOT_MECHANISM_PATTERN_TYPE_SET.has(patternType)) {
    throw new BadRequestException(`seeds[${index}].category must be a plot mechanism patternType.`);
  }

  const name = stringValue(seed.name, `seeds[${index}].name`);
  const seedId = optionalString(seed.id, `seeds[${index}].id`);
  const mechanism = optionalString(seed.mechanism, `seeds[${index}].mechanism`);
  const tags = normalizeStringArray(seed.tags, `seeds[${index}].tags`, true);
  const applicableScenes = seed.applicableScenes === undefined
    ? [...tags]
    : normalizeStringArray(seed.applicableScenes, `seeds[${index}].applicableScenes`, false);

  const structure = seed.structure === undefined
    ? mechanismToStructure(mechanism, index)
    : normalizeJsonObject(seed.structure, `seeds[${index}].structure`);
  const pacingAdvice = seed.pacingAdvice === undefined
    ? {}
    : normalizeJsonObject(seed.pacingAdvice, `seeds[${index}].pacingAdvice`);
  const emotionalAdvice = seed.emotionalAdvice === undefined
    ? {}
    : normalizeJsonObject(seed.emotionalAdvice, `seeds[${index}].emotionalAdvice`);
  const conflictAdvice = seed.conflictAdvice === undefined
    ? {}
    : normalizeJsonObject(seed.conflictAdvice, `seeds[${index}].conflictAdvice`);
  const metadata = seed.metadata === undefined
    ? {}
    : normalizeJsonObject(seed.metadata, `seeds[${index}].metadata`);

  return {
    seedId,
    patternType,
    name,
    applicableScenes,
    structure,
    pacingAdvice,
    emotionalAdvice,
    conflictAdvice,
    metadata: {
      ...metadata,
      tags,
      sourceKind: metadata.sourceKind ?? 'manual_seed',
      ...(seedId ? { seedId } : {}),
      sourceNotes: normalizeStringArray(seed.sourceNotes, `seeds[${index}].sourceNotes`, true),
      qualityRules: normalizeStringArray(seed.qualityRules, `seeds[${index}].qualityRules`, true),
    },
  };
}

function splitMarkdownTableRow(line: string): string[] {
  return line
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function mechanismToStructure(mechanism: string | undefined, index: number): Record<string, unknown> {
  if (!mechanism) {
    throw new BadRequestException(`seeds[${index}].mechanism is required when structure is omitted.`);
  }
  return { mechanism };
}

function assertRecord(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException(`${field} must be a JSON object.`);
  }
  return value as Record<string, unknown>;
}

function normalizeJsonObject(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException(`${field} must be a JSON object.`);
  }
  return value as Record<string, unknown>;
}

function normalizeStringArray(value: unknown, field: string, optional: boolean): string[] {
  if (value === undefined && optional) return [];
  if (!Array.isArray(value)) {
    throw new BadRequestException(`${field} must be an array of strings.`);
  }
  if (value.some((item) => typeof item !== 'string')) {
    throw new BadRequestException(`${field} must contain only strings.`);
  }
  return value.map((item) => item.trim()).filter(Boolean);
}

function stringValue(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new BadRequestException(`${field} must be a non-empty string.`);
  }
  return value.trim();
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new BadRequestException(`${field} must be a string.`);
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}
