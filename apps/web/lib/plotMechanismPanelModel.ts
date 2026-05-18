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

export const PLOT_MECHANISM_POSITION_LABELS: Record<(typeof PLOT_MECHANISM_POSITION_OPTIONS)[number], string> = {
  opening: '开篇',
  early: '前段',
  middle: '中段',
  late: '后段',
  climax: '高潮',
  ending: '收束',
  handoff: '章末交接',
};

export type PlotMechanismSourceTrace = {
  sourceType: 'built_in_seed';
  sourceId: string;
  scope: 'global';
};

export type PlotMechanismSummary = {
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
};

export type PlotMechanismCandidate = {
  id: string;
  patternType: string;
  name: string;
  applicableScenes: string[];
  structure: Record<string, unknown>;
  pacingAdvice: Record<string, unknown>;
  emotionalAdvice: Record<string, unknown>;
  conflictAdvice: Record<string, unknown>;
  sourceTrace?: PlotMechanismSourceTrace;
};

export type PlotMechanismDraft = {
  patternType: string;
  name: string;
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
  category?: string;
  scene?: string;
  position?: string;
  risk?: string;
  minIntensity?: number;
  maxIntensity?: number;
};

export type PlotMechanismStructureKey = (typeof PLOT_MECHANISM_STRUCTURE_FIELDS)[number]['key'];

const PLOT_MECHANISM_PATTERN_TYPE_SET = new Set<string>(PLOT_MECHANISM_PATTERN_TYPES);
const PLOT_MECHANISM_POSITION_SET = new Set<string>(PLOT_MECHANISM_POSITION_OPTIONS);

export function plotMechanismCategoryLabel(value: string): string {
  return PLOT_MECHANISM_PATTERN_TYPE_SET.has(value)
    ? PLOT_MECHANISM_PATTERN_TYPE_LABELS[value as (typeof PLOT_MECHANISM_PATTERN_TYPES)[number]]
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

export function plotMechanismDraftFromSummary(summary: PlotMechanismSummary): PlotMechanismDraft {
  return {
    ...createEmptyPlotMechanismDraft(),
    patternType: summary.patternType,
    name: summary.name,
    applicableScenes: summary.applicableScenes,
    bestPosition: summary.fitHints.bestPosition,
    intensity: numberValue(summary.fitHints.intensity, 3),
    premise: summary.overview.premise || summary.overview.mechanism || '',
    trigger: summary.overview.trigger || '',
    turn: summary.overview.turn || '',
    payoff: summary.overview.payoff || '',
    avoid: summary.fitHints.avoid,
    targetMood: summary.fitHints.targetMood,
    metadata: { sourceTrace: summary.sourceTrace },
  };
}

export function plotMechanismDraftFromCandidate(candidate: PlotMechanismCandidate): PlotMechanismDraft {
  return {
    ...createEmptyPlotMechanismDraft(),
    patternType: candidate.patternType,
    name: candidate.name,
    applicableScenes: candidate.applicableScenes,
    bestPosition: stringArrayField(candidate.pacingAdvice, 'bestPosition'),
    intensity: numberValue(candidate.pacingAdvice.intensity, 3),
    premise: stringField(candidate.structure, 'premise') || stringField(candidate.structure, 'mechanism'),
    trigger: stringField(candidate.structure, 'trigger'),
    escalation: stringField(candidate.structure, 'escalation'),
    turn: stringField(candidate.structure, 'turn'),
    payoff: stringField(candidate.structure, 'payoff'),
    avoid: uniqueStrings([...stringArrayField(candidate.structure, 'avoid'), ...stringArrayField(candidate.conflictAdvice, 'avoid')]),
    targetMood: stringArrayField(candidate.emotionalAdvice, 'targetMood'),
    tonalRisk: stringField(candidate.emotionalAdvice, 'tonalRisk'),
    pressureSource: stringField(candidate.conflictAdvice, 'pressureSource'),
    metadata: candidate.sourceTrace ? { sourceTrace: candidate.sourceTrace } : {},
  };
}

export function filterPlotMechanismSummaries(summaries: PlotMechanismSummary[], filters: PlotMechanismFilters): PlotMechanismSummary[] {
  const query = filters.query?.trim().toLowerCase();
  const minIntensity = filters.minIntensity ?? 1;
  const maxIntensity = filters.maxIntensity ?? 5;
  const risk = filters.risk?.trim().toLowerCase();

  return summaries.filter((summary) => {
    const draft = plotMechanismDraftFromSummary(summary);
    if (filters.category && filters.category !== 'all' && summary.patternType !== filters.category) return false;
    if (filters.scene && filters.scene !== 'all' && !draft.applicableScenes.includes(filters.scene)) return false;
    if (filters.position && filters.position !== 'all' && !draft.bestPosition.includes(filters.position)) return false;
    if (draft.intensity < minIntensity || draft.intensity > maxIntensity) return false;
    if (risk && ![draft.tonalRisk, ...draft.avoid].some((value) => value.toLowerCase().includes(risk))) return false;
    if (!query) return true;
    return [
      summary.id,
      summary.name,
      summary.patternType,
      draft.premise,
      draft.trigger,
      draft.payoff,
      ...draft.applicableScenes,
      ...draft.targetMood,
      ...draft.avoid,
    ].some((value) => value.toLowerCase().includes(query));
  });
}

export function buildPlotMechanismSummaryPath(projectId: string, filters: { category?: string; limitPerCategory?: number; maxTotal?: number } = {}): string {
  const path = `/projects/${requiredProjectId(projectId)}/plot-mechanisms/summaries`;
  const params = new URLSearchParams();
  if (filters.category && filters.category !== 'all') {
    if (!PLOT_MECHANISM_PATTERN_TYPE_SET.has(filters.category)) {
      throw new Error('筛选分类必须是受支持的剧情机制类型');
    }
    params.set('requestedCategories', filters.category);
  }
  if (filters.limitPerCategory !== undefined) params.set('limitPerCategory', normalizePositiveInt(filters.limitPerCategory, '每类数量'));
  if (filters.maxTotal !== undefined) params.set('maxTotal', normalizePositiveInt(filters.maxTotal, '总数量'));
  const query = params.toString();
  return query ? `${path}?${query}` : path;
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
  if (filters.limit !== undefined) params.set('limit', normalizePositiveInt(filters.limit, '试配数量'));
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function buildPlotMechanismTrialFitRequest(projectId: string, filters: { category?: string; limit?: number } = {}) {
  return {
    method: 'GET' as const,
    path: buildPlotMechanismCandidatePath(projectId, filters),
  };
}

export function optionValuesFromSummaries(summaries: PlotMechanismSummary[], pick: (draft: PlotMechanismDraft, summary: PlotMechanismSummary) => string[]): string[] {
  return uniqueStrings(summaries.flatMap((summary) => pick(plotMechanismDraftFromSummary(summary), summary)));
}

function requiredProjectId(projectId: string): string {
  const text = optionalText(projectId);
  if (!text) throw new Error('projectId不能为空');
  return text;
}

function normalizePositiveInt(value: unknown, label: string): string {
  const numeric = Number(value);
  if (!Number.isInteger(numeric) || numeric < 1) throw new Error(`${label}必须是正整数`);
  return String(numeric);
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

function stringField(record: Record<string, unknown>, key: string): string {
  return typeof record[key] === 'string' ? String(record[key]).trim() : '';
}

function stringArrayField(record: Record<string, unknown>, key: string): string[] {
  return Array.isArray(record[key])
    ? (record[key] as unknown[]).map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)
    : [];
}

function numberValue(value: unknown, fallback: number): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}
