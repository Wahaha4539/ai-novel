import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NovelCacheService } from '../../../common/cache/novel-cache.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import { assertChapterMicroBeats, assertCompleteChapterCraftBrief } from './chapter-craft-brief-contracts';
import type { ValidateChapterMicrobeatsOutput } from './validate-chapter-microbeats.tool';

export interface PersistChapterMicrobeatsInput {
  validation: ValidateChapterMicrobeatsOutput;
  chapterId?: string;
  chapterNo?: number;
  allowDrafted?: boolean;
}

export interface PersistChapterMicrobeatsOutput {
  updatedCount: number;
  skippedCount: number;
  updatedChapter?: { id: string; chapterNo: number; title: string | null; status: string };
  skippedChapter?: { id: string; chapterNo: number; title: string | null; status: string; reason: string };
  audit: {
    action: 'updated' | 'skipped_status';
    reason: string;
    sourceStep: 'persist_chapter_microbeats';
    chapterId: string;
    chapterNo: number;
    planningOnly: true;
  };
  approval: {
    required: true;
    approved: boolean;
    mode: string;
    allowDrafted: boolean;
  };
  persistedAt: string;
  sourceTrace: Record<string, unknown>;
}

type ChapterRow = {
  id: string;
  chapterNo: number;
  title: string | null;
  status: string;
  craftBrief: Prisma.JsonValue | null;
};

@Injectable()
export class PersistChapterMicrobeatsTool implements BaseTool<PersistChapterMicrobeatsInput, PersistChapterMicrobeatsOutput> {
  name = 'persist_chapter_microbeats';
  description = 'Persist approved microBeats into Chapter.craftBrief planning fields without changing chapter prose.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    required: ['validation'],
    properties: {
      validation: { type: 'object' as const },
      chapterId: { type: 'string' as const },
      chapterNo: { type: 'number' as const, minimum: 1, integer: true },
      allowDrafted: { type: 'boolean' as const },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['updatedCount', 'skippedCount', 'audit', 'approval', 'persistedAt', 'sourceTrace'],
    properties: {
      updatedCount: { type: 'number' as const, minimum: 0 },
      skippedCount: { type: 'number' as const, minimum: 0 },
      updatedChapter: { type: 'object' as const },
      skippedChapter: { type: 'object' as const },
      audit: { type: 'object' as const },
      approval: { type: 'object' as const },
      persistedAt: { type: 'string' as const },
      sourceTrace: { type: 'object' as const },
    },
  };
  allowedModes: Array<'act'> = ['act'];
  riskLevel: 'high' = 'high';
  requiresApproval = true;
  sideEffects = ['update_chapter_craft_brief_microbeats', 'invalidate_chapter_context_cache', 'invalidate_project_recall_cache'];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Persist Chapter MicroBeats',
    description: 'After user approval, writes validated microBeats into one Chapter.craftBrief. This is a planning-only update and never modifies chapter prose.',
    whenToUse: [
      'validate_chapter_microbeats has passed and the user approved saving microBeats.',
      'The target chapter is identified by a real chapterId or structured chapterNo.',
    ],
    whenNotToUse: [
      'Do not use in plan mode or without explicit approval.',
      'Do not use without validate_chapter_microbeats output.',
      'Do not use to modify chapter drafts or generated prose.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      validation: { source: 'previous_step', resolverTool: 'validate_chapter_microbeats', description: 'Validation output containing final accepted microBeats.' },
      chapterId: { source: 'resolver', description: 'Real Chapter.id from resolve_chapter when available.' },
      chapterNo: { source: 'resolver', description: 'Structured chapter number. If omitted, preview sourceTrace.chapterNo may be used.' },
      allowDrafted: { source: 'user_message', description: 'Default false. Only set true after explicit approval to update planning fields on drafted/non-planned chapters.' },
    },
    examples: [
      {
        user: '保存这版第 3 章情节点。',
        plan: [
          { tool: 'validate_chapter_microbeats', args: { preview: '{{steps.generate_chapter_microbeat_preview.output}}' } },
          { tool: 'persist_chapter_microbeats', args: { validation: '{{steps.validate_chapter_microbeats.output}}', chapterNo: 3 } },
        ],
      },
    ],
    preconditions: ['context.mode must be act', 'context.approved must be true', 'validation.valid must be true'],
    postconditions: ['Writes only Chapter.craftBrief.microBeats/materialRefs/sourceTrace under context.projectId', 'ChapterDraft prose is never changed'],
    failureHints: [
      { code: 'APPROVAL_REQUIRED', meaning: 'Tool was called outside act mode or without approval.', suggestedRepair: 'Ask for approval and rerun in act mode.' },
      { code: 'VALIDATION_REQUIRED', meaning: 'validate_chapter_microbeats did not pass or is missing.', suggestedRepair: 'Regenerate or revalidate microBeats before persistence.' },
      { code: 'MISSING_CRAFT_BRIEF', meaning: 'Target Chapter has no complete craftBrief to extend.', suggestedRepair: 'Generate or persist Chapter.craftBrief first.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'chapterId'],
      allowedSources: ['projectId from ToolContext only', 'chapterId from resolve_chapter', 'chapterNo from structured args or preview sourceTrace'],
    },
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly cacheService: NovelCacheService,
  ) {}

