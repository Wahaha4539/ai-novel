import type { ChapterPattern } from '../types/dashboard';
import type { ChapterPatternFormData } from '../hooks/useContinuityActions';

export const PLOT_MECHANISM_PATTERN_TYPES = [
  'plot_funny',
  'plot_meme',
  'plot_horror',
  'plot_mystery',
  'plot_burning',
  'plot_satisfying',
  'plot_romance',
  'plot_angst',
  'plot_power',
  'plot_adventure',
] as const;

export const PLOT_MECHANISM_STATUS_OPTIONS = ['draft', 'active', 'archived'] as const;
export const PLOT_MECHANISM_POSITION_OPTIONS = ['opening', 'early', 'middle', 'late', 'climax', 'ending', 'handoff'] as const;
export const PLOT_MECHANISM_STRUCTURE_FIELDS = [
  { key: 'premise', shortLabel: '概', label: '机制概况', hint: '一句话说清：这个机制让局面发生什么变化' },
  { key: 'trigger', shortLabel: '触', label: '触发条件', hint: '什么时候可以使用它，通常由谁或什么事件触发' },
  { key: 'escalation', shortLabel: '升', label: '升级方式', hint: '压力、代价、误会或危险如何变大' },
  { key: 'turn', shortLabel: '转', label: '转折点', hint: '信息、关系、局势或目标如何翻面' },
  { key: 'payoff', shortLabel: '收', label: '回收结果', hint: '本章留下什么不可逆结果或下一章压力' },
  { key: 'avoid', shortLabel: '避', label: '避坑边界', hint: '哪些写法会让机制显得廉价、模板或破坏人物一致性' },
] as const satisfies ReadonlyArray<{
  key: keyof Pick<PlotMechanismDraft, 'premise' | 'trigger' | 'escalation' | 'turn' | 'payoff' | 'avoid'>;
  shortLabel: string;
  label: string;
  hint: string;
}>;

export const PLOT_MECHANISM_PATTERN_TYPE_LABELS: Record<(typeof PLOT_MECHANISM_PATTERN_TYPES)[number], string> = {
  plot_funny: '搞笑',
  plot_meme: '梗/名场面',
  plot_horror: '惊悚/恐怖',
  plot_mystery: '悬疑/推理',
  plot_burning: '燃点/高光',
  plot_satisfying: '爽点/反击',
  plot_romance: '甜/暧昧',
  plot_angst: '虐/刀',
  plot_power: '权谋/博弈',
  plot_adventure: '冒险/探索',
};

export const PLOT_MECHANISM_STATUS_LABELS: Record<(typeof PLOT_MECHANISM_STATUS_OPTIONS)[number], string> = {
  draft: '草稿',
  active: '已启用',
  archived: '已归档',
};

export const PLOT_MECHANISM_POSITION_LABELS: Record<(typeof PLOT_MECHANISM_POSITION_OPTIONS)[number], string> = {
  opening: '开篇',
  early: '前段',
  middle: '中段',
  late: '后段',
  climax: '高潮',
  ending: '收束',
  handoff: '章末交接',
};

export type PlotMechanismDraft = {
  patternType: string;
  name: string;
  status: string;
  applicableScenes: string[];
  tags: string[];
  bestPosition: string[];
  intensity: number;
  premise: string;
  trigger: string;
  escalation: string;
  turn: string;
  payoff: string;
  avoid: string[];
  targetMood: string[];
  tonalRisk: string;
  pressureSource: string;
  notes: string;
  metadata: Record<string, unknown>;
};

export type PlotMechanismFilters = {
  query?: string;
  status?: string;
  category?: string;
  tag?: string;
  scene?: string;
  position?: string;
  risk?: string;
  minIntensity?: number;
  maxIntensity?: number;
};

export type PlotMechanismStructureKey = (typeof PLOT_MECHANISM_STRUCTURE_FIELDS)[number]['key'];

export type PlotMechanismRequest =
  | { method: 'POST'; path: string; body: ChapterPatternFormData }
  | { method: 'PATCH'; path: string; body: Partial<ChapterPatternFormData> }
  | { method: 'DELETE'; path: string };

