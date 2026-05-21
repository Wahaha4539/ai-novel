import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NovelCacheService } from '../../../common/cache/novel-cache.service';
import { StructuredLogger } from '../../../common/logging/structured-logger';
import { PrismaService } from '../../../prisma/prisma.service';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import { recordToolLlmUsage } from './import-preview-llm-usage';
import { normalizeWithLlmRepair } from './structured-output-repair';

interface GenerateChapterCraftBriefPreviewInput {
  context?: Record<string, unknown>;
  instruction?: string;
  volumeId?: string;
  chapterId?: string;
  chapterNo?: number;
  chapterNos?: number[];
  onlyMissing?: boolean;
  includeDrafted?: boolean;
  limit?: number;
}

export interface ChapterCraftBrief {
  visibleGoal: string;
  hiddenEmotion: string;
  coreConflict: string;
  mainlineTask: string;
  subplotTasks: string[];
  storyUnit: ChapterStoryUnit;
  actionBeats: string[];
  sceneBeats: ChapterSceneBeat[];
  concreteClues: Array<{
    name: string;
    sensoryDetail?: string;
    laterUse?: string;
  }>;
  dialogueSubtext: string;
  characterShift: string;
  irreversibleConsequence: string;
  progressTypes: string[];
  entryState: string;
  exitState: string;
  openLoops: string[];
  closedLoops: string[];
  handoffToNextChapter: string;
  continuityState: ChapterContinuityState;
  microBeats?: ChapterMicroBeat[];
  materialRefs?: Array<{
    storyMaterialId: string;
    materialType?: string;
    role?: string;
    usage?: string;
    sourceTrace?: unknown;
  }>;
}

export interface ChapterMicroBeat {
  beatNo: number;
  participants: string[];
  visibleAction: string;
  obstacle: string;
  immediateResult: string;
  stateDelta: {
    information?: string[];
    relationship?: string[];
    resource?: string[];
    risk?: string[];
    position?: string[];
  };
  proseFunction: 'action' | 'dialogue' | 'reveal' | 'payoff' | 'transition' | 'hook';
}

export interface ChapterStoryUnit {
  unitId: string;
  title: string;
  chapterRange: { start: number; end: number };
  chapterRole: string;
  localGoal: string;
  localConflict: string;
  serviceFunctions: string[];
  mainlineContribution: string;
  characterContribution: string;
  relationshipContribution: string;
  worldOrThemeContribution: string;
  unitPayoff: string;
  stateChangeAfterUnit: string;
}

export interface ChapterSceneBeat {
  sceneArcId: string;
  scenePart: string;
  continuesFromChapterNo?: number | null;
  continuesToChapterNo?: number | null;
  location: string;
  participants: string[];
  localGoal: string;
  visibleAction: string;
  obstacle: string;
  turningPoint: string;
  partResult: string;
  sensoryAnchor: string;
}

export interface ChapterContinuityState {
  characterPositions?: string[];
  activeThreats?: string[];
  ownedClues?: string[];
  relationshipChanges?: string[];
  nextImmediatePressure: string;
}

export interface ChapterCraftBriefSourceTrace {
  sourceKind: 'chapter_craft_brief';
  originTool: 'generate_chapter_craft_brief_preview';
  agentRunId: string;
  candidateIndex: number;
  instruction: string;
  chapterNo: number;
  contextSources: Array<{ sourceType: string; sourceId?: string; title?: string }>;
}

export interface ChapterCraftBriefCandidate {
  candidateId: string;
  chapterId: string;
  chapterNo: number;
  title: string;
  status: string;
  hasExistingCraftBrief: boolean;
  proposedFields: {
    objective?: string;
    conflict?: string;
    outline?: string;
    craftBrief: ChapterCraftBrief;
  };
  risks: string[];
  sourceTrace: ChapterCraftBriefSourceTrace;
}

export interface GenerateChapterCraftBriefPreviewOutput {
  candidates: ChapterCraftBriefCandidate[];
  assumptions: string[];
  risks: string[];
  writePlan: {
    mode: 'preview_only';
    target: 'Chapter.craftBrief';
    requiresValidation: true;
    requiresApprovalBeforePersist: true;
  };
}

interface ValidateChapterCraftBriefInput {
  preview?: GenerateChapterCraftBriefPreviewOutput;
  taskContext?: Record<string, unknown>;
}

export interface ValidateChapterCraftBriefOutput {
  valid: boolean;
  accepted: Array<{
    candidateId: string;
    chapterId: string;
    chapterNo: number;
    title: string;
    status: string;
    action: 'update' | 'skip_by_default';
    sourceTrace: ChapterCraftBriefSourceTrace;
  }>;
  rejected: Array<{
    candidateId: string;
    chapterNo?: number;
    title: string;
    reasons: string[];
  }>;
  warnings: string[];
  writePreview: {
    target: 'Chapter.craftBrief';
    requiresApprovalBeforePersist: true;
    chapters: Array<{
      candidateId: string;
      chapterId: string;
      chapterNo: number;
      title: string;
      status: string;
      action: 'update' | 'skip_by_default';
      reason?: string;
      proposedFields: ChapterCraftBriefCandidate['proposedFields'];
      sourceTrace: ChapterCraftBriefSourceTrace;
    }>;
  };
}

interface PersistChapterCraftBriefInput {
  preview?: GenerateChapterCraftBriefPreviewOutput;
  validation?: ValidateChapterCraftBriefOutput;
  selectedCandidateIds?: string[];
  chapterNos?: number[];
  allowDrafted?: boolean;
  syncChapterFields?: boolean;
}

export interface PersistChapterCraftBriefOutput {
  updatedCount: number;
  skippedCount: number;
  updatedChapters: Array<{ id: string; chapterNo: number; title: string | null; status: string }>;
  skippedChapters: Array<{ candidateId: string; chapterId: string; chapterNo: number; title: string; status: string; reason: string }>;
  perChapterAudit: Array<{
    candidateId: string;
    chapterId: string;
    chapterNo: number;
    title: string;
    action: 'updated' | 'skipped_status' | 'skipped_unselected';
    reason: string;
    sourceStep: 'persist_chapter_craft_brief';
  }>;
  approval: { required: true; approved: boolean; mode: string; allowDrafted: boolean; syncChapterFields: boolean };
  persistedAt: string;
  approvalMessage: string;
}

type ChapterTarget = {
  id: string;
  volumeId: string | null;
  chapterNo: number;
  title: string | null;
  objective: string | null;
  conflict: string | null;
  outline: string | null;
  status: string;
  craftBrief?: Prisma.JsonValue | null;
};

const CHAPTER_CRAFT_BRIEF_SOURCE_KIND = 'chapter_craft_brief' as const;
const CHAPTER_CRAFT_BRIEF_ORIGIN_TOOL = 'generate_chapter_craft_brief_preview' as const;
const CHAPTER_CRAFT_BRIEF_LLM_TIMEOUT_MS = DEFAULT_LLM_TIMEOUT_MS;
const CHAPTER_CRAFT_BRIEF_REPAIR_TIMEOUT_MS = DEFAULT_LLM_TIMEOUT_MS;
const CHAPTER_CRAFT_BRIEF_MAX_TARGETS = 80;

