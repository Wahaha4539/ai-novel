import type { AgentCreativeDocumentAttachment } from '../types/agent-attachment';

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

export type StructuredRubricIssue = {
  severity: string;
  code?: string;
  message: string;
  targetRef?: string;
};

export type DeconstructionReviewState = {
  valid?: boolean;
  rejected: boolean;
  issues: StructuredRubricIssue[];
  risks: string[];
  rejectedCandidates: Array<{ id?: string; title?: string; reason?: string }>;
};

export type StoryMaterialFilters = {
  materialType?: string;
  platformTarget?: string;
  genreTag?: string;
  status?: string;
};

export type StoryMaterialFilterOptions = {
  materialTypes: string[];
  platformTargets: string[];
  genreTags: string[];
  statuses: string[];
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
    risks: parseJsonArray(input.risksText, '校验备注列表'),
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

export function extractDeconstructionReviewState(note: {
  status?: string | null;
  extractedSignals?: Record<string, unknown> | null;
}): DeconstructionReviewState {
  const source = isPlainRecord(note.extractedSignals) ? note.extractedSignals : {};
  const reviewBlocks = [
    source,
    source.qualityReview,
    source.rubric,
    source.rubricReview,
    source.validation,
    source.llmRubric,
    source.qualityGate,
  ].filter(isPlainRecord);

  const explicitValid = firstBoolean(reviewBlocks.map((block) => block.valid));
  const explicitAccepted = firstBoolean(reviewBlocks.map((block) => block.accepted));
  const rejected = note.status === 'rejected' || explicitValid === false || explicitAccepted === false;

  return {
    valid: explicitValid ?? explicitAccepted,
    rejected,
    issues: uniqueIssues(reviewBlocks.flatMap((block) => readIssueList(block.issues))),
    risks: uniqueStrings([
      ...reviewBlocks.flatMap((block) => readStringList(block.risks)),
      ...reviewBlocks.flatMap((block) => readStringList(block.riskNotes)),
    ]),
    rejectedCandidates: readRejectedCandidates(source),
  };
}

export function buildStoryMaterialPreviewAgentRequest(note: {
  id: string;
  title: string;
  noteType: string;
}) {
  return {
    message: [
      `请基于拆文笔记「${note.title}」生成抽象 StoryMaterial 预览。`,
      `结构化上下文 selectedDeconstructionNoteId=${note.id}，noteType=${note.noteType}。`,
      '请先生成 StoryMaterial preview，再执行 validate_story_material；不要直接写入。',
      '保存时走工作台写入流程即可，不要要求我额外补充来源说明或手填校验备注。失败、字段缺失或数量不足时请直接报错。',
    ].join('\n'),
    pageContext: {
      sourcePage: 'market_materials',
      selectionIntent: 'story_material_preview_from_deconstruction_note',
      selectedDeconstructionNoteId: note.id,
      selectedDeconstructionNoteTitle: note.title,
      selectedDeconstructionNoteType: note.noteType,
    },
  };
}

export function buildAutoDeconstructionAgentRequest(input: {
  comparableWorkId: string;
  title: string;
  noteType: string;
  chapterRangeText: string;
  content: string;
}, attachment?: AgentCreativeDocumentAttachment) {
  const sourceText = optionalText(input.content);
  if (!sourceText && !attachment) {
    throw new Error('正文、拆文内容或上传文件不能全为空。');
  }
  const title = optionalText(input.title);
  const noteTypeHint = optionalText(input.noteType);
  const comparableWorkId = optionalText(input.comparableWorkId);
  const chapterRangeText = optionalText(input.chapterRangeText);
  const attachmentText = attachment ? `上传文件：${attachment.fileName}（${attachment.extension}）。` : '';
  return {
    message: [
      attachment
        ? '请读取我上传的文件，自动拆成 DeconstructionNote 预览，并继续生成抽象 StoryMaterial 预览。'
        : '请把我粘贴的文本自动拆成 DeconstructionNote 预览，并继续生成抽象 StoryMaterial 预览。',
      attachmentText,
      title ? `标题提示：${title}。` : '标题由预览结果自动生成。',
      noteTypeHint ? `类型提示：${noteTypeHint}。` : '类型由预览结果自动选择。',
      attachment
        ? '流程请使用 read_source_document -> generate_deconstruction_note_preview(sourceDocument=读取结果) -> validate_deconstruction_note；校验通过后按工作台流程保存中间拆文笔记，再继续 generate_story_material_preview -> validate_story_material。'
        : '流程请使用 generate_deconstruction_note_preview -> validate_deconstruction_note；校验通过后按工作台流程保存中间拆文笔记，再继续 generate_story_material_preview -> validate_story_material。',
      '不要要求我额外补充来源说明或手填校验备注；系统自动记录追踪信息。失败、字段缺失或数量不足时请直接报错。',
    ].join('\n'),
    pageContext: {
      sourcePage: 'market_materials',
      selectionIntent: attachment ? 'auto_deconstruction_from_file' : 'auto_deconstruction_from_text',
      selectedText: sourceText,
      selectedDocumentFileName: attachment?.fileName,
      selectedDocumentAttachmentId: attachment?.id,
      selectedDeconstructionNoteTitle: title,
      selectedDeconstructionNoteType: noteTypeHint,
      selectedComparableWorkId: comparableWorkId,
      selectedChapterRangeText: chapterRangeText,
    },
    ...(attachment ? { attachments: [attachment] } : {}),
  };
}

export function buildStoryMaterialFilterOptions(materials: Array<{
  materialType?: string | null;
  platformTarget?: string | null;
  genreTags?: unknown;
  status?: string | null;
}>): StoryMaterialFilterOptions {
  return {
    materialTypes: uniqueStrings(materials.map((item) => item.materialType ?? '').filter(Boolean)).sort(),
    platformTargets: uniqueStrings(materials.map((item) => item.platformTarget ?? '').filter(Boolean)).sort(),
    genreTags: uniqueStrings(materials.flatMap((item) => arrayOfStrings(item.genreTags))).sort(),
    statuses: uniqueStrings(materials.map((item) => item.status ?? '').filter(Boolean)).sort(),
  };
}

export function filterStoryMaterials<T extends {
  materialType?: string | null;
  platformTarget?: string | null;
  genreTags?: unknown;
  status?: string | null;
}>(materials: T[], filters: StoryMaterialFilters): T[] {
  return materials.filter((material) => {
    if (filters.materialType && material.materialType !== filters.materialType) return false;
    if (filters.platformTarget && material.platformTarget !== filters.platformTarget) return false;
    if (filters.status && material.status !== filters.status) return false;
    if (filters.genreTag && !arrayOfStrings(material.genreTags).includes(filters.genreTag)) return false;
    return true;
  });
}

export function summarizeStoryMaterialStructure(structure: Record<string, unknown>): Array<{ label: string; value: string }> {
  const rows = [
    ['入口状态', structure.entryState],
    ['局部目标', structure.localGoal],
    ['阻力', structure.obstacles],
    ['升级链', structure.escalationBeats],
    ['转折', structure.turningPoint],
    ['回收', structure.payoff],
    ['状态变化', structure.stateDelta],
    ['情节点', structure.microBeats ?? structure.beats],
  ] as const;
  return rows.flatMap(([label, value]) => {
    const text = summarizeStructureValue(value);
    return text ? [{ label, value: text }] : [];
  });
}

export function buildStoryMaterialAdaptAgentRequest(material: {
  id: string;
  title: string;
  materialType: string;
}, scope: {
  volumeId?: string;
  volumeNo?: number;
  volumeTitle?: string | null;
  chapterId?: string;
  chapterNo?: number;
  chapterTitle?: string | null;
}) {
  const targetText = scope.chapterId
    ? `当前章节 chapterId=${scope.chapterId}${scope.chapterNo ? `，chapterNo=${scope.chapterNo}` : ''}`
    : scope.volumeId
      ? `当前卷 volumeId=${scope.volumeId}${scope.volumeNo ? `，volumeNo=${scope.volumeNo}` : ''}`
      : '当前项目范围';
  return {
    message: [
      `请只读试配故事素材「${material.title}」到${targetText}。`,
      `结构化上下文 selectedStoryMaterialIds=["${material.id}"]，materialType=${material.materialType}。`,
      '请输出素材选择结果和卷纲/章节细纲预览建议，不要写入数据库。',
      '如素材不适配，请返回 diagnostics，不要编造替代素材。',
    ].join('\n'),
    pageContext: {
      sourcePage: 'market_materials',
      selectionIntent: 'story_material_readonly_adaptation',
      selectedStoryMaterialIds: [material.id],
      selectedStoryMaterialTitle: material.title,
      selectedStoryMaterialType: material.materialType,
      currentVolumeId: scope.volumeId,
      currentVolumeNo: scope.volumeNo,
      currentVolumeTitle: scope.volumeTitle ?? undefined,
      currentChapterId: scope.chapterId,
      currentChapterNo: scope.chapterNo,
      currentChapterTitle: scope.chapterTitle ?? undefined,
    },
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function firstBoolean(values: unknown[]): boolean | undefined {
  const found = values.find((value) => typeof value === 'boolean');
  return typeof found === 'boolean' ? found : undefined;
}

function readIssueList(value: unknown): StructuredRubricIssue[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === 'string' && item.trim()) {
      return [{ severity: 'warning', message: item.trim() }];
    }
    if (!isPlainRecord(item)) return [];
    const message = typeof item.message === 'string' ? item.message.trim() : '';
    if (!message) return [];
    return [{
      severity: typeof item.severity === 'string' && item.severity.trim() ? item.severity.trim() : 'warning',
      code: typeof item.code === 'string' && item.code.trim() ? item.code.trim() : undefined,
      message,
      targetRef: typeof item.targetRef === 'string' && item.targetRef.trim() ? item.targetRef.trim() : undefined,
    }];
  });
}

function readStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean) : [];
}

function arrayOfStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean) : [];
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values));
}

function uniqueIssues(issues: StructuredRubricIssue[]): StructuredRubricIssue[] {
  const seen = new Set<string>();
  return issues.filter((issue) => {
    const key = `${issue.severity}:${issue.code ?? ''}:${issue.targetRef ?? ''}:${issue.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function readRejectedCandidates(source: Record<string, unknown>) {
  const candidateGroups = [source.candidates, source.storyMaterialCandidates, source.materialCandidates]
    .filter(Array.isArray) as unknown[][];
  return candidateGroups.flatMap((items) => items.flatMap((item) => {
    if (!isPlainRecord(item)) return [];
    const status = typeof item.status === 'string' ? item.status : undefined;
    const valid = typeof item.valid === 'boolean' ? item.valid : undefined;
    const accepted = typeof item.accepted === 'boolean' ? item.accepted : undefined;
    const isRejected = status === 'rejected' || valid === false || accepted === false;
    if (!isRejected) return [];
    return [{
      id: typeof item.id === 'string' ? item.id : typeof item.candidateId === 'string' ? item.candidateId : undefined,
      title: typeof item.title === 'string' ? item.title : undefined,
      reason: typeof item.reason === 'string'
        ? item.reason
        : typeof item.message === 'string'
          ? item.message
          : undefined,
    }];
  }));
}

function summarizeStructureValue(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    const parts = value.map((item) => summarizeStructureValue(item)).filter(Boolean);
    return parts.length ? parts.slice(0, 3).join(' / ') + (parts.length > 3 ? ` 等 ${parts.length} 项` : '') : '';
  }
  if (isPlainRecord(value)) {
    const entries = Object.entries(value)
      .flatMap(([key, nestedValue]) => {
        const nested = summarizeStructureValue(nestedValue);
        return nested ? [`${key}: ${nested}`] : [];
      });
    return entries.length ? entries.slice(0, 3).join('；') + (entries.length > 3 ? ` 等 ${entries.length} 项` : '') : '';
  }
  return '';
}