const PLOT_MECHANISM_PATTERN_TYPE_SET = new Set<string>(PLOT_MECHANISM_PATTERN_TYPES);
const PLOT_MECHANISM_STATUS_SET = new Set<string>(PLOT_MECHANISM_STATUS_OPTIONS);
const PLOT_MECHANISM_POSITION_SET = new Set<string>(PLOT_MECHANISM_POSITION_OPTIONS);

export function plotMechanismCategoryLabel(value: string): string {
  return PLOT_MECHANISM_PATTERN_TYPE_SET.has(value)
    ? PLOT_MECHANISM_PATTERN_TYPE_LABELS[value as (typeof PLOT_MECHANISM_PATTERN_TYPES)[number]]
    : value;
}

export function plotMechanismStatusLabel(value: string): string {
  return PLOT_MECHANISM_STATUS_SET.has(value)
    ? PLOT_MECHANISM_STATUS_LABELS[value as (typeof PLOT_MECHANISM_STATUS_OPTIONS)[number]]
    : value;
}

export function plotMechanismPositionLabel(value: string): string {
  return PLOT_MECHANISM_POSITION_SET.has(value)
    ? PLOT_MECHANISM_POSITION_LABELS[value as (typeof PLOT_MECHANISM_POSITION_OPTIONS)[number]]
    : value;
}

export function plotMechanismPrimaryLine(draft: Pick<PlotMechanismDraft, 'premise' | 'trigger' | 'turn' | 'payoff'>): string {
  return draft.premise || draft.trigger || draft.turn || draft.payoff || '未填写机制概况';
}

export function plotMechanismOutcomeLine(draft: Pick<PlotMechanismDraft, 'payoff' | 'turn' | 'escalation'>): string {
  return draft.payoff || draft.turn || draft.escalation || '';
}

export function plotMechanismFilledParts(draft: Pick<PlotMechanismDraft, PlotMechanismStructureKey>): PlotMechanismStructureKey[] {
  return PLOT_MECHANISM_STRUCTURE_FIELDS
    .filter((field) => {
      const value = draft[field.key];
      return Array.isArray(value) ? value.length > 0 : Boolean(value);
    })
    .map((field) => field.key);
}

export function plotMechanismCompleteness(draft: Pick<PlotMechanismDraft, PlotMechanismStructureKey>): { filled: number; total: number } {
  return {
    filled: plotMechanismFilledParts(draft).length,
    total: PLOT_MECHANISM_STRUCTURE_FIELDS.length,
  };
}

export function createEmptyPlotMechanismDraft(): PlotMechanismDraft {
  return {
    patternType: 'plot_mystery',
    name: '',
    status: 'draft',
    applicableScenes: [],
    tags: [],
    bestPosition: [],
    intensity: 3,
    premise: '',
    trigger: '',
    escalation: '',
    turn: '',
    payoff: '',
    avoid: [],
    targetMood: [],
    tonalRisk: '',
    pressureSource: '',
    notes: '',
    metadata: {},
  };
}

export function isPlotMechanismPattern(pattern: Pick<ChapterPattern, 'patternType' | 'metadata'>): boolean {
  return PLOT_MECHANISM_PATTERN_TYPE_SET.has(pattern.patternType) || recordValue(pattern.metadata).plotMechanism === true;
}

export function plotMechanismDraftFromPattern(pattern: ChapterPattern): PlotMechanismDraft {
  const structure = recordValue(pattern.structure);
  const pacingAdvice = recordValue(pattern.pacingAdvice);
  const emotionalAdvice = recordValue(pattern.emotionalAdvice);
  const conflictAdvice = recordValue(pattern.conflictAdvice);
  const metadata = recordValue(pattern.metadata);

  return {
    patternType: pattern.patternType,
    name: pattern.name,
    status: pattern.status,
    applicableScenes: stringArrayValue(pattern.applicableScenes),
    tags: stringArrayValue(metadata.tags),
    bestPosition: stringArrayValue(pacingAdvice.bestPosition),
    intensity: numberValue(pacingAdvice.intensity, 3),
    premise: stringValue(structure.premise) || stringValue(structure.mechanism),
    trigger: stringValue(structure.trigger),
    escalation: stringValue(structure.escalation),
    turn: stringValue(structure.turn),
    payoff: stringValue(structure.payoff),
    avoid: uniqueStrings([...stringArrayValue(structure.avoid), ...stringArrayValue(conflictAdvice.avoid)]),
    targetMood: stringArrayValue(emotionalAdvice.targetMood),
    tonalRisk: stringValue(emotionalAdvice.tonalRisk),
    pressureSource: stringValue(conflictAdvice.pressureSource),
    notes: stringValue(metadata.notes),
    metadata,
  };
}

