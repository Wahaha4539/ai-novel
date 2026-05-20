import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NovelCacheService } from '../../../common/cache/novel-cache.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { BaseTool, ToolContext } from '../base-tool';
import { assertCompleteChapterCraftBrief } from './chapter-craft-brief-contracts';
import { replaceChapterOutlineForeshadowTracks, replaceVolumeOutlineForeshadowTracks } from './foreshadow-track-sync';
import { OutlinePreviewOutput } from './generate-outline-preview.tool';
import { assertChapterCharacterExecution, VolumeCharacterPlan } from './outline-character-contracts';
import { assertVolumeNarrativePlan } from './outline-narrative-contracts';

type PersistOutlinePreview = OutlinePreviewOutput & { chapter?: OutlinePreviewOutput['chapters'][number] };
type PersistOutlineWriteScope = 'full_volume' | 'single_chapter';

interface PersistOutlineInput {
  preview?: PersistOutlinePreview;
  validation?: { valid?: boolean };
}

interface CharacterCatalog {
  existingCharacterNames: string[];
  existingCharacterAliases: Record<string, string[]>;
}

interface PersistOutlineSafety {
  volumeChapterCount: number;
  writeScope: PersistOutlineWriteScope;
}

/**
 * 大纲持久化工具：用户审批后将预览写入 Volume 和 Chapter。
 * 为避免覆盖已写正文，本工具只创建缺失章节并更新未起草章节的大纲字段。
 */
@Injectable()
export class PersistOutlineTool implements BaseTool<PersistOutlineInput, Record<string, unknown>> {
  name = 'persist_outline';
  description = '审批后将大纲预览写入卷和章节，只更新未起草章节，避免覆盖已确认正文。';
  inputSchema = { type: 'object' as const, required: ['preview'], additionalProperties: false, properties: { preview: { type: 'object' as const, required: ['volume', 'chapters'], properties: { volume: { type: 'object' as const }, chapters: { type: 'array' as const } } }, validation: { type: 'object' as const, properties: { valid: { type: 'boolean' as const } } } } };
  outputSchema = {
    type: 'object' as const,
    required: ['volumeId', 'createdCount', 'updatedCount', 'skippedCount', 'chapterCount'],
    properties: {
      volumeId: { type: 'string' as const, minLength: 1 },
      createdCount: { type: 'number' as const, minimum: 0 },
      updatedCount: { type: 'number' as const, minimum: 0 },
      skippedCount: { type: 'number' as const, minimum: 0 },
      chapterCount: { type: 'number' as const, minimum: 0 },
    },
  };
  allowedModes: Array<'plan' | 'act'> = ['act'];
  riskLevel: 'high' = 'high';
  requiresApproval = true;
  sideEffects = ['upsert_volume', 'create_or_update_planned_chapters', 'replace_volume_outline_foreshadows', 'replace_chapter_outline_foreshadows'];

  constructor(private readonly prisma: PrismaService, private readonly cacheService?: NovelCacheService) {}

