export type MarketSnapshotFormData = {
  platformTarget: string;
  genreTags: string[];
  queryScope: Record<string, unknown>;
  summary?: string;
  sourceType: string;
  sourceTrace?: Record<string, unknown>;
  status: string;
};

export type ComparableWorkFormData = {
  marketSnapshotId?: string;
  title: string;
  authorName?: string;
  platform?: string;
  genreTags: string[];
  wordCountRange?: string;
  heatSignals: Record<string, unknown>;
  userNotes?: string;
  sourceType: string;
  sourceTrace?: Record<string, unknown>;
  status: string;
};

export type DeconstructionNoteFormData = {
  comparableWorkId?: string;
  title: string;
  noteType: string;
  chapterRange: Record<string, unknown>;
  content: string;
  extractedSignals: Record<string, unknown>;
  sourceTrace?: Record<string, unknown>;
  status: string;
};

export type StoryMaterialFormData = {
  materialType: string;
  title: string;
  platformTarget?: string;
  genreTags: string[];
  summary: string;
  structure: Record<string, unknown>;
  fitCriteria: Record<string, unknown>;
  risks: unknown[];
  sourceNoteIds: string[];
  sourceTrace?: Record<string, unknown>;
  status: string;
};

export function parseCsvList(value: string): string[] {
  return Array.from(new Set(value.split(/[,，\n]/).map((item) => item.trim()).filter(Boolean)));
}

export function parseJsonObject(value: string, label: string, allowEmpty = true): Record<string, unknown> {
  const parsed = value.trim() ? JSON.parse(value) : {};
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} 必须是 JSON 对象。`);
  }
  if (!allowEmpty && Object.keys(parsed).length === 0) {
    throw new Error(`${label} 不能为空对象。`);
  }
  return parsed as Record<string, unknown>;
}

export function parseJsonArray(value: string, label: string): unknown[] {
  const parsed = value.trim() ? JSON.parse(value) : [];
  if (!Array.isArray(parsed)) {
    throw new Error(`${label} 必须是 JSON 数组。`);
  }
  return parsed;
}

export function optionalText(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed || undefined;
}

export function requireText(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`${label}不能为空。`);
  }
  return trimmed;
}

export function buildManualSourceTrace(sourceType: string) {
  return {
    sourceType,
    sourceId: 'manual-entry',
    capturedBy: 'web_panel',
  };
}

export function buildMarketSnapshotPayload(input: {
  platformTarget: string;
  genreTagsText: string;
  queryScopeText: string;
  summary: string;
  status: string;
}): MarketSnapshotFormData {
  return {
    platformTarget: requireText(input.platformTarget, '平台目标'),
    genreTags: parseCsvList(input.genreTagsText),
    queryScope: parseJsonObject(input.queryScopeText, '观察条件'),
    summary: optionalText(input.summary),
    sourceType: 'manual',
    sourceTrace: buildManualSourceTrace('market_observation'),
    status: optionalText(input.status) ?? 'active',
  };
}

export function buildComparableWorkPayload(input: {
  marketSnapshotId: string;
  title: string;
  authorName: string;
  platform: string;
  genreTagsText: string;
  wordCountRange: string;
  heatSignalsText: string;
  userNotes: string;
  status: string;
}): ComparableWorkFormData {
  return {
    marketSnapshotId: optionalText(input.marketSnapshotId),
    title: requireText(input.title, '竞品标题'),
    authorName: optionalText(input.authorName),
    platform: optionalText(input.platform),
    genreTags: parseCsvList(input.genreTagsText),
    wordCountRange: optionalText(input.wordCountRange),
    heatSignals: parseJsonObject(input.heatSignalsText, '热度信号'),
    userNotes: optionalText(input.userNotes),
    sourceType: 'manual',
    sourceTrace: buildManualSourceTrace('comparable_work_metadata'),
    status: optionalText(input.status) ?? 'active',
  };
}

export function buildDeconstructionNotePayload(input: {
  comparableWorkId: string;
  title: string;
  noteType: string;
  chapterRangeText: string;
  content: string;
  extractedSignalsText: string;
  status: string;
}): DeconstructionNoteFormData {
  return {
    comparableWorkId: optionalText(input.comparableWorkId),
    title: requireText(input.title, '拆文标题'),
    noteType: requireText(input.noteType, '笔记类型'),
    chapterRange: parseJsonObject(input.chapterRangeText, '章节范围'),
    content: requireText(input.content, '拆文笔记'),
    extractedSignals: parseJsonObject(input.extractedSignalsText, '结构化摘录'),
    sourceTrace: buildManualSourceTrace('deconstruction_note'),
    status: optionalText(input.status) ?? 'draft',
  };
}

export function buildStoryMaterialPayload(input: {
  materialType: string;
  title: string;
  platformTarget: string;
  genreTagsText: string;
  summary: string;
  structureText: string;
  fitCriteriaText: string;
  risksText: string;
  sourceNoteIdsText: string;
  status: string;
}): StoryMaterialFormData {
  const sourceNoteIds = parseCsvList(input.sourceNoteIdsText);
  return {
    materialType: requireText(input.materialType, '素材类型'),
    title: requireText(input.title, '素材标题'),
    platformTarget: optionalText(input.platformTarget),
    genreTags: parseCsvList(input.genreTagsText),
    summary: requireText(input.summary, '素材摘要'),
    structure: parseJsonObject(input.structureText, '抽象结构', false),
    fitCriteria: parseJsonObject(input.fitCriteriaText, '适用条件'),
    risks: parseJsonArray(input.risksText, '风险列表'),
    sourceNoteIds,
    sourceTrace: sourceNoteIds.length
      ? { sourceType: 'deconstruction_note', sourceNoteIds, capturedBy: 'web_panel' }
      : buildManualSourceTrace('manual_story_material'),
    status: optionalText(input.status) ?? 'active',
  };
}

export function formatJson(value: unknown) {
  return JSON.stringify(value ?? {}, null, 2);
}

export function formatCsvList(value: unknown): string {
  return Array.isArray(value)
    ? value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean).join(', ')
    : '';
}

export function marketSnapshotToForm(snapshot: {
  platformTarget?: string | null;
  genreTags?: unknown;
  queryScope?: unknown;
  summary?: string | null;
  status?: string | null;
}) {
  return {
    platformTarget: snapshot.platformTarget ?? '',
    genreTagsText: formatCsvList(snapshot.genreTags),
    queryScopeText: formatJson(snapshot.queryScope ?? {}),
    summary: snapshot.summary ?? '',
    status: snapshot.status ?? 'active',
  };
}

export function comparableWorkToForm(work: {
  marketSnapshotId?: string | null;
  title?: string | null;
  authorName?: string | null;
  platform?: string | null;
  genreTags?: unknown;
  wordCountRange?: string | null;
  heatSignals?: unknown;
  userNotes?: string | null;
  status?: string | null;
}) {
  return {
    marketSnapshotId: work.marketSnapshotId ?? '',
    title: work.title ?? '',
    authorName: work.authorName ?? '',
    platform: work.platform ?? '',
    genreTagsText: formatCsvList(work.genreTags),
    wordCountRange: work.wordCountRange ?? '',
    heatSignalsText: formatJson(work.heatSignals ?? {}),
    userNotes: work.userNotes ?? '',
    status: work.status ?? 'active',
  };
}