export function buildPlotMechanismPayload(draft: PlotMechanismDraft): ChapterPatternFormData {
  const patternType = requiredText(draft.patternType, '机制分类');
  if (!PLOT_MECHANISM_PATTERN_TYPE_SET.has(patternType)) {
    throw new Error(`机制分类必须是受支持的剧情机制类型: ${PLOT_MECHANISM_PATTERN_TYPES.join(', ')}`);
  }

  const status = requiredText(draft.status, '状态');
  if (!PLOT_MECHANISM_STATUS_SET.has(status)) {
    throw new Error('状态必须是草稿、已启用或已归档');
  }

  const name = requiredText(draft.name, '名称');
  const applicableScenes = normalizeStringArray(draft.applicableScenes, '适用场景');
  if (!applicableScenes.length) {
    throw new Error('适用场景至少需要 1 项');
  }

  const premise = requiredText(draft.premise, 'premise');
  const intensity = normalizeIntensity(draft.intensity);
  const tags = normalizeStringArray(draft.tags, '标签', true);
  const bestPosition = normalizeStringArray(draft.bestPosition, '适用位置', true);
  const avoid = normalizeStringArray(draft.avoid, 'avoid', true);
  const targetMood = normalizeStringArray(draft.targetMood, '目标情绪', true);
  const metadata = recordValue(draft.metadata);

  return {
    patternType,
    name,
    applicableScenes,
    status,
    structure: compactObject({
      premise,
      trigger: optionalText(draft.trigger),
      escalation: optionalText(draft.escalation),
      turn: optionalText(draft.turn),
      payoff: optionalText(draft.payoff),
      avoid,
    }),
    pacingAdvice: compactObject({
      intensity,
      bestPosition,
    }),
    emotionalAdvice: compactObject({
      targetMood,
      tonalRisk: optionalText(draft.tonalRisk),
    }),
    conflictAdvice: compactObject({
      pressureSource: optionalText(draft.pressureSource),
      avoid,
    }),
    metadata: compactObject({
      ...metadata,
      plotMechanism: true,
      tags,
      notes: optionalText(draft.notes),
    }),
  };
}

export function filterPlotMechanisms(patterns: ChapterPattern[], filters: PlotMechanismFilters): ChapterPattern[] {
  const query = filters.query?.trim().toLowerCase();
  const minIntensity = filters.minIntensity ?? 1;
  const maxIntensity = filters.maxIntensity ?? 5;
  const risk = filters.risk?.trim().toLowerCase();

  return patterns.filter((pattern) => {
    if (!isPlotMechanismPattern(pattern)) return false;
    const draft = plotMechanismDraftFromPattern(pattern);
    if (filters.status && filters.status !== 'all' && pattern.status !== filters.status) return false;
    if (filters.category && filters.category !== 'all' && pattern.patternType !== filters.category) return false;
    if (filters.tag && filters.tag !== 'all' && !draft.tags.includes(filters.tag)) return false;
    if (filters.scene && filters.scene !== 'all' && !draft.applicableScenes.includes(filters.scene)) return false;
    if (filters.position && filters.position !== 'all' && !draft.bestPosition.includes(filters.position)) return false;
    if (draft.intensity < minIntensity || draft.intensity > maxIntensity) return false;
    if (risk && ![draft.tonalRisk, ...draft.avoid].some((value) => value.toLowerCase().includes(risk))) return false;
    if (!query) return true;
    return [
      pattern.name,
      pattern.patternType,
      draft.premise,
      draft.trigger,
      draft.payoff,
      ...draft.tags,
      ...draft.applicableScenes,
      ...draft.targetMood,
    ].some((value) => value.toLowerCase().includes(query));
  });
}