  async run(args: PersistOutlineInput, context: ToolContext) {
    if (context.mode !== 'act') throw new BadRequestException('persist_outline must run in act mode.');
    if (!context.approved) throw new BadRequestException('persist_outline requires explicit user approval.');
    if (!args.preview?.chapters?.length) throw new BadRequestException('persist_outline 需要 outline preview');
    if (args.validation && args.validation.valid !== true) {
      throw new BadRequestException('persist_outline received validation.valid=false before writing.');
    }
    const preview = args.preview;
    const characterCatalog = await this.loadCharacterCatalog(context.projectId);
    const safety = this.assertSafePreview(preview, characterCatalog, context);

    const result = await this.prisma.$transaction(async (tx) => {
      const narrativePlan = this.asInputJsonObject(preview.volume.narrativePlan);
      const volumeData = {
        title: preview.volume.title,
        synopsis: preview.volume.synopsis,
        objective: preview.volume.objective,
        chapterCount: safety.volumeChapterCount,
        ...(narrativePlan ? { narrativePlan } : {}),
      };
      const existingVolume = safety.writeScope === 'single_chapter'
        ? await this.findExistingVolume(tx, context.projectId, preview.volume.volumeNo)
        : undefined;
      if (safety.writeScope === 'single_chapter') {
        const existingChapterCount = this.positiveInt(existingVolume?.chapterCount);
        if (existingChapterCount && existingChapterCount !== safety.volumeChapterCount) {
          throw new BadRequestException(
            `persist_outline blocked: single chapter preview chapterCount ${safety.volumeChapterCount} does not match existing volume chapterCount ${existingChapterCount}.`,
          );
        }
      }
      const volume = existingVolume ?? await tx.volume.upsert({
        where: { projectId_volumeNo: { projectId: context.projectId, volumeNo: preview.volume.volumeNo } },
        update: volumeData,
        create: { projectId: context.projectId, volumeNo: preview.volume.volumeNo, ...volumeData },
      });

      const existingChapters = await tx.chapter.findMany({
        where: { projectId: context.projectId, volumeId: volume.id },
        orderBy: { chapterNo: 'asc' },
      });
      const existingByChapterNo = new Map(existingChapters.map((chapter) => [chapter.chapterNo, chapter]));
      const usesGlobalChapterNo = existingChapters.some((chapter) => chapter.chapterNo > safety.volumeChapterCount);
      const maxChapter = await tx.chapter.aggregate({
        where: { projectId: context.projectId },
        _max: { chapterNo: true },
      });
      let nextChapterNo = (maxChapter._max.chapterNo ?? 0) + 1;

      let createdCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;
      const persistedChapters: Array<{ id: string; chapterNo: number; volumeNo?: number | null; craftBrief?: unknown }> = [];
      for (const chapter of preview.chapters) {
        const existing = usesGlobalChapterNo
          ? existingChapters[chapter.chapterNo - 1]
          : existingByChapterNo.get(chapter.chapterNo);
        const craftBrief = this.asInputJsonObject(chapter.craftBrief);
        const data = {
          volumeId: volume.id,
          title: chapter.title,
          objective: chapter.objective,
          conflict: chapter.conflict,
          revealPoints: chapter.hook,
          outline: chapter.outline,
          expectedWordCount: chapter.expectedWordCount,
          ...(craftBrief ? { craftBrief } : {}),
        };
        if (!existing) {
          const saved = await tx.chapter.create({ data: { projectId: context.projectId, chapterNo: nextChapterNo++, ...data } });
          persistedChapters.push({ id: saved.id, chapterNo: saved.chapterNo, volumeNo: preview.volume.volumeNo, craftBrief: chapter.craftBrief });
          createdCount += 1;
        } else if (existing.status === 'planned') {
          const saved = await tx.chapter.update({ where: { id: existing.id }, data });
          persistedChapters.push({ id: saved.id, chapterNo: saved.chapterNo, volumeNo: preview.volume.volumeNo, craftBrief: chapter.craftBrief });
          updatedCount += 1;
        } else {
          // 已起草/已审阅章节不自动覆盖，避免 Agent 破坏用户确认过的正文和事实。
          skippedCount += 1;
        }
      }

      const volumeForeshadows = safety.writeScope === 'full_volume'
        ? await replaceVolumeOutlineForeshadowTracks(tx, {
          projectId: context.projectId,
          volumeId: volume.id,
          volumeNo: preview.volume.volumeNo,
          chapterCount: safety.volumeChapterCount,
          narrativePlan,
          chapterNoByLocalNo: await this.buildChapterNoByLocalNo(tx, context.projectId, volume.id, safety.volumeChapterCount),
        })
        : { deletedCount: 0, createdCount: 0 };
      const chapterForeshadows = await replaceChapterOutlineForeshadowTracks(tx, {
        projectId: context.projectId,
        chapters: persistedChapters,
      });

      return {
        volumeId: volume.id,
        createdCount,
        updatedCount,
        skippedCount,
        foreshadowTrackCreatedCount: volumeForeshadows.createdCount + chapterForeshadows.createdCount,
        foreshadowTrackDeletedCount: volumeForeshadows.deletedCount + chapterForeshadows.deletedCount,
      };
    });

    if (result.createdCount > 0 || result.updatedCount > 0 || result.foreshadowTrackCreatedCount > 0 || result.foreshadowTrackDeletedCount > 0) {
      await this.cacheService?.deleteProjectRecallResults(context.projectId);
    }

    return { ...result, chapterCount: preview.chapters.length, risks: preview.risks };
  }