@Injectable()
export class GenerateChapterCraftBriefPreviewTool implements BaseTool<GenerateChapterCraftBriefPreviewInput, GenerateChapterCraftBriefPreviewOutput> {
  private readonly logger = new StructuredLogger(GenerateChapterCraftBriefPreviewTool.name);
  name = 'generate_chapter_craft_brief_preview';
  description = 'Generate Chapter.craftBrief execution-card previews for one or more chapters without writing to the database.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      context: { type: 'object' as const },
      instruction: { type: 'string' as const },
      volumeId: { type: 'string' as const },
      chapterId: { type: 'string' as const },
      chapterNo: { type: 'number' as const, minimum: 1, integer: true },
      chapterNos: { type: 'array' as const, items: { type: 'number' as const, minimum: 1, integer: true } },
      onlyMissing: { type: 'boolean' as const },
      includeDrafted: { type: 'boolean' as const },
      limit: { type: 'number' as const, minimum: 1, maximum: CHAPTER_CRAFT_BRIEF_MAX_TARGETS, integer: true },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['candidates', 'assumptions', 'risks', 'writePlan'],
    properties: {
      candidates: { type: 'array' as const },
      assumptions: { type: 'array' as const, items: { type: 'string' as const } },
      risks: { type: 'array' as const, items: { type: 'string' as const } },
      writePlan: { type: 'object' as const },
    },
  };
  allowedModes: Array<'plan' | 'act'> = ['plan', 'act'];
  riskLevel: 'low' = 'low';
  requiresApproval = false;
  sideEffects: string[] = [];
  executionTimeoutMs = CHAPTER_CRAFT_BRIEF_LLM_TIMEOUT_MS + CHAPTER_CRAFT_BRIEF_REPAIR_TIMEOUT_MS + 60_000;
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Generate Chapter Craft Brief Preview',
    description: 'Create chapter-level progress/execution-card previews for Chapter.craftBrief. This tool is read-only and never writes Chapter rows.',
    whenToUse: [
      'The user asks for a chapter progress card, execution card, craftBrief, action chain, clues, dialogue subtext, or irreversible consequence.',
      'The user asks to refine the current chapter outline into a chapter-level execution card.',
      'The user asks to fill missing Chapter.craftBrief fields for one chapter or planned chapters in a volume.',
    ],
    whenNotToUse: [
      'The user asks to write or continue chapter prose; use write_chapter or write_chapter_series.',
      'The user asks to split a chapter into scenes or SceneCards; use generate_scene_cards_preview.',
      'The user asks for a whole-volume or 60-chapter outline; use generate_volume_outline_preview plus generate_chapter_outline_preview.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      context: { source: 'previous_step', description: 'Chapter/project context from collect_chapter_context or collect_task_context.' },
      instruction: { source: 'user_message', description: 'User request, including desired emphasis such as action chain, clues, subtext, or consequence.' },
      chapterId: { source: 'resolver', description: 'Real chapterId from resolve_chapter or context.session.currentChapterId; do not invent it.' },
      chapterNo: { source: 'user_message', description: 'Use when the user says "chapter 3"; the tool resolves it to a real Chapter row.' },
      volumeId: { source: 'resolver', description: 'Use only for bulk planned-chapter craftBrief fill within a real volume.' },
      onlyMissing: { source: 'literal', description: 'Set true when the user asks to fill missing craftBriefs only.' },
    },
    examples: [
      {
        user: 'Give chapter 3 a progress card.',
        plan: [
          { tool: 'resolve_chapter', args: { chapterRef: 'chapter 3' } },
          { tool: 'collect_chapter_context', args: { chapterId: '{{steps.resolve_chapter.output.chapterId}}' } },
          { tool: 'generate_chapter_craft_brief_preview', args: { chapterId: '{{steps.resolve_chapter.output.chapterId}}', context: '{{steps.collect_chapter_context.output}}', instruction: '{{context.userMessage}}' } },
          { tool: 'validate_chapter_craft_brief', args: { preview: '{{steps.generate_chapter_craft_brief_preview.output}}' } },
        ],
      },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'chapterId', 'volumeId'],
      allowedSources: ['projectId from ToolContext only', 'chapterId from resolve_chapter/context/DB lookup by chapterNo', 'volumeId from resolver or DB context'],
    },
  };

  constructor(private readonly llm: LlmGatewayService, private readonly prisma: PrismaService) {}

  async run(args: GenerateChapterCraftBriefPreviewInput, context: ToolContext): Promise<GenerateChapterCraftBriefPreviewOutput> {
    await context.updateProgress?.({
      phase: 'preparing_context',
      phaseMessage: 'Preparing chapter craft brief targets',
      progressCurrent: 0,
      progressTotal: 1,
    });
    const instruction = text(args.instruction, 'Create a chapter craft brief.');
    const targetResult = await resolveChapterTargets(this.prisma, context, args);
    const targets = targetResult.targets;
    if (!targets.length) throw new BadRequestException('generate_chapter_craft_brief_preview requires at least one target chapter.');

    await context.updateProgress?.({
      phase: 'calling_llm',
      phaseMessage: targets.length === 1 ? `Generating craft brief for chapter ${targets[0].chapterNo}` : `Generating craft briefs for ${targets.length} chapters`,
      progressCurrent: 0,
      progressTotal: targets.length,
      timeoutMs: CHAPTER_CRAFT_BRIEF_LLM_TIMEOUT_MS,
    });
    const response = await this.llm.chatJson<Partial<GenerateChapterCraftBriefPreviewOutput> & { chapters?: unknown; chapter?: unknown }>(
      [
        {
          role: 'system',
          content: [
            'You are the AI Novel chapter craft-brief planning agent. Return JSON only, no Markdown.',
            'Generate chapter-level execution cards, not prose and not scene cards.',
            'A chapter is a reading beat, not necessarily a scene boundary. A scene may continue across chapters if sceneArcId and handoff fields preserve continuity.',
            'Each candidate must include chapterNo, title, proposedFields.objective, proposedFields.conflict, proposedFields.outline, and proposedFields.craftBrief.',
            'craftBrief must include visibleGoal, hiddenEmotion, coreConflict, mainlineTask, subplotTasks, storyUnit, actionBeats, sceneBeats, concreteClues, dialogueSubtext, characterShift, irreversibleConsequence, progressTypes, entryState, exitState, openLoops, closedLoops, handoffToNextChapter, and continuityState.',
            'storyUnit ties this chapter into a 3-5 chapter unit story. It must include unitId, title, chapterRange, chapterRole, localGoal, localConflict, serviceFunctions, mainlineContribution, characterContribution, relationshipContribution, worldOrThemeContribution, unitPayoff, and stateChangeAfterUnit.',
            'storyUnit.serviceFunctions must contain at least 3 concrete functions such as mainline, protagonist_arc, supporting_character, relationship_shift, worldbuilding, theme, antagonist_pressure, foreshadow, emotional_pacing, or resource_cost.',
            'sceneBeats must contain at least 3 concrete scene segments with sceneArcId, scenePart, location, participants, localGoal, visibleAction, obstacle, turningPoint, partResult, and sensoryAnchor. Use continuesFromChapterNo / continuesToChapterNo for cross-chapter scenes.',
            'actionBeats must contain at least 3 concrete actions. concreteClues must contain at least 1 tangible clue or prop with sensory detail and later use.',
            'irreversibleConsequence must name the concrete fact, relationship, resource, status, rule, or danger that changes by the end of the chapter.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: `Instruction: ${instruction}
Targets:
${JSON.stringify(targets.map(compactChapterTarget), null, 2)}
Project/chapter context:
${JSON.stringify(args.context ?? {}, null, 2).slice(0, 24000)}`,
        },
      ],
      {
        appStep: 'planner',
        maxTokens: Math.min(12000, targets.length * 1250 + 1800),
        timeoutMs: CHAPTER_CRAFT_BRIEF_LLM_TIMEOUT_MS,
        retries: 0,
      },
    );
    recordToolLlmUsage(context, 'planner', response.result);
    await context.updateProgress?.({
      phase: 'validating',
      phaseMessage: 'Normalizing chapter craft brief preview',
      progressCurrent: targets.length,
      progressTotal: targets.length,
    });
    return normalizeWithLlmRepair({
      toolName: this.name,
      loggerEventPrefix: 'chapter_craft_brief_preview',
      llm: this.llm,
      context,
      data: response.data,
      normalize: (data) => this.normalize(
        data as Partial<GenerateChapterCraftBriefPreviewOutput> & { chapters?: unknown; chapter?: unknown },
        args,
        context,
        targets,
        instruction,
        targetResult.risks,
      ),
      shouldRepair: ({ error, data }) => this.shouldRepairCraftBriefOutput(data, error, targets),
      buildRepairMessages: ({ invalidOutput, validationError }) =>
        this.buildRepairMessages(invalidOutput, validationError, args, targets, instruction),
      progress: {
        phaseMessage: 'Repairing chapter craft brief preview structure',
        timeoutMs: CHAPTER_CRAFT_BRIEF_REPAIR_TIMEOUT_MS,
      },
      llmOptions: {
        appStep: 'planner',
        maxTokens: Math.min(12000, targets.length * 1250 + 1800),
        timeoutMs: CHAPTER_CRAFT_BRIEF_REPAIR_TIMEOUT_MS,
        temperature: 0.1,
      },
      maxRepairAttempts: 1,
      initialModel: response.result.model,
      logger: this.logger,
    });
  }

  private shouldRepairCraftBriefOutput(data: unknown, error: unknown, targets: ChapterTarget[]): boolean {
    const message = errorMessage(error);
    if (!this.hasExactTargetCandidateSet(data, targets)) return false;
    if (/returned candidates \d+\/\d+|requires at least one target/.test(message)) return false;
    if (/craftBrief is missing|craftBrief\.storyUnit is required/.test(message)) return false;
    return /craftBrief\.(visibleGoal|hiddenEmotion|coreConflict|mainlineTask|subplotTasks|storyUnit\.|actionBeats|sceneBeats|concreteClues|dialogueSubtext|characterShift|irreversibleConsequence|progressTypes|entryState|exitState|openLoops|closedLoops|handoffToNextChapter|continuityState)/.test(message);
  }

  private hasExactTargetCandidateSet(data: unknown, targets: ChapterTarget[]): boolean {
    const output = asRecord(data);
    if (!output) return false;
    const rawCandidates = normalizeRawCandidates(output as Partial<GenerateChapterCraftBriefPreviewOutput> & { chapters?: unknown; chapter?: unknown });
    if (rawCandidates.length !== targets.length) return false;
    const seenChapterNos = new Set<number>();
    rawCandidates.forEach((item, index) => {
      const record = asRecord(item);
      const chapterNo = positiveInt(record?.chapterNo) ?? targets[index]?.chapterNo;
      if (chapterNo) seenChapterNos.add(chapterNo);
    });
    return targets.every((target) => seenChapterNos.has(target.chapterNo));
  }

  private buildRepairMessages(
    invalidOutput: unknown,
    validationError: string,
    args: GenerateChapterCraftBriefPreviewInput,
    targets: ChapterTarget[],
    instruction: string,
  ): Array<{ role: 'system'; content: string } | { role: 'user'; content: string }> {
    return [
      {
        role: 'system',
        content: [
          'You are the AI Novel Chapter.craftBrief JSON structure repairer. Return strict JSON only, with no Markdown or explanation.',
          'Repair only local structure errors inside existing candidate craftBrief objects. Preserve chapter targets, objectives, conflict, outline, action chain, clues, consequences, assumptions, and risks as much as possible.',
          'Do not add or remove target chapters, do not expand the import/generation scope, and do not output placeholder or template craftBrief content.',
          'If a whole candidate, whole craftBrief, or whole storyUnit is missing, the backend will keep failing; do not rely on deterministic fallback.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify(
          {
            userInstruction: instruction,
            targetChapters: targets.map(compactChapterTarget),
            targetChapterNos: targets.map((target) => target.chapterNo),
            targetVolumeIds: [...new Set(targets.map((target) => target.volumeId).filter(Boolean))],
            validationError,
            existingCharacterNames: extractContextCharacterNames(args.context),
            volumeCandidateNames: extractVolumeCandidateNames(args.context),
            contextSummary: {
              chapters: sliceArray(args.context?.chapters, 20),
              characters: sliceArray(args.context?.characters, 30),
              volumeOutline: asRecord(args.context?.volumeOutline) ?? asRecord(args.context?.volume) ?? null,
            },
            invalidOutput,
            repairContract: {
              candidates: `exactly ${targets.length} candidates for the target chapterNos; keep the same target scope`,
              craftBrief: 'fill or correct only the invalid local craftBrief fields using the provided chapter objective, conflict, outline, context, and existing candidate content',
              forbidden: 'no deterministic templates, no placeholder action beats, no invented long-term important characters outside existing characters or volume candidates',
            },
          },
          null,
          2,
        ),
      },
    ];
  }

  private normalize(
    data: Partial<GenerateChapterCraftBriefPreviewOutput> & { chapters?: unknown; chapter?: unknown },
    args: GenerateChapterCraftBriefPreviewInput,
    context: ToolContext,
    targets: ChapterTarget[],
    instruction: string,
    initialRisks: string[] = [],
  ): GenerateChapterCraftBriefPreviewOutput {
    const rawCandidates = normalizeRawCandidates(data);
    if (rawCandidates.length !== targets.length) {
      throw new Error(`generate_chapter_craft_brief_preview returned candidates ${rawCandidates.length}/${targets.length}; missing target craftBrief candidates are not auto-filled.`);
    }
    const rawByChapterNo = new Map<number, Record<string, unknown>>();
    rawCandidates.forEach((item, index) => {
      const record = asRecord(item) ?? {};
      const chapterNo = positiveInt(record.chapterNo) ?? targets[index]?.chapterNo;
      if (chapterNo) rawByChapterNo.set(chapterNo, record);
    });
    const contextSources = extractContextSources(args.context);
    const candidates = targets.map((target, index) => this.normalizeCandidate(rawByChapterNo.get(target.chapterNo) ?? {}, target, index, instruction, context, contextSources));
    const risks = [...initialRisks, ...stringArray(data.risks)];

    return {
      candidates,
      assumptions: stringArray(data.assumptions),
      risks: [...new Set(risks)],
      writePlan: {
        mode: 'preview_only',
        target: 'Chapter.craftBrief',
        requiresValidation: true,
        requiresApprovalBeforePersist: true,
      },
    };
  }

  private normalizeCandidate(
    raw: Record<string, unknown>,
    target: ChapterTarget,
    index: number,
    instruction: string,
    context: ToolContext,
    contextSources: ChapterCraftBriefSourceTrace['contextSources'],
  ): ChapterCraftBriefCandidate {
    const proposed = asRecord(raw.proposedFields) ?? raw;
    const title = compactText(text(raw.title, target.title ?? `Chapter ${target.chapterNo}`), 255);
    const objective = optionalText(proposed.objective) ?? target.objective ?? undefined;
    const conflict = optionalText(proposed.conflict) ?? target.conflict ?? undefined;
    const outline = optionalText(proposed.outline) ?? target.outline ?? undefined;
    const base = {
      chapterNo: target.chapterNo,
      title,
      objective: objective ?? '',
      conflict: conflict ?? '',
      outline: outline ?? '',
    };
    const sourceTrace: ChapterCraftBriefSourceTrace = {
      sourceKind: CHAPTER_CRAFT_BRIEF_SOURCE_KIND,
      originTool: CHAPTER_CRAFT_BRIEF_ORIGIN_TOOL,
      agentRunId: context.agentRunId,
      candidateIndex: index,
      instruction: compactText(instruction, 500),
      chapterNo: target.chapterNo,
      contextSources,
    };
    const risks: string[] = [];
    if (target.status !== 'planned') risks.push(`Chapter ${target.chapterNo} status is ${target.status}; persist will skip it unless explicitly allowed after approval.`);
    if (hasRecordContent(target.craftBrief)) risks.push(`Chapter ${target.chapterNo} already has Chapter.craftBrief; approved persist may update the planning card.`);

    return {
      candidateId: buildCandidateId(target.id, target.chapterNo, index),
      chapterId: target.id,
      chapterNo: target.chapterNo,
      title,
      status: target.status,
      hasExistingCraftBrief: hasRecordContent(target.craftBrief),
      proposedFields: {
        ...(objective ? { objective } : {}),
        ...(conflict ? { conflict } : {}),
        ...(outline ? { outline } : {}),
        craftBrief: normalizeCraftBrief(asRecord(proposed.craftBrief), base),
      },
      risks,
      sourceTrace,
    };
  }
}

@Injectable()
export class ValidateChapterCraftBriefTool implements BaseTool<ValidateChapterCraftBriefInput, ValidateChapterCraftBriefOutput> {
  name = 'validate_chapter_craft_brief';
  description = 'Validate Chapter.craftBrief preview candidates before approved persistence.';
  inputSchema = {
    type: 'object' as const,
    required: ['preview'],
    additionalProperties: false,
    properties: {
      preview: { type: 'object' as const },
      taskContext: { type: 'object' as const },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['valid', 'accepted', 'rejected', 'warnings', 'writePreview'],
    properties: {
      valid: { type: 'boolean' as const },
      accepted: { type: 'array' as const },
      rejected: { type: 'array' as const },
      warnings: { type: 'array' as const, items: { type: 'string' as const } },
      writePreview: { type: 'object' as const },
    },
  };
  allowedModes: Array<'plan' | 'act'> = ['plan', 'act'];
  riskLevel: 'low' = 'low';
  requiresApproval = false;
  sideEffects: string[] = [];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Validate Chapter Craft Brief',
    description: 'Checks Chapter.craftBrief preview completeness, action-chain density, tangible clues, irreversible consequence, source trace, and default skip behavior for drafted/non-planned chapters.',
    whenToUse: [
      'generate_chapter_craft_brief_preview has produced candidates.',
      'The next step may persist Chapter.craftBrief and needs an approval-ready write preview.',
      'The agent needs to catch missing actionBeats, concreteClues, dialogue subtext, character shift, or irreversible consequence before saving.',
    ],
    whenNotToUse: [
      'There is no Chapter.craftBrief preview output.',
      'The user is asking for SceneCard validation; use validate_scene_cards.',
      'The user is asking to validate a whole outline_preview; use validate_outline.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      preview: { source: 'previous_step', description: 'Output from generate_chapter_craft_brief_preview.' },
      taskContext: { source: 'previous_step', description: 'Optional context for audit visibility; database refs are the source of truth.' },
    },
    examples: [
      {
        user: 'Validate the chapter progress card before saving.',
        plan: [
          { tool: 'generate_chapter_craft_brief_preview', args: { instruction: '{{context.userMessage}}' } },
          { tool: 'validate_chapter_craft_brief', args: { preview: '{{steps.generate_chapter_craft_brief_preview.output}}' } },
        ],
      },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'chapterId', 'volumeId', 'candidateId'],
      allowedSources: ['projectId from ToolContext only', 'candidateId/sourceTrace from generate_chapter_craft_brief_preview output', 'chapter refs read from the database'],
    },
  };

  constructor(private readonly prisma: PrismaService) {}

  async run(args: ValidateChapterCraftBriefInput, context: ToolContext): Promise<ValidateChapterCraftBriefOutput> {
    if (!args.preview) throw new BadRequestException('validate_chapter_craft_brief requires generate_chapter_craft_brief_preview output.');
    if (args.preview.writePlan?.target !== 'Chapter.craftBrief' || args.preview.writePlan?.requiresApprovalBeforePersist !== true) {
      throw new BadRequestException('Chapter craft brief preview has an invalid writePlan.');
    }
    await assertProjectExists(this.prisma, context.projectId);
    const candidates = getPreviewCandidates(args.preview);
    const refs = await loadChapterRefs(this.prisma, context.projectId, candidates);
    const accepted: ValidateChapterCraftBriefOutput['accepted'] = [];
    const rejected: ValidateChapterCraftBriefOutput['rejected'] = [];
    const warnings: string[] = [];
    const writeChapters: ValidateChapterCraftBriefOutput['writePreview']['chapters'] = [];

    candidates.forEach((candidate) => {
      const dbChapter = refs.get(candidate.chapterId);
      const status = dbChapter?.status ?? candidate.status;
      const reasons = validateCraftBriefCandidate(candidate, context, dbChapter);
      if (reasons.length) {
        rejected.push({
          candidateId: text(candidate.candidateId, ''),
          chapterNo: positiveInt(candidate.chapterNo),
          title: text(candidate.title, ''),
          reasons,
        });
        return;
      }
      const action = status === 'planned' ? 'update' : 'skip_by_default';
      if (action === 'skip_by_default') warnings.push(`Chapter ${candidate.chapterNo} status is ${status}; persist_chapter_craft_brief will skip it by default unless allowDrafted is explicitly approved.`);
      accepted.push({
        candidateId: candidate.candidateId,
        chapterId: candidate.chapterId,
        chapterNo: candidate.chapterNo,
        title: candidate.title,
        status,
        action,
        sourceTrace: candidate.sourceTrace,
      });
      writeChapters.push({
        candidateId: candidate.candidateId,
        chapterId: candidate.chapterId,
        chapterNo: candidate.chapterNo,
        title: candidate.title,
        status,
        action,
        ...(action === 'skip_by_default' ? { reason: `Chapter status ${status} is not planned.` } : {}),
        proposedFields: candidate.proposedFields,
        sourceTrace: candidate.sourceTrace,
      });
    });

    return {
      valid: candidates.length > 0 && rejected.length === 0,
      accepted,
      rejected,
      warnings: [...new Set(warnings)],
      writePreview: {
        target: 'Chapter.craftBrief',
        requiresApprovalBeforePersist: true,
        chapters: writeChapters,
      },
    };
  }
}

@Injectable()
export class PersistChapterCraftBriefTool implements BaseTool<PersistChapterCraftBriefInput, PersistChapterCraftBriefOutput> {
  name = 'persist_chapter_craft_brief';
  description = 'Persist approved Chapter.craftBrief preview candidates into planned Chapter rows.';
  inputSchema = {
    type: 'object' as const,
    required: ['preview', 'validation'],
    additionalProperties: false,
    properties: {
      preview: { type: 'object' as const },
      validation: { type: 'object' as const },
      selectedCandidateIds: { type: 'array' as const, items: { type: 'string' as const } },
      chapterNos: { type: 'array' as const, items: { type: 'number' as const, minimum: 1, integer: true } },
      allowDrafted: { type: 'boolean' as const },
      syncChapterFields: { type: 'boolean' as const },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['updatedCount', 'skippedCount', 'updatedChapters', 'skippedChapters', 'perChapterAudit', 'approval', 'persistedAt', 'approvalMessage'],
    properties: {
      updatedCount: { type: 'number' as const, minimum: 0 },
      skippedCount: { type: 'number' as const, minimum: 0 },
      updatedChapters: { type: 'array' as const },
      skippedChapters: { type: 'array' as const },
      perChapterAudit: { type: 'array' as const },
      approval: { type: 'object' as const },
      persistedAt: { type: 'string' as const },
      approvalMessage: { type: 'string' as const },
    },
  };
  allowedModes: Array<'act'> = ['act'];
  riskLevel: 'high' = 'high';
  requiresApproval = true;
  sideEffects = ['update_chapter_craft_brief', 'invalidate_chapter_context_cache', 'invalidate_project_recall_cache'];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Persist Chapter Craft Brief',
    description: 'After user approval, writes validated Chapter.craftBrief planning cards. Planned chapters are updated; drafted/non-planned chapters are skipped by default.',
    whenToUse: [
      'validate_chapter_craft_brief has passed and the user approved saving Chapter.craftBrief.',
      'The user wants the previewed chapter progress card to become the chapter planning card.',
      'The write target is only Chapter planning fields and never chapter prose.',
    ],
    whenNotToUse: [
      'The run is in plan mode or lacks explicit user approval.',
      'There is no generate_chapter_craft_brief_preview and validate_chapter_craft_brief output.',
      'The user asks to write or modify prose; use chapter writing or polish tools.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      preview: { source: 'previous_step', description: 'Output from generate_chapter_craft_brief_preview. Required because it contains proposed fields.' },
      validation: { source: 'previous_step', description: 'Output from validate_chapter_craft_brief. Accepted candidates constrain default selection.' },
      selectedCandidateIds: { source: 'previous_step', description: 'Candidate IDs copied from preview/validation output. Unknown IDs are rejected.' },
      chapterNos: { source: 'user_message', description: 'Optional natural chapter numbers to persist from accepted candidates.' },
      allowDrafted: { source: 'user_message', description: 'Default false. Only set true after explicit approval to update planning card fields for drafted/non-planned chapters without changing prose.' },
      syncChapterFields: { source: 'user_message', description: 'Default false. When true, also sync proposed objective/conflict/outline planning fields.' },
    },
    examples: [
      {
        user: 'Save the chapter progress card.',
        plan: [
          { tool: 'generate_chapter_craft_brief_preview', args: { instruction: '{{context.userMessage}}' } },
          { tool: 'validate_chapter_craft_brief', args: { preview: '{{steps.generate_chapter_craft_brief_preview.output}}' } },
          { tool: 'persist_chapter_craft_brief', args: { preview: '{{steps.generate_chapter_craft_brief_preview.output}}', validation: '{{steps.validate_chapter_craft_brief.output}}' } },
        ],
      },
    ],
    preconditions: ['context.mode must be act', 'context.approved must be true', 'validate_chapter_craft_brief.valid must be true'],
    postconditions: ['Writes Chapter.craftBrief only under context.projectId', 'Skips drafted/non-planned chapters unless allowDrafted is explicitly approved', 'Invalidates chapter context and project recall caches after successful writes'],
    failureHints: [
      { code: 'APPROVAL_REQUIRED', meaning: 'persist_chapter_craft_brief is a write tool and must run only after approval in act mode.', suggestedRepair: 'Ask for user approval and re-run in act mode.' },
      { code: 'VALIDATION_FAILED', meaning: 'The selected candidates do not pass validate_chapter_craft_brief.', suggestedRepair: 'Run validate_chapter_craft_brief again and resolve rejected candidates.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'chapterId', 'candidateId'],
      allowedSources: ['projectId from ToolContext only', 'candidateId from generate_chapter_craft_brief_preview output', 'chapter IDs from validated preview and database validation'],
    },
  };

  constructor(private readonly prisma: PrismaService, private readonly cacheService: NovelCacheService) {}

  async run(args: PersistChapterCraftBriefInput, context: ToolContext): Promise<PersistChapterCraftBriefOutput> {
    this.assertExecutableInput(args, context);
    const candidates = getPreviewCandidates(args.preview);
    const selected = selectCraftBriefCandidates(args, candidates);
    assertSelectedAllowedByValidation(args.validation, selected, context);
    const selectedIds = new Set(selected.map((candidate) => candidate.candidateId));
    const persistedAt = new Date().toISOString();

    const result = await this.prisma.$transaction(async (tx) => {
      const updatedChapters: PersistChapterCraftBriefOutput['updatedChapters'] = [];
      const skippedChapters: PersistChapterCraftBriefOutput['skippedChapters'] = [];
      const perChapterAudit: PersistChapterCraftBriefOutput['perChapterAudit'] = [];

      for (const candidate of candidates) {
        if (!selectedIds.has(candidate.candidateId)) {
          perChapterAudit.push({
            candidateId: candidate.candidateId,
            chapterId: candidate.chapterId,
            chapterNo: candidate.chapterNo,
            title: candidate.title,
            action: 'skipped_unselected',
            reason: 'Candidate was not selected for this approved persist step.',
            sourceStep: 'persist_chapter_craft_brief',
          });
          continue;
        }

        const chapter = await tx.chapter.findFirst({
          where: { id: candidate.chapterId, projectId: context.projectId },
          select: { id: true, chapterNo: true, title: true, status: true },
        });
        if (!chapter) throw new BadRequestException(`Chapter not found in project: ${candidate.chapterId}`);
        const status = text(chapter.status, candidate.status);
        if (status !== 'planned' && args.allowDrafted !== true) {
          const reason = `Chapter status ${status} is not planned; skipped by default and prose was not changed.`;
          skippedChapters.push({ candidateId: candidate.candidateId, chapterId: candidate.chapterId, chapterNo: candidate.chapterNo, title: candidate.title, status, reason });
          perChapterAudit.push({
            candidateId: candidate.candidateId,
            chapterId: candidate.chapterId,
            chapterNo: candidate.chapterNo,
            title: candidate.title,
            action: 'skipped_status',
            reason,
            sourceStep: 'persist_chapter_craft_brief',
          });
          continue;
        }

        const updated = await tx.chapter.update({
          where: { id: chapter.id },
          data: buildChapterCraftBriefUpdateData(candidate, args.syncChapterFields === true),
          select: { id: true, chapterNo: true, title: true, status: true },
        });
        updatedChapters.push(updated);
        perChapterAudit.push({
          candidateId: candidate.candidateId,
          chapterId: candidate.chapterId,
          chapterNo: candidate.chapterNo,
          title: candidate.title,
          action: 'updated',
          reason: status === 'planned' ? 'Approved Chapter.craftBrief written to planned chapter.' : 'Approved planning-card-only update written to non-planned chapter; prose was not changed.',
          sourceStep: 'persist_chapter_craft_brief',
        });
      }

      return {
        updatedCount: updatedChapters.length,
        skippedCount: skippedChapters.length + perChapterAudit.filter((item) => item.action === 'skipped_unselected').length,
        updatedChapters,
        skippedChapters,
        perChapterAudit,
        approval: {
          required: true as const,
          approved: context.approved,
          mode: context.mode,
          allowDrafted: args.allowDrafted === true,
          syncChapterFields: args.syncChapterFields === true,
        },
        persistedAt,
        approvalMessage: args.allowDrafted === true
          ? 'Approved write updated Chapter.craftBrief planning fields only; chapter prose was not changed.'
          : 'Approved write updated planned Chapter.craftBrief values and skipped drafted/non-planned chapters by default.',
      };
    });

    if (result.updatedCount > 0) {
      await Promise.all(result.updatedChapters.map((chapter) => this.cacheService.deleteChapterContext(context.projectId, chapter.id)));
      await this.cacheService.deleteProjectRecallResults(context.projectId);
    }
    return result;
  }

  private assertExecutableInput(args: PersistChapterCraftBriefInput, context: ToolContext) {
    if (context.mode !== 'act') throw new BadRequestException('persist_chapter_craft_brief can only run in Agent act mode.');
    if (!context.approved) throw new BadRequestException('persist_chapter_craft_brief requires explicit user approval.');
    if (!args.preview) throw new BadRequestException('persist_chapter_craft_brief requires generate_chapter_craft_brief_preview output.');
    if (!args.validation) throw new BadRequestException('persist_chapter_craft_brief requires validate_chapter_craft_brief output.');
    if (args.validation.valid !== true) throw new BadRequestException('validate_chapter_craft_brief did not pass; persist_chapter_craft_brief will not write.');
    if (args.preview.writePlan?.target !== 'Chapter.craftBrief' || args.preview.writePlan?.requiresApprovalBeforePersist !== true) {
      throw new BadRequestException('Chapter craft brief preview has an invalid writePlan.');
    }
    if (!getPreviewCandidates(args.preview).length) throw new BadRequestException('persist_chapter_craft_brief requires at least one preview candidate.');
  }
}

async function assertProjectExists(prisma: Pick<PrismaService, 'project'>, projectId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) throw new NotFoundException(`Project not found: ${projectId}`);
}

async function resolveChapterTargets(
  prisma: Pick<PrismaService, 'project' | 'volume' | 'chapter'>,
  context: ToolContext,
  args: GenerateChapterCraftBriefPreviewInput,
): Promise<{ targets: ChapterTarget[]; risks: string[] }> {
  await assertProjectExists(prisma, context.projectId);
  const limit = clampInt(args.limit, CHAPTER_CRAFT_BRIEF_MAX_TARGETS, 1, CHAPTER_CRAFT_BRIEF_MAX_TARGETS);
  const risks: string[] = [];
  const selectedChapterNos = uniqueNumbers([
    ...(typeof args.chapterNo === 'number' ? [args.chapterNo] : []),
    ...numberArray(args.chapterNos),
  ]);

  let targets: ChapterTarget[] = [];
  if (args.chapterId || (!selectedChapterNos.length && context.chapterId && !args.volumeId)) {
    const chapterId = text(args.chapterId, context.chapterId ?? '');
    const chapter = await prisma.chapter.findFirst({ where: { id: chapterId, projectId: context.projectId }, select: chapterSelect });
    if (!chapter) throw new NotFoundException(`Chapter not found in project: ${chapterId}`);
    targets = [normalizeChapterTarget(chapter)];
  } else if (selectedChapterNos.length) {
    targets = (await prisma.chapter.findMany({
      where: { projectId: context.projectId, chapterNo: { in: selectedChapterNos } },
      select: chapterSelect,
      orderBy: { chapterNo: 'asc' },
      take: limit,
    })).map(normalizeChapterTarget);
    const found = new Set(targets.map((chapter) => chapter.chapterNo));
    const missing = selectedChapterNos.filter((chapterNo) => !found.has(chapterNo));
    if (missing.length) throw new NotFoundException(`Chapter number not found in project: ${missing.join(', ')}`);
  } else if (args.volumeId) {
    const volume = await prisma.volume.findFirst({ where: { id: args.volumeId, projectId: context.projectId }, select: { id: true } });
    if (!volume) throw new NotFoundException(`Volume not found in project: ${args.volumeId}`);
    targets = (await prisma.chapter.findMany({
      where: {
        projectId: context.projectId,
        volumeId: args.volumeId,
        ...(args.includeDrafted ? {} : { status: 'planned' }),
      },
      select: chapterSelect,
      orderBy: { chapterNo: 'asc' },
      take: limit,
    })).map(normalizeChapterTarget);
  }

  if (args.onlyMissing) targets = targets.filter((chapter) => !hasRecordContent(chapter.craftBrief));
  if (targets.length >= limit) risks.push(`Target list was capped at ${limit} chapters for one preview request.`);
  return { targets, risks };
}

const chapterSelect = {
  id: true,
  volumeId: true,
  chapterNo: true,
  title: true,
  objective: true,
  conflict: true,
  outline: true,
  status: true,
  craftBrief: true,
} satisfies Prisma.ChapterSelect;

function normalizeChapterTarget(chapter: {
  id: string;
  volumeId: string | null;
  chapterNo: number;
  title: string | null;
  objective: string | null;
  conflict: string | null;
  outline: string | null;
  status: string;
  craftBrief?: Prisma.JsonValue | null;
}): ChapterTarget {
  return {
    id: chapter.id,
    volumeId: chapter.volumeId,
    chapterNo: chapter.chapterNo,
    title: chapter.title,
    objective: chapter.objective,
    conflict: chapter.conflict,
    outline: chapter.outline,
    status: chapter.status,
    craftBrief: chapter.craftBrief,
  };
}

function normalizeRawCandidates(data: Partial<GenerateChapterCraftBriefPreviewOutput> & { chapters?: unknown; chapter?: unknown }): unknown[] {
  if (Array.isArray(data.candidates)) return data.candidates;
  if (Array.isArray(data.chapters)) return data.chapters;
  if (data.chapter) return [data.chapter];
  return [];
}

function getPreviewCandidates(preview?: GenerateChapterCraftBriefPreviewOutput): ChapterCraftBriefCandidate[] {
  if (!preview || !Array.isArray(preview.candidates)) return [];
  return preview.candidates.filter((item): item is ChapterCraftBriefCandidate => Boolean(item) && typeof item === 'object' && !Array.isArray(item));
}

async function loadChapterRefs(
  prisma: Pick<PrismaService, 'chapter'>,
  projectId: string,
  candidates: ChapterCraftBriefCandidate[],
): Promise<Map<string, Pick<ChapterTarget, 'id' | 'chapterNo' | 'title' | 'status'>>> {
  const chapterIds = [...new Set(candidates.map((candidate) => candidate.chapterId).filter(Boolean))];
  const chapters = chapterIds.length
    ? await prisma.chapter.findMany({
        where: { projectId, id: { in: chapterIds } },
        select: { id: true, chapterNo: true, title: true, status: true },
      })
    : [];
  return new Map(chapters.map((chapter) => [chapter.id, chapter]));
}

function validateCraftBriefCandidate(
  candidate: ChapterCraftBriefCandidate,
  context: ToolContext,
  dbChapter?: Pick<ChapterTarget, 'id' | 'chapterNo' | 'title' | 'status'>,
): string[] {
  const reasons: string[] = [];
  const sourceTrace = candidate.sourceTrace;
  const brief = asRecord(candidate.proposedFields?.craftBrief);

  if (!text(candidate.candidateId, '')) reasons.push('Missing candidateId.');
  if (!text(candidate.chapterId, '')) reasons.push('Missing chapterId.');
  if (!Number.isInteger(candidate.chapterNo) || candidate.chapterNo < 1) reasons.push('chapterNo must be a positive integer.');
  if (!text(candidate.title, '')) reasons.push('Missing title.');
  if (!dbChapter) reasons.push(`Chapter not found in project: ${candidate.chapterId}.`);
  if (dbChapter && dbChapter.chapterNo !== candidate.chapterNo) reasons.push(`chapterNo does not match database chapter: ${candidate.chapterNo}.`);
  if (!isSameCraftBriefSourceTrace(sourceTrace, context)) reasons.push('sourceTrace is not from generate_chapter_craft_brief_preview in the current agent run.');
  if (!brief) {
    reasons.push('Missing proposedFields.craftBrief.');
    return [...new Set(reasons)];
  }
  reasons.push(...validateCraftBriefQuality(brief));
  return [...new Set(reasons)];
}

function validateCraftBriefQuality(brief: Record<string, unknown>): string[] {
  const reasons: string[] = [];
  const requiredTextFields = [
    'visibleGoal',
    'hiddenEmotion',
    'coreConflict',
    'mainlineTask',
    'dialogueSubtext',
    'characterShift',
    'irreversibleConsequence',
    'entryState',
    'exitState',
    'handoffToNextChapter',
  ];
  requiredTextFields.forEach((field) => {
    if (!optionalText(brief[field])) reasons.push(`craftBrief.${field} is required.`);
  });
  if (stringArray(brief.subplotTasks).length < 1) reasons.push('craftBrief.subplotTasks must contain at least 1 item.');
  reasons.push(...validateStoryUnitQuality(brief.storyUnit));
  if (stringArray(brief.actionBeats).length < 3) reasons.push('craftBrief.actionBeats must contain at least 3 concrete action beats.');
  if (stringArray(brief.openLoops).length < 1) reasons.push('craftBrief.openLoops must contain at least 1 item.');
  if (stringArray(brief.closedLoops).length < 1) reasons.push('craftBrief.closedLoops must contain at least 1 item.');
  const sceneBeatReasons = validateSceneBeatQuality(brief.sceneBeats);
  reasons.push(...sceneBeatReasons);
  const clueReasons = validateClueQuality(brief.concreteClues);
  reasons.push(...clueReasons);
  const continuityReasons = validateContinuityStateQuality(brief.continuityState);
  reasons.push(...continuityReasons);
  if (stringArray(brief.progressTypes).length < 1) reasons.push('craftBrief.progressTypes must contain at least 1 item.');
  return reasons;
}

function validateStoryUnitQuality(value: unknown): string[] {
  const record = asRecord(value);
  if (!record) return ['craftBrief.storyUnit is required.'];
  const reasons: string[] = [];
  [
    'unitId',
    'title',
    'chapterRole',
    'localGoal',
    'localConflict',
    'mainlineContribution',
    'characterContribution',
    'relationshipContribution',
    'worldOrThemeContribution',
    'unitPayoff',
    'stateChangeAfterUnit',
  ].forEach((field) => {
    if (!optionalText(record[field])) reasons.push(`craftBrief.storyUnit.${field} is required.`);
  });
  const range = asRecord(record.chapterRange);
  const start = positiveInt(range?.start);
  const end = positiveInt(range?.end);
  if (!start || !end || end < start) reasons.push('craftBrief.storyUnit.chapterRange must contain positive start/end.');
  if (stringArray(record.serviceFunctions).length < 3) reasons.push('craftBrief.storyUnit.serviceFunctions must contain at least 3 items.');
  return reasons;
}

function validateSceneBeatQuality(value: unknown): string[] {
  const reasons: string[] = [];
  const beats = Array.isArray(value)
    ? value.map((item) => asRecord(item)).filter((item): item is Record<string, unknown> => Boolean(item))
    : [];
  if (beats.length < 3) return ['craftBrief.sceneBeats must contain at least 3 concrete scene segments.'];
  beats.forEach((beat, index) => {
    ['sceneArcId', 'scenePart', 'location', 'localGoal', 'visibleAction', 'obstacle', 'turningPoint', 'partResult', 'sensoryAnchor'].forEach((field) => {
      if (!optionalText(beat[field])) reasons.push(`craftBrief.sceneBeats[${index}].${field} is required.`);
    });
    if (stringArray(beat.participants).length < 1) reasons.push(`craftBrief.sceneBeats[${index}].participants must contain at least 1 item.`);
  });
  return reasons;
}

function validateClueQuality(value: unknown): string[] {
  const clues = Array.isArray(value)
    ? value.map((item) => asRecord(item)).filter((item): item is Record<string, unknown> => Boolean(item))
    : [];
  if (!clues.length) return ['craftBrief.concreteClues must contain at least 1 tangible clue.'];
  const reasons: string[] = [];
  clues.forEach((clue, index) => {
    if (!optionalText(clue.name)) reasons.push(`craftBrief.concreteClues[${index}].name is required.`);
    if (!optionalText(clue.sensoryDetail)) reasons.push(`craftBrief.concreteClues[${index}].sensoryDetail is required.`);
    if (!optionalText(clue.laterUse)) reasons.push(`craftBrief.concreteClues[${index}].laterUse is required.`);
  });
  return reasons;
}

function validateContinuityStateQuality(value: unknown): string[] {
  const record = asRecord(value);
  if (!record) return ['craftBrief.continuityState is required.'];
  const reasons: string[] = [];
  if (!optionalText(record.nextImmediatePressure)) reasons.push('craftBrief.continuityState.nextImmediatePressure is required.');
  const hasConcreteState = ['characterPositions', 'activeThreats', 'ownedClues', 'relationshipChanges']
    .some((field) => stringArray(record[field]).length > 0);
  if (!hasConcreteState) reasons.push('craftBrief.continuityState must include characterPositions, activeThreats, ownedClues, or relationshipChanges.');
  return reasons;
}

function isSameCraftBriefSourceTrace(sourceTrace: ChapterCraftBriefSourceTrace | undefined, context: ToolContext): boolean {
  return Boolean(sourceTrace)
    && sourceTrace?.sourceKind === CHAPTER_CRAFT_BRIEF_SOURCE_KIND
    && sourceTrace?.originTool === CHAPTER_CRAFT_BRIEF_ORIGIN_TOOL
    && sourceTrace?.agentRunId === context.agentRunId
    && Number.isInteger(sourceTrace?.candidateIndex)
    && Number.isInteger(sourceTrace?.chapterNo);
}

function selectCraftBriefCandidates(args: PersistChapterCraftBriefInput, candidates: ChapterCraftBriefCandidate[]): ChapterCraftBriefCandidate[] {
  const selectedCandidateIds = stringArray(args.selectedCandidateIds);
  const selectedChapterNos = uniqueNumbers(numberArray(args.chapterNos));
  const candidateIdSet = new Set(candidates.map((candidate) => candidate.candidateId));
  const chapterNoSet = new Set(candidates.map((candidate) => candidate.chapterNo));
  const unknownIds = selectedCandidateIds.filter((candidateId) => !candidateIdSet.has(candidateId));
  if (unknownIds.length) throw new BadRequestException(`Unknown Chapter.craftBrief candidateId selection: ${unknownIds.join(', ')}`);
  const unknownChapterNos = selectedChapterNos.filter((chapterNo) => !chapterNoSet.has(chapterNo));
  if (unknownChapterNos.length) throw new BadRequestException(`Unknown Chapter.craftBrief chapterNo selection: ${unknownChapterNos.join(', ')}`);

  if (selectedCandidateIds.length) {
    const selectedSet = new Set(selectedCandidateIds);
    return candidates.filter((candidate) => selectedSet.has(candidate.candidateId));
  }
  if (selectedChapterNos.length) {
    const selectedSet = new Set(selectedChapterNos);
    return candidates.filter((candidate) => selectedSet.has(candidate.chapterNo));
  }
  const acceptedIds = new Set(stringArray(args.validation?.accepted?.map((item) => item.candidateId)));
  return acceptedIds.size ? candidates.filter((candidate) => acceptedIds.has(candidate.candidateId)) : candidates;
}

function assertSelectedAllowedByValidation(validation: ValidateChapterCraftBriefOutput | undefined, selected: ChapterCraftBriefCandidate[], context: ToolContext) {
  if (!validation) throw new BadRequestException('persist_chapter_craft_brief requires validate_chapter_craft_brief output.');
  const acceptedById = new Map(validation.accepted.map((item) => [item.candidateId, item]));
  const writeById = new Map(validation.writePreview?.chapters?.map((item) => [item.candidateId, item]) ?? []);
  const rejectedIds = new Set(validation.rejected.map((item) => item.candidateId));
  const errors: string[] = [];
  selected.forEach((candidate) => {
    const accepted = acceptedById.get(candidate.candidateId);
    const write = writeById.get(candidate.candidateId);
    if (rejectedIds.has(candidate.candidateId)) errors.push(`${candidate.title} was rejected by validate_chapter_craft_brief`);
    if (!accepted) errors.push(`${candidate.title} was not accepted by validate_chapter_craft_brief`);
    if (!write) errors.push(`${candidate.title} is missing validate_chapter_craft_brief writePreview`);
    if (accepted && (accepted.chapterId !== candidate.chapterId || accepted.chapterNo !== candidate.chapterNo)) errors.push(`${candidate.candidateId} chapter ref does not match validate_chapter_craft_brief output`);
    if (!isSameCraftBriefSourceTrace(candidate.sourceTrace, context)) errors.push(`${candidate.title} sourceTrace does not match current agent run`);
  });
  if (errors.length) throw new BadRequestException(`validate_chapter_craft_brief output does not approve selected candidates: ${[...new Set(errors)].join('; ')}`);
}

function buildChapterCraftBriefUpdateData(candidate: ChapterCraftBriefCandidate, syncChapterFields: boolean): Prisma.ChapterUpdateInput {
  const data: Prisma.ChapterUpdateInput = {
    craftBrief: toInputJsonValue(candidate.proposedFields.craftBrief),
  };
  if (syncChapterFields) {
    if (candidate.proposedFields.objective !== undefined) data.objective = candidate.proposedFields.objective;
    if (candidate.proposedFields.conflict !== undefined) data.conflict = candidate.proposedFields.conflict;
    if (candidate.proposedFields.outline !== undefined) data.outline = candidate.proposedFields.outline;
  }
  return data;
}

function normalizeCraftBrief(raw: Record<string, unknown> | undefined, base: { chapterNo: number; title: string; objective: string; conflict: string; outline: string }): ChapterCraftBrief {
  if (!raw || !Object.keys(raw).length) throw new Error(`Chapter ${base.chapterNo} craftBrief is missing.`);
  return {
    visibleGoal: requiredText(raw.visibleGoal, `Chapter ${base.chapterNo} craftBrief.visibleGoal`),
    hiddenEmotion: requiredText(raw.hiddenEmotion, `Chapter ${base.chapterNo} craftBrief.hiddenEmotion`),
    coreConflict: requiredText(raw.coreConflict, `Chapter ${base.chapterNo} craftBrief.coreConflict`),
    mainlineTask: requiredText(raw.mainlineTask, `Chapter ${base.chapterNo} craftBrief.mainlineTask`),
    subplotTasks: requiredStringArray(raw.subplotTasks, `Chapter ${base.chapterNo} craftBrief.subplotTasks`),
    storyUnit: normalizeStoryUnit(raw.storyUnit, base.chapterNo),
    actionBeats: requiredMinStringArray(raw.actionBeats, 3, `Chapter ${base.chapterNo} craftBrief.actionBeats`),
    sceneBeats: normalizeSceneBeats(raw.sceneBeats, base.chapterNo),
    concreteClues: normalizeClues(raw.concreteClues, base.chapterNo),
    dialogueSubtext: requiredText(raw.dialogueSubtext, `Chapter ${base.chapterNo} craftBrief.dialogueSubtext`),
    characterShift: requiredText(raw.characterShift, `Chapter ${base.chapterNo} craftBrief.characterShift`),
    irreversibleConsequence: requiredText(raw.irreversibleConsequence, `Chapter ${base.chapterNo} craftBrief.irreversibleConsequence`),
    progressTypes: requiredStringArray(raw.progressTypes, `Chapter ${base.chapterNo} craftBrief.progressTypes`),
    entryState: requiredText(raw.entryState, `Chapter ${base.chapterNo} craftBrief.entryState`),
    exitState: requiredText(raw.exitState, `Chapter ${base.chapterNo} craftBrief.exitState`),
    openLoops: requiredStringArray(raw.openLoops, `Chapter ${base.chapterNo} craftBrief.openLoops`),
    closedLoops: requiredStringArray(raw.closedLoops, `Chapter ${base.chapterNo} craftBrief.closedLoops`),
    handoffToNextChapter: requiredText(raw.handoffToNextChapter, `Chapter ${base.chapterNo} craftBrief.handoffToNextChapter`),
    continuityState: normalizeContinuityState(raw.continuityState, base.chapterNo),
  };
}

function normalizeStoryUnit(value: unknown, chapterNo: number): ChapterStoryUnit {
  const raw = asRecord(value);
  if (!raw || !Object.keys(raw).length) throw new Error(`Chapter ${chapterNo} craftBrief.storyUnit is required.`);
  const range = asRecord(raw.chapterRange);
  const start = positiveInt(range?.start);
  const end = positiveInt(range?.end);
  if (!start || !end || end < start) throw new Error(`Chapter ${chapterNo} craftBrief.storyUnit.chapterRange is invalid.`);
  const serviceFunctions = requiredMinStringArray(raw.serviceFunctions, 3, `Chapter ${chapterNo} craftBrief.storyUnit.serviceFunctions`);
  return {
    unitId: requiredText(raw.unitId, `Chapter ${chapterNo} craftBrief.storyUnit.unitId`),
    title: requiredText(raw.title, `Chapter ${chapterNo} craftBrief.storyUnit.title`),
    chapterRange: { start, end },
    chapterRole: requiredText(raw.chapterRole, `Chapter ${chapterNo} craftBrief.storyUnit.chapterRole`),
    localGoal: requiredText(raw.localGoal, `Chapter ${chapterNo} craftBrief.storyUnit.localGoal`),
    localConflict: requiredText(raw.localConflict, `Chapter ${chapterNo} craftBrief.storyUnit.localConflict`),
    serviceFunctions,
    mainlineContribution: requiredText(raw.mainlineContribution, `Chapter ${chapterNo} craftBrief.storyUnit.mainlineContribution`),
    characterContribution: requiredText(raw.characterContribution, `Chapter ${chapterNo} craftBrief.storyUnit.characterContribution`),
    relationshipContribution: requiredText(raw.relationshipContribution, `Chapter ${chapterNo} craftBrief.storyUnit.relationshipContribution`),
    worldOrThemeContribution: requiredText(raw.worldOrThemeContribution, `Chapter ${chapterNo} craftBrief.storyUnit.worldOrThemeContribution`),
    unitPayoff: requiredText(raw.unitPayoff, `Chapter ${chapterNo} craftBrief.storyUnit.unitPayoff`),
    stateChangeAfterUnit: requiredText(raw.stateChangeAfterUnit, `Chapter ${chapterNo} craftBrief.storyUnit.stateChangeAfterUnit`),
  };
}

function normalizeClues(value: unknown, chapterNo: number): ChapterCraftBrief['concreteClues'] {
  if (!Array.isArray(value)) throw new Error(`Chapter ${chapterNo} craftBrief.concreteClues is required.`);
  const clues = value
    .map((item) => asRecord(item))
    .filter((item): item is Record<string, unknown> => Boolean(item))
    .map((item, index) => ({
      name: compactText(requiredText(item.name, `Chapter ${chapterNo} craftBrief.concreteClues[${index}].name`), 120),
      sensoryDetail: compactText(requiredText(item.sensoryDetail, `Chapter ${chapterNo} craftBrief.concreteClues[${index}].sensoryDetail`), 240),
      laterUse: compactText(requiredText(item.laterUse, `Chapter ${chapterNo} craftBrief.concreteClues[${index}].laterUse`), 240),
    }))
    .filter((item) => item.name);
  if (!clues.length) throw new Error(`Chapter ${chapterNo} craftBrief.concreteClues is required.`);
  return clues;
}

function normalizeSceneBeats(value: unknown, chapterNo: number): ChapterSceneBeat[] {
  if (!Array.isArray(value)) throw new Error(`Chapter ${chapterNo} craftBrief.sceneBeats is required.`);
  const beats = value
    .map((item) => asRecord(item))
    .filter((item): item is Record<string, unknown> => Boolean(item))
    .map((item, index) => ({
      sceneArcId: requiredText(item.sceneArcId, `Chapter ${chapterNo} craftBrief.sceneBeats[${index}].sceneArcId`),
      scenePart: requiredText(item.scenePart, `Chapter ${chapterNo} craftBrief.sceneBeats[${index}].scenePart`),
      continuesFromChapterNo: optionalChapterNo(item.continuesFromChapterNo),
      continuesToChapterNo: optionalChapterNo(item.continuesToChapterNo),
      location: requiredText(item.location, `Chapter ${chapterNo} craftBrief.sceneBeats[${index}].location`),
      participants: requiredStringArray(item.participants, `Chapter ${chapterNo} craftBrief.sceneBeats[${index}].participants`),
      localGoal: requiredText(item.localGoal, `Chapter ${chapterNo} craftBrief.sceneBeats[${index}].localGoal`),
      visibleAction: requiredText(item.visibleAction, `Chapter ${chapterNo} craftBrief.sceneBeats[${index}].visibleAction`),
      obstacle: requiredText(item.obstacle, `Chapter ${chapterNo} craftBrief.sceneBeats[${index}].obstacle`),
      turningPoint: requiredText(item.turningPoint, `Chapter ${chapterNo} craftBrief.sceneBeats[${index}].turningPoint`),
      partResult: requiredText(item.partResult, `Chapter ${chapterNo} craftBrief.sceneBeats[${index}].partResult`),
      sensoryAnchor: requiredText(item.sensoryAnchor, `Chapter ${chapterNo} craftBrief.sceneBeats[${index}].sensoryAnchor`),
    }));
  if (beats.length < 3) throw new Error(`Chapter ${chapterNo} craftBrief.sceneBeats must contain at least 3 concrete scene segments.`);
  return beats;
}

function normalizeContinuityState(value: unknown, chapterNo: number): ChapterContinuityState {
  const record = asRecord(value);
  if (!record) throw new Error(`Chapter ${chapterNo} craftBrief.continuityState is required.`);
  const continuityState = {
    characterPositions: stringArray(record.characterPositions),
    activeThreats: stringArray(record.activeThreats),
    ownedClues: stringArray(record.ownedClues),
    relationshipChanges: stringArray(record.relationshipChanges),
    nextImmediatePressure: requiredText(record.nextImmediatePressure, `Chapter ${chapterNo} craftBrief.continuityState.nextImmediatePressure`),
  };
  const hasConcreteState = [
    continuityState.characterPositions,
    continuityState.activeThreats,
    continuityState.ownedClues,
    continuityState.relationshipChanges,
  ].some((items) => items.length > 0);
  if (!hasConcreteState) throw new Error(`Chapter ${chapterNo} craftBrief.continuityState lacks concrete state.`);
  return continuityState;
}

function compactChapterTarget(target: ChapterTarget) {
  return {
    id: target.id,
    volumeId: target.volumeId,
    chapterNo: target.chapterNo,
    title: target.title,
    status: target.status,
    objective: target.objective,
    conflict: target.conflict,
    outline: target.outline,
    hasCraftBrief: hasRecordContent(target.craftBrief),
  };
}

function extractContextSources(context?: Record<string, unknown>): ChapterCraftBriefSourceTrace['contextSources'] {
  if (!context) return [];
  return [
    ...sourceRefs(context.chapters, 'chapter'),
    ...sourceRefs(context.characters, 'character'),
    ...sourceRefs(context.worldFacts, 'lorebook'),
    ...sourceRefs(context.lorebookEntries, 'lorebook'),
    ...sourceRefs(context.sceneCards, 'scene_card'),
    ...sourceRefs(context.pacingTargets, 'pacing_beat'),
    ...sourceRefs(context.memoryChunks, 'memory'),
  ].slice(0, 20);
}

function sourceRefs(value: unknown, sourceType: string): ChapterCraftBriefSourceTrace['contextSources'] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => asRecord(item))
    .filter((item): item is Record<string, unknown> => Boolean(item))
    .map((item) => ({
      sourceType,
      sourceId: optionalText(item.id),
      title: optionalText(item.title) ?? optionalText(item.name) ?? optionalText(item.summary),
    }));
}

function buildCandidateId(chapterId: string, chapterNo: number, index: number): string {
  const seed = `${chapterId}:${chapterNo}:${index}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `ccb_${chapterNo}_${(hash >>> 0).toString(36)}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sliceArray(value: unknown, limit: number): unknown[] {
  return Array.isArray(value) ? value.slice(0, limit) : [];
}

function extractContextCharacterNames(context?: Record<string, unknown>): string[] {
  const names = new Set<string>();
  sliceArray(context?.characters, 80).forEach((item) => {
    const record = asRecord(item);
    addName(names, record?.name ?? record?.characterName);
  });
  sliceArray(context?.existingCharacterNames, 80).forEach((item) => addName(names, item));
  return [...names];
}

function extractVolumeCandidateNames(context?: Record<string, unknown>): string[] {
  const names = new Set<string>();
  collectCharacterCandidateNames(context?.newCharacterCandidates, names);
  collectCharacterCandidateNames(context?.volumeCandidates, names);
  collectCharacterCandidateNames(asRecord(context?.characterPlan)?.newCharacterCandidates, names);
  collectCharacterCandidateNames(asRecord(asRecord(context?.volume)?.narrativePlan)?.characterPlan, names);
  collectCharacterCandidateNames(asRecord(asRecord(context?.volumeOutline)?.narrativePlan)?.characterPlan, names);
  return [...names];
}

function collectCharacterCandidateNames(value: unknown, names: Set<string>): void {
  const record = asRecord(value);
  if (record?.newCharacterCandidates) {
    collectCharacterCandidateNames(record.newCharacterCandidates, names);
    return;
  }
  sliceArray(value, 80).forEach((item) => {
    const candidate = asRecord(item);
    addName(names, candidate?.name ?? candidate?.characterName);
  });
}

function addName(names: Set<string>, value: unknown): void {
  const name = optionalText(value);
  if (name) names.add(name);
}

function text(value: unknown, fallback: string): string {
  if (typeof value === 'string') return value.trim() || fallback;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

function optionalText(value: unknown): string | undefined {
  const valueText = text(value, '');
  return valueText || undefined;
}

function requiredText(value: unknown, label: string): string {
  const valueText = optionalText(value);
  if (!valueText) throw new Error(`${label} is required.`);
  return valueText;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()))] : [];
}

function requiredStringArray(value: unknown, label: string): string[] {
  const items = stringArray(value);
  if (!items.length) throw new Error(`${label} is required.`);
  return items;
}

function requiredMinStringArray(value: unknown, minLength: number, label: string): string[] {
  const items = requiredStringArray(value, label);
  if (items.length < minLength) throw new Error(`${label} must contain at least ${minLength} items.`);
  return items;
}

function numberArray(value: unknown): number[] {
  return Array.isArray(value) ? value.map((item) => Number(item)).filter((item) => Number.isInteger(item) && item >= 1) : [];
}

function uniqueNumbers(values: number[]): number[] {
  return [...new Set(values.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value >= 1))];
}

function positiveInt(value: unknown): number | undefined {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isInteger(numeric) && numeric >= 1 ? numeric : undefined;
}

function optionalChapterNo(value: unknown): number | null {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isInteger(numeric) && numeric >= 1 ? numeric : null;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function hasRecordContent(value: unknown): boolean {
  const record = asRecord(value);
  return Boolean(record && Object.keys(record).length > 0);
}

function compactText(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length > maxLength ? normalized.slice(0, maxLength) : normalized;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value);
  if (!Number.isInteger(numeric)) return fallback;
  return Math.min(max, Math.max(min, numeric));
}

function toInputJsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}