export function buildPlotMechanismCreateRequest(projectId: string, draft: PlotMechanismDraft): PlotMechanismRequest {
  return {
    method: 'POST',
    path: chapterPatternsPath(projectId),
    body: buildPlotMechanismPayload(draft),
  };
}

export function buildPlotMechanismUpdateRequest(projectId: string, patternId: string, draft: PlotMechanismDraft): PlotMechanismRequest {
  return {
    method: 'PATCH',
    path: chapterPatternItemPath(projectId, patternId),
    body: buildPlotMechanismPayload(draft),
  };
}

export function buildPlotMechanismArchiveRequest(projectId: string, patternId: string): PlotMechanismRequest {
  return {
    method: 'PATCH',
    path: chapterPatternItemPath(projectId, patternId),
    body: { status: 'archived' },
  };
}

export function buildPlotMechanismDeleteRequest(projectId: string, patternId: string): PlotMechanismRequest {
  return {
    method: 'DELETE',
    path: chapterPatternItemPath(projectId, patternId),
  };
}

export function buildPlotMechanismCandidatePath(projectId: string, filters: { category?: string; limit?: number } = {}): string {
  const path = `/projects/${requiredProjectId(projectId)}/plot-mechanisms/candidates`;
  const params = new URLSearchParams();
  if (filters.category && filters.category !== 'all') {
    if (!PLOT_MECHANISM_PATTERN_TYPE_SET.has(filters.category)) {
      throw new Error('试配分类必须是受支持的剧情机制类型');
    }
    params.set('requestedCategories', filters.category);
  }
  if (filters.limit !== undefined) {
    const limit = Number(filters.limit);
    if (!Number.isInteger(limit) || limit < 1) throw new Error('试配数量必须是正整数');
    params.set('limit', String(limit));
  }
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function buildPlotMechanismTrialFitRequest(projectId: string, filters: { category?: string; limit?: number } = {}) {
  return {
    method: 'GET' as const,
    path: buildPlotMechanismCandidatePath(projectId, filters),
  };
}

export function optionValues(patterns: ChapterPattern[], pick: (draft: PlotMechanismDraft, pattern: ChapterPattern) => string[]): string[] {
  return uniqueStrings(patterns.filter(isPlotMechanismPattern).flatMap((pattern) => pick(plotMechanismDraftFromPattern(pattern), pattern)));
}

function chapterPatternsPath(projectId: string): string {
  return `/projects/${requiredProjectId(projectId)}/chapter-patterns`;
}

function chapterPatternItemPath(projectId: string, patternId: string): string {
  const id = requiredText(patternId, '机制 ID');
  return `${chapterPatternsPath(projectId)}/${id}`;
}

function requiredProjectId(projectId: string): string {
  return requiredText(projectId, 'projectId');
}

function requiredText(value: unknown, label: string): string {
  const text = optionalText(value);
  if (!text) throw new Error(`${label}不能为空`);
  return text;
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function normalizeStringArray(value: unknown, label: string, optional = false): string[] {
  if (value === undefined && optional) return [];
  if (!Array.isArray(value)) throw new Error(`${label}必须是字符串数组`);
  if (value.some((item) => typeof item !== 'string')) throw new Error(`${label}必须是字符串数组`);
  return uniqueStrings(value.map((item) => item.trim()).filter(Boolean));
}

function normalizeIntensity(value: unknown): number {
  const intensity = Number(value);
  if (!Number.isInteger(intensity) || intensity < 1 || intensity > 5) {
    throw new Error('强度必须是 1-5 的整数');
  }
  return intensity;
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

function stringArrayValue(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean) : [];
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function numberValue(value: unknown, fallback: number): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function compactObject(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => {
    if (entry === undefined || entry === null || entry === '') return false;
    if (Array.isArray(entry) && !entry.length) return false;
    return true;
  }));
}
