import type { ChapterSummary, VolumeSummary } from '../types/dashboard';

export type ChapterMicroBeatView = {
  beatNo: number;
  participants: string[];
  visibleAction: string;
  obstacle: string;
  immediateResult: string;
  stateDelta: Record<string, string[]>;
  proseFunction: string;
  location?: string;
  targetObject?: string;
  materialRefs: Array<Record<string, unknown>>;
};

export type MicroBeatDiagnostics = {
  beatCount: number;
  actionDensityLabel: string;
  stateDeltaCoverage: string;
  missingParticipants: number[];
  missingAction: number[];
  missingObstacle: number[];
  missingResult: number[];
  missingStateDelta: number[];
};

export type MicroBeatAgentOperation = 'generate' | 'validate' | 'persist';

export function normalizeChapterMicroBeats(value: unknown): ChapterMicroBeatView[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item, index) => {
    const record = asRecord(item);
    if (!record) return [];
    const beatNo = positiveInt(record.beatNo) ?? index + 1;
    return [{
      beatNo,
      participants: stringList(record.participants),
      visibleAction: textValue(record.visibleAction),
      obstacle: textValue(record.obstacle),
      immediateResult: textValue(record.immediateResult),
      stateDelta: normalizeStateDelta(record.stateDelta),
      proseFunction: textValue(record.proseFunction),
      location: textValue(record.location) || undefined,
      targetObject: textValue(record.targetObject) || undefined,
      materialRefs: recordList(record.materialRefs),
    }];
  }).sort((left, right) => left.beatNo - right.beatNo);
}

export function buildMicroBeatDiagnostics(beats: ChapterMicroBeatView[]): MicroBeatDiagnostics {
  const beatCount = beats.length;
  const stateDeltaCount = beats.filter((beat) => hasStateDelta(beat.stateDelta)).length;
  return {
    beatCount,
    actionDensityLabel: beatCount ? `${beatCount} 个情节点` : '暂无情节点',
    stateDeltaCoverage: beatCount ? `${stateDeltaCount}/${beatCount}` : '0/0',
    missingParticipants: beats.filter((beat) => !beat.participants.length).map((beat) => beat.beatNo),
    missingAction: beats.filter((beat) => !beat.visibleAction).map((beat) => beat.beatNo),
    missingObstacle: beats.filter((beat) => !beat.obstacle).map((beat) => beat.beatNo),
    missingResult: beats.filter((beat) => !beat.immediateResult).map((beat) => beat.beatNo),
    missingStateDelta: beats.filter((beat) => !hasStateDelta(beat.stateDelta)).map((beat) => beat.beatNo),
  };
}

export function formatStateDelta(stateDelta: Record<string, string[]>): string {
  return Object.entries(stateDelta)
    .flatMap(([key, values]) => values.length ? [`${key}: ${values.join('、')}`] : [])
    .join('；');
}

export function buildChapterMicroBeatAgentRequest(input: {
  operation: MicroBeatAgentOperation;
  chapter: ChapterSummary;
  volume?: VolumeSummary;
  microBeatCount: number;
}) {
  const operationText: Record<MicroBeatAgentOperation, string> = {
    generate: '生成并校验本章 microBeats 预览',
    validate: '校验本章现有 microBeats',
    persist: '在我审批后写入本章 Chapter.craftBrief.microBeats',
  };
  const safetyText = input.operation === 'persist'
    ? '写入前必须重新确认 validate_chapter_microbeats 已通过，并等待我在 Agent 工作台审批；只允许更新 Chapter.craftBrief 的 planning 字段，不要修改正文草稿。'
    : '只生成预览或校验报告，不要写入数据库，也不要生成正文。';
  return {
    message: [
      `请${operationText[input.operation]}。`,
      `结构化上下文 chapterId=${input.chapter.id}，chapterNo=${input.chapter.chapterNo}${input.volume ? `，volumeId=${input.volume.id}，volumeNo=${input.volume.volumeNo}` : ''}。`,
      `当前已有 microBeatCount=${input.microBeatCount}。`,
      safetyText,
      '如果 craftBrief 缺失、字段不完整、LLM 校验不过或数量不足，请直接失败并说明需要先补齐章节执行卡。',
    ].join('\n'),
    pageContext: {
      sourcePage: 'editor_microbeats',
      selectionIntent: `chapter_microbeats_${input.operation}`,
      currentChapterId: input.chapter.id,
      currentChapterNo: input.chapter.chapterNo,
      currentChapterTitle: input.chapter.title ?? undefined,
      currentVolumeId: input.volume?.id,
      currentVolumeNo: input.volume?.volumeNo,
      currentVolumeTitle: input.volume?.title ?? undefined,
      microBeatCount: input.microBeatCount,
    },
  };
}

function normalizeStateDelta(value: unknown): Record<string, string[]> {
  const record = asRecord(value);
  if (!record) return {};
  return Object.fromEntries(
    Object.entries(record).map(([key, item]) => [key, stringList(item)]),
  );
}

function hasStateDelta(stateDelta: Record<string, string[]>): boolean {
  return Object.values(stateDelta).some((values) => values.length > 0);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function recordList(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.map((item) => asRecord(item)).filter((item): item is Record<string, unknown> => Boolean(item))
    : [];
}

function stringList(value: unknown): string[] {
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return Array.isArray(value) ? value.map(textValue).filter(Boolean) : [];
}

function textValue(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function positiveInt(value: unknown): number | undefined {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric > 0 ? numeric : undefined;
}
