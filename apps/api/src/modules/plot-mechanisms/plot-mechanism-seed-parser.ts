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
  let currentHeaders: string[] = [];

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    const heading = line.match(/^##\s+(plot_[a-z_]+)[：:]/);
    if (heading) {
      currentCategory = heading[1];
      currentHeaders = [];
      continue;
    }
    if (!currentCategory || !line.startsWith('|')) continue;
    if (/^\|\s*-+/.test(line)) continue;

    const cells = splitMarkdownTableRow(line);
    if (cells.length < 3) continue;
    if (isHeaderRow(cells)) {
      currentHeaders = cells;
      continue;
    }
    const seed = currentHeaders.length
      ? structuredSeedFromCells(currentCategory, currentHeaders, cells)
      : legacySeedFromCells(currentCategory, cells);
    if (seed) seeds.push(seed);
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
      sourceKind: metadata.sourceKind ?? 'built_in_seed',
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

function isHeaderRow(cells: string[]): boolean {
  return cells.some((cell) => normalizeHeader(cell) === 'id') && cells.some((cell) => normalizeHeader(cell) === 'name');
}

function legacySeedFromCells(category: string, cells: string[]): PlotMechanismSeedInput | undefined {
  const [id, name, mechanism] = cells;
  if (!id || !name || !mechanism) return undefined;
  return { id, category, name, mechanism };
}

function structuredSeedFromCells(category: string, headers: string[], cells: string[]): PlotMechanismSeedInput | undefined {
  const byKey = new Map<string, string>();
  headers.forEach((header, index) => {
    const key = normalizeHeader(header);
    if (key) byKey.set(key, cells[index]?.trim() ?? '');
  });

  const id = byKey.get('id');
  const name = byKey.get('name');
  if (!id || !name) return undefined;

  const structure = compactRecord({
    premise: byKey.get('premise'),
    trigger: byKey.get('trigger'),
    escalation: byKey.get('escalation'),
    turn: byKey.get('turn'),
    payoff: byKey.get('payoff'),
  });
  const mechanism = byKey.get('mechanism');

  const tags = parseDelimitedList(byKey.get('tags'));
  const applicableScenes = parseDelimitedList(byKey.get('applicableScenes'));
  const bestPosition = parseDelimitedList(byKey.get('bestPosition'));
  const targetMood = parseDelimitedList(byKey.get('targetMood'));
  const avoid = parseAvoidList(byKey.get('avoid'));
  const intensity = numericCell(byKey.get('intensity'));
  const tonalRisk = byKey.get('tonalRisk')?.trim();

  return {
    id,
    category,
    name,
    ...(mechanism ? { mechanism } : {}),
    ...(applicableScenes.length ? { applicableScenes } : {}),
    ...(tags.length ? { tags } : {}),
    ...(Object.keys(structure).length ? { structure } : {}),
    ...(bestPosition.length || intensity !== undefined ? { pacingAdvice: compactRecord({ bestPosition, intensity }) } : {}),
    ...(targetMood.length || tonalRisk ? { emotionalAdvice: compactRecord({ targetMood, tonalRisk }) } : {}),
    ...(avoid.length ? { conflictAdvice: { avoid } } : {}),
  };
}

function normalizeHeader(header: string): string {
  const text = header.trim().toLowerCase();
  const aliases: Record<string, string> = {
    id: 'id',
    编号: 'id',
    名称: 'name',
    name: 'name',
    剧情机制: 'mechanism',
    机制: 'mechanism',
    mechanism: 'mechanism',
    机制概况: 'premise',
    概况: 'premise',
    前提: 'premise',
    premise: 'premise',
    触发条件: 'trigger',
    触发: 'trigger',
    trigger: 'trigger',
    升级方式: 'escalation',
    升级: 'escalation',
    escalation: 'escalation',
    转折点: 'turn',
    转折: 'turn',
    turn: 'turn',
    回收结果: 'payoff',
    回收: 'payoff',
    兑现: 'payoff',
    payoff: 'payoff',
    避坑边界: 'avoid',
    避坑: 'avoid',
    避免: 'avoid',
    avoid: 'avoid',
    适用场景: 'applicableScenes',
    适用位置: 'bestPosition',
    章节位置: 'bestPosition',
    标签: 'tags',
    tags: 'tags',
    目标情绪: 'targetMood',
    情绪: 'targetMood',
    强度: 'intensity',
    intensity: 'intensity',
    风险: 'tonalRisk',
    tonalrisk: 'tonalRisk',
  };
  return aliases[text] ?? '';
}

function parseDelimitedList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(/[、,，;；/]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseAvoidList(value: string | undefined): string[] {
  const text = value?.trim();
  return text ? [text] : [];
}

function numericCell(value: string | undefined): number | undefined {
  if (!value?.trim()) return undefined;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) ? parsed : undefined;
}

function compactRecord(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => {
    if (Array.isArray(value)) return value.length > 0;
    return value !== undefined && value !== '';
  }));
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