  async run(args: PersistChapterMicrobeatsInput, context: ToolContext): Promise<PersistChapterMicrobeatsOutput> {
    this.assertExecutableInput(args, context);
    const validation = this.validateValidation(args.validation);
    const chapter = await this.loadTargetChapter(args, validation, context);
    const persistedAt = new Date().toISOString();
    const sourceTrace = this.sourceTrace(validation, context, persistedAt);

    if (chapter.status !== 'planned' && args.allowDrafted !== true) {
      return {
        updatedCount: 0,
        skippedCount: 1,
        skippedChapter: {
          id: chapter.id,
          chapterNo: chapter.chapterNo,
          title: chapter.title,
          status: chapter.status,
          reason: `Chapter status ${chapter.status} is not planned; skipped by default and prose was not changed.`,
        },
        audit: {
          action: 'skipped_status',
          reason: `Chapter status ${chapter.status} is not planned; skipped by default.`,
          sourceStep: 'persist_chapter_microbeats',
          chapterId: chapter.id,
          chapterNo: chapter.chapterNo,
          planningOnly: true,
        },
        approval: {
          required: true,
          approved: context.approved,
          mode: context.mode,
          allowDrafted: false,
        },
        persistedAt,
        sourceTrace,
      };
    }

    const nextCraftBrief = this.mergeCraftBrief(chapter, validation, sourceTrace);
    const updated = await this.prisma.chapter.update({
      where: { id: chapter.id },
      data: { craftBrief: toInputJsonValue(nextCraftBrief) },
      select: { id: true, chapterNo: true, title: true, status: true },
    });
    await this.cacheService.deleteChapterContext(context.projectId, chapter.id);
    await this.cacheService.deleteProjectRecallResults(context.projectId);

    return {
      updatedCount: 1,
      skippedCount: 0,
      updatedChapter: updated,
      audit: {
        action: 'updated',
        reason: chapter.status === 'planned'
          ? 'Approved microBeats written to Chapter.craftBrief planning fields.'
          : 'Approved planning-only microBeat update written to non-planned chapter; prose was not changed.',
        sourceStep: 'persist_chapter_microbeats',
        chapterId: chapter.id,
        chapterNo: chapter.chapterNo,
        planningOnly: true,
      },
      approval: {
        required: true,
        approved: context.approved,
        mode: context.mode,
        allowDrafted: args.allowDrafted === true,
      },
      persistedAt,
      sourceTrace,
    };
  }

  private assertExecutableInput(args: PersistChapterMicrobeatsInput, context: ToolContext): void {
    if (context.mode !== 'act') throw new Error('persist_chapter_microbeats can only run in Agent act mode.');
    if (!context.approved) throw new Error('persist_chapter_microbeats requires explicit user approval.');
    if (!args.validation) throw new Error('persist_chapter_microbeats requires validate_chapter_microbeats output.');
  }