  /** 写入前做一次确定性保护，防止重复编号或结构不完整的预览进入持久化。 */
  private assertSafePreview(preview: PersistOutlinePreview, characterCatalog: CharacterCatalog, context: ToolContext): PersistOutlineSafety {
    const chapterNos = preview.chapters.map((chapter) => Number(chapter.chapterNo));
    if (!Number.isFinite(Number(preview.volume.volumeNo)) || Number(preview.volume.volumeNo) <= 0) throw new BadRequestException('卷号必须是正数');
    const volumeChapterCount = this.positiveInt(preview.volume.chapterCount);
    if (!volumeChapterCount) throw new BadRequestException('volume.chapterCount must be a positive integer.');
    if (chapterNos.some((chapterNo) => !Number.isFinite(chapterNo) || chapterNo <= 0)) throw new BadRequestException('章节编号必须是正数');
    const duplicated = chapterNos.filter((chapterNo, index) => chapterNos.indexOf(chapterNo) !== index);
    if (duplicated.length) throw new BadRequestException(`章节编号重复，已阻止写入：${[...new Set(duplicated)].join(', ')}`);
    const outOfRange = chapterNos.filter((chapterNo) => chapterNo > volumeChapterCount);
    if (outOfRange.length) throw new BadRequestException(`persist_outline blocked: chapterNo exceeds volume.chapterCount: ${[...new Set(outOfRange)].join(', ')}.`);

    const isFullVolumePreview = preview.chapters.length === volumeChapterCount;
    const isSingleChapterPreview = this.isSingleChapterPreview(preview, context);
    if (preview.chapters.length > volumeChapterCount) {
      throw new BadRequestException('persist_outline blocked: preview chapter count exceeds volume.chapterCount.');
    }
    if (isFullVolumePreview) {
      const missingChapterNos = Array.from({ length: volumeChapterCount }, (_, index) => index + 1)
        .filter((chapterNo) => !chapterNos.includes(chapterNo));
      if (missingChapterNos.length) {
        throw new BadRequestException(`persist_outline blocked: full outline preview has missing chapterNos: ${missingChapterNos.join(', ')}.`);
      }
    } else if (!isSingleChapterPreview) {
      throw new BadRequestException(
        'persist_outline blocked: partial chapter previews must come from generate_chapter_outline_preview with a matching top-level chapter; incomplete full-volume previews are not writable.',
      );
    }

    try {
      const narrativePlan = assertVolumeNarrativePlan(preview.volume.narrativePlan, {
        chapterCount: volumeChapterCount,
        existingCharacterNames: characterCatalog.existingCharacterNames,
        existingCharacterAliases: characterCatalog.existingCharacterAliases,
        label: 'volume.narrativePlan',
      });
      const characterPlan = narrativePlan.characterPlan as VolumeCharacterPlan;
      this.assertChapterCharacterExecutions(preview, characterPlan, characterCatalog);
    } catch (error) {
      throw new BadRequestException(`persist_outline blocked by narrative planning validation: ${this.errorMessage(error)}`);
    }
    return { volumeChapterCount, writeScope: isFullVolumePreview ? 'full_volume' : 'single_chapter' };
  }

  private assertChapterCharacterExecutions(preview: OutlinePreviewOutput, characterPlan: VolumeCharacterPlan, characterCatalog: CharacterCatalog): void {
    const volumeCandidateNames = characterPlan.newCharacterCandidates.map((candidate) => candidate.name);
    for (const chapter of preview.chapters) {
      const craftBrief = this.asRecord(chapter.craftBrief);
      assertCompleteChapterCraftBrief(craftBrief, { label: `persist_outline chapter ${chapter.chapterNo}.craftBrief` });
      assertChapterCharacterExecution(craftBrief.characterExecution, {
        existingCharacterNames: characterCatalog.existingCharacterNames,
        existingCharacterAliases: characterCatalog.existingCharacterAliases,
        volumeCandidateNames,
        sceneBeats: this.asRecordArray(craftBrief.sceneBeats).map((sceneBeat) => ({
          sceneArcId: this.text(sceneBeat.sceneArcId),
          participants: this.stringArray(sceneBeat.participants),
        })),
        actionBeatCount: this.stringArray(craftBrief.actionBeats).length,
        label: `chapter ${chapter.chapterNo}.craftBrief.characterExecution`,
      });
    }
  }

  private async loadCharacterCatalog(projectId: string): Promise<CharacterCatalog> {
    const characterModel = (this.prisma as unknown as {
      character?: { findMany?: (args: unknown) => Promise<Array<{ name: string; alias?: unknown }>> };
    }).character;
    if (!characterModel?.findMany) return { existingCharacterNames: [], existingCharacterAliases: {} };

    const characters = await characterModel.findMany({
      where: { projectId },
      select: { name: true, alias: true },
    });
    const existingCharacterAliases: Record<string, string[]> = {};
    for (const character of characters) {
      const aliases = Array.isArray(character.alias)
        ? character.alias.filter((alias): alias is string => typeof alias === 'string' && alias.trim().length > 0)
        : [];
      if (aliases.length) existingCharacterAliases[character.name] = aliases;
    }
    return {
      existingCharacterNames: characters.map((character) => character.name).filter(Boolean),
      existingCharacterAliases,
    };
  }

  private async findExistingVolume(
    client: unknown,
    projectId: string,
    volumeNo: number,
  ): Promise<{ id: string; chapterCount?: number | null } | undefined> {
    const volumeClient = (client as {
      volume?: {
        findUnique?: (args: unknown) => Promise<{ id: string; chapterCount?: number | null } | null>;
      };
    })?.volume;
    return (await volumeClient?.findUnique?.({
      where: { projectId_volumeNo: { projectId, volumeNo } },
      select: { id: true, chapterCount: true },
    })) ?? undefined;
  }

  private async buildChapterNoByLocalNo(
    client: unknown,
    projectId: string,
    volumeId: string,
    chapterCount: number,
  ): Promise<Record<number, number> | undefined> {
    const chapterClient = (client as { chapter?: { findMany?: (args: unknown) => Promise<Array<{ chapterNo: number }>> } })?.chapter;
    const rows = await chapterClient?.findMany?.({
      where: { projectId, volumeId },
      orderBy: { chapterNo: 'asc' },
      select: { chapterNo: true },
    });
    if (!rows?.length) return undefined;
    const map: Record<number, number> = {};
    rows.slice(0, chapterCount).forEach((chapter, index) => {
      if (Number.isInteger(chapter.chapterNo) && chapter.chapterNo > 0) map[index + 1] = chapter.chapterNo;
    });
    return Object.keys(map).length ? map : undefined;
  }

  private asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  }

  private asRecordArray(value: unknown): Array<Record<string, unknown>> {
    return Array.isArray(value)
      ? value.map((item) => this.asRecord(item)).filter((item) => Object.keys(item).length > 0)
      : [];
  }

  private stringArray(value: unknown): string[] {
    return Array.isArray(value)
      ? value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)
      : [];
  }

  private positiveInt(value: unknown): number | undefined {
    const numeric = Number(value);
    return Number.isInteger(numeric) && numeric > 0 ? numeric : undefined;
  }

  private isSingleChapterPreview(preview: PersistOutlinePreview, context: ToolContext): boolean {
    if (preview.chapters.length !== 1) return false;
    const topLevelChapter = this.asRecord(preview.chapter);
    const chapter = preview.chapters[0];
    if (!Object.keys(topLevelChapter).length) return this.matchesPreviousSingleChapterPreviewOutput(preview, context);
    return this.sameJsonValue(
      { ...topLevelChapter, volumeNo: topLevelChapter.volumeNo ?? preview.volume.volumeNo },
      { ...chapter, volumeNo: chapter.volumeNo ?? preview.volume.volumeNo },
    );
  }

  private matchesPreviousSingleChapterPreviewOutput(preview: PersistOutlinePreview, context: ToolContext): boolean {
    for (const [stepNoText, output] of Object.entries(context.outputs ?? {})) {
      const stepNo = Number(stepNoText);
      if (context.stepTools?.[stepNo] !== 'generate_chapter_outline_preview') continue;
      const record = this.asRecord(output);
      const outputChapters = Array.isArray(record.chapters) ? record.chapters : [];
      if (outputChapters.length !== 1) continue;
      if (!this.sameJsonValue(
        { ...this.asRecord(record.chapter), volumeNo: this.asRecord(record.chapter).volumeNo ?? this.asRecord(record.volume).volumeNo },
        { ...this.asRecord(outputChapters[0]), volumeNo: this.asRecord(outputChapters[0]).volumeNo ?? this.asRecord(record.volume).volumeNo },
      )) continue;
      if (!this.sameJsonValue(preview.volume, record.volume)) continue;
      if (!this.sameJsonValue(preview.chapters, outputChapters)) continue;
      return true;
    }
    return false;
  }

  private sameJsonValue(left: unknown, right: unknown): boolean {
    if (left === right) return true;
    if (Array.isArray(left) || Array.isArray(right)) {
      if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
      return left.every((item, index) => this.sameJsonValue(item, right[index]));
    }
    if (!left || typeof left !== 'object' || !right || typeof right !== 'object') return false;
    const leftRecord = this.asRecord(left);
    const rightRecord = this.asRecord(right);
    const leftKeys = Object.keys(leftRecord).sort();
    const rightKeys = Object.keys(rightRecord).sort();
    if (leftKeys.length !== rightKeys.length) return false;
    return leftKeys.every((key, index) => key === rightKeys[index] && this.sameJsonValue(leftRecord[key], rightRecord[key]));
  }

  private text(value: unknown): string {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return '';
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private asInputJsonObject(value: unknown): Prisma.InputJsonObject | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const record = value as Record<string, unknown>;
    return Object.keys(record).length ? record as Prisma.InputJsonObject : undefined;
  }
}