  private validateValidation(validation: ValidateChapterMicrobeatsOutput): ValidateChapterMicrobeatsOutput {
    const record = this.requiredRecord(validation, 'validation') as unknown as ValidateChapterMicrobeatsOutput;
    if (record.valid !== true) throw new Error('validation.valid must be true before persist_chapter_microbeats.');
    if (!record.writeGate?.requiresApprovalBeforePersist) throw new Error('validation.writeGate.requiresApprovalBeforePersist must be true.');
    if (!record.writeGate?.readyToPersist) throw new Error('validation.writeGate.readyToPersist must be true.');
    assertChapterMicroBeats(record.microBeats, {
      label: 'persist_chapter_microbeats.validation.microBeats',
      required: true,
      minItems: 1,
      requireStateDelta: true,
    });
    if (!Array.isArray(record.materialRefs)) throw new Error('validation.materialRefs must be an array.');
    const sourceTrace = this.requiredRecord(record.sourceTrace, 'validation.sourceTrace');
    if (sourceTrace.originTool !== 'validate_chapter_microbeats') {
      throw new Error('validation.sourceTrace.originTool must be validate_chapter_microbeats.');
    }
    return record;
  }

  private async loadTargetChapter(args: PersistChapterMicrobeatsInput, validation: ValidateChapterMicrobeatsOutput, context: ToolContext): Promise<ChapterRow> {
    if (args.chapterId) {
      const chapter = await this.prisma.chapter.findFirst({
        where: { id: args.chapterId, projectId: context.projectId },
        select: { id: true, chapterNo: true, title: true, status: true, craftBrief: true },
      });
      if (!chapter) throw new Error(`Chapter not found in project: ${args.chapterId}`);
      return chapter;
    }

    const chapterNo = this.targetChapterNo(args.chapterNo, validation);
    const chapter = await this.prisma.chapter.findFirst({
      where: { projectId: context.projectId, chapterNo },
      select: { id: true, chapterNo: true, title: true, status: true, craftBrief: true },
    });
    if (!chapter) throw new Error(`Chapter not found in project by chapterNo: ${chapterNo}`);
    return chapter;
  }

  private targetChapterNo(value: unknown, validation: ValidateChapterMicrobeatsOutput): number {
    if (value !== undefined && value !== null) return this.positiveInt(value, 'chapterNo');
    const sourceTrace = this.requiredRecord(validation.sourceTrace, 'validation.sourceTrace');
    const previewSourceTrace = this.record(sourceTrace.previewSourceTrace);
    return this.positiveInt(previewSourceTrace?.chapterNo, 'validation.sourceTrace.previewSourceTrace.chapterNo');
  }

  private mergeCraftBrief(chapter: ChapterRow, validation: ValidateChapterMicrobeatsOutput, sourceTrace: Record<string, unknown>): Record<string, unknown> {
    const current = this.requiredRecord(chapter.craftBrief, 'chapter.craftBrief');
    assertCompleteChapterCraftBrief(current, { label: `Chapter ${chapter.chapterNo}` });
    const next = {
      ...current,
      microBeats: validation.microBeats,
      materialRefs: validation.materialRefs.length ? validation.materialRefs : current.materialRefs,
      microBeatSourceTrace: sourceTrace,
    };
    assertCompleteChapterCraftBrief(next, { label: `Chapter ${chapter.chapterNo}` });
    return next;
  }

  private sourceTrace(validation: ValidateChapterMicrobeatsOutput, context: ToolContext, persistedAt: string): Record<string, unknown> {
    return {
      sourceType: 'chapter_microbeats_persist',
      originTool: 'persist_chapter_microbeats',
      agentRunId: context.agentRunId,
      persistedAt,
      validationSourceTrace: validation.sourceTrace,
      materialRefs: validation.materialRefs,
      beatCount: validation.microBeats.length,
      validation: {
        regenerated: validation.regenerated,
        attempts: validation.attempts,
        issues: validation.issues,
        risks: validation.risks,
        beatReviews: validation.beatReviews,
      },
    };
  }

  private requiredRecord(value: unknown, path: string): Record<string, unknown> {
    const record = this.record(value);
    if (!record) throw new Error(`${path} must be an object.`);
    return record;
  }

  private record(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  }

  private positiveInt(value: unknown, path: string): number {
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric < 1) throw new Error(`${path} must be a positive integer.`);
    return numeric;
  }
}

function toInputJsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}
