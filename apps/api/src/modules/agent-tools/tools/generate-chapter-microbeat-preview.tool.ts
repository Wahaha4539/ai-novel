import { Injectable } from '@nestjs/common';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import { assertChapterMicroBeats, assertCompleteChapterCraftBrief, type ChapterMicroBeat } from './chapter-craft-brief-contracts';

export interface GenerateChapterMicrobeatPreviewInput {
  craftBrief?: Record<string, unknown>;
  sceneCards?: unknown[];
  storyMaterialCandidates?: unknown[];
  instruction?: string;
  volumeNo?: number;
  chapterNo?: number;
  targetCount?: number;
}

export interface ChapterMicrobeatMaterialRef {
  storyMaterialId: string;
  materialType?: string;
  role: string;
  usage: string;
  sourceTrace?: unknown;
}

export interface GenerateChapterMicrobeatPreviewOutput {
  microBeats: ChapterMicroBeat[];
  materialRefs: ChapterMicrobeatMaterialRef[];
  risks: string[];
  diagnostics: {
    targetCount: number;
    returnedCount: number;
    sceneCardCount: number;
    storyMaterialCandidateCount: number;
  };
  sourceTrace: {
    sourceType: 'chapter_microbeat_preview';
    originTool: 'generate_chapter_microbeat_preview';
    agentRunId: string;
    volumeNo?: number;
    chapterNo?: number;
    materialRefs: ChapterMicrobeatMaterialRef[];
  };
  writePlan: {
    mode: 'preview_only';
    target: 'Chapter.craftBrief.microBeats';
    requiresValidation: true;
    requiresApprovalBeforePersist: true;
  };
}

interface MicrobeatLlmOutput {
  microBeats?: unknown;
  materialRefs?: unknown;
  risks?: unknown;
}

const MICROBEAT_PREVIEW_TIMEOUT_MS = Math.min(DEFAULT_LLM_TIMEOUT_MS, 240_000);

@Injectable()
export class GenerateChapterMicrobeatPreviewTool implements BaseTool<GenerateChapterMicrobeatPreviewInput, GenerateChapterMicrobeatPreviewOutput> {
  name = 'generate_chapter_microbeat_preview';
  description = 'Generate executable microBeats from an existing Chapter.craftBrief without writing prose or modifying the database.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    required: ['craftBrief'],
    properties: {
      craftBrief: { type: 'object' as const },
      sceneCards: { type: 'array' as const, items: { type: 'object' as const } },
      storyMaterialCandidates: { type: 'array' as const, items: { type: 'object' as const } },
      instruction: { type: 'string' as const },
      volumeNo: { type: 'number' as const, minimum: 1, integer: true },
      chapterNo: { type: 'number' as const, minimum: 1, integer: true },
      targetCount: { type: 'number' as const, minimum: 1, maximum: 60, integer: true },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['microBeats', 'materialRefs', 'risks', 'diagnostics', 'sourceTrace', 'writePlan'],
    properties: {
      microBeats: { type: 'array' as const, items: { type: 'object' as const }, minItems: 1 },
      materialRefs: { type: 'array' as const, items: { type: 'object' as const } },
      risks: { type: 'array' as const, items: { type: 'string' as const } },
      diagnostics: { type: 'object' as const },
      sourceTrace: { type: 'object' as const },
      writePlan: { type: 'object' as const },
    },
  };
  allowedModes: Array<'plan' | 'act'> = ['plan', 'act'];
  riskLevel: 'low' = 'low';
  requiresApproval = false;
  sideEffects: string[] = [];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Generate Chapter MicroBeats',
    description: 'Preview a dense action-level microBeat tree for one existing Chapter.craftBrief. This tool never writes and never generates prose.',
    whenToUse: [
      'After a chapter outline/craftBrief exists and needs to be split into executable microBeats before drafting prose.',
      'When selected StoryMaterial candidates should be adapted into a chapter-level beat tree.',
    ],
    whenNotToUse: [
      'Do not use without an existing craftBrief; regenerate or resolve the chapter outline first.',
      'Do not use for final prose generation.',
      'Do not persist from this tool; validate_chapter_microbeats and approved persist_chapter_microbeats must run later.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      craftBrief: { source: 'previous_step', description: 'Existing complete Chapter.craftBrief from chapter outline preview or persisted chapter planning.' },
      sceneCards: { source: 'previous_step', description: 'Optional SceneCard summaries for the same chapter.' },
      storyMaterialCandidates: { source: 'previous_step', description: 'Optional selected StoryMaterial candidates to adapt into microBeats.' },
      instruction: { source: 'user_message', description: 'User request for beat density or focus.' },
      volumeNo: { source: 'resolver', description: 'Structured volume number when available.' },
      chapterNo: { source: 'resolver', description: 'Structured chapter number when available.' },
      targetCount: { source: 'literal', description: 'Requested microBeat count. Output must contain at least this many beats.' },
    },
    examples: [
      {
        user: '把第 3 章细化成 20 个情节点。',
        plan: [
          { tool: 'resolve_chapter', args: { chapterNo: 3 } },
          { tool: 'collect_chapter_context', args: { chapterId: '{{steps.resolve_chapter.output.chapterId}}' } },
          { tool: 'generate_chapter_microbeat_preview', args: { craftBrief: '{{steps.collect_chapter_context.output.chapter.craftBrief}}', chapterNo: 3, targetCount: 20 } },
          { tool: 'validate_chapter_microbeats', args: { preview: '{{steps.generate_chapter_microbeat_preview.output}}' } },
        ],
      },
    ],
    failureHints: [
      { code: 'MISSING_CRAFT_BRIEF', meaning: 'craftBrief is absent or incomplete.', suggestedRepair: 'Generate or load a complete Chapter.craftBrief before microBeat preview.' },
      { code: 'INVALID_MICROBEATS', meaning: 'LLM output is missing required microBeat fields or returned fewer beats than requested.', suggestedRepair: 'Retry generation; do not fill beats with deterministic templates.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'StoryMaterial id'],
      allowedSources: ['StoryMaterial ids from storyMaterialCandidates', 'chapter/volume numbers from structured input'],
    },
  };

  constructor(private readonly llm: LlmGatewayService) {}

  async run(args: GenerateChapterMicrobeatPreviewInput, context: ToolContext): Promise<GenerateChapterMicrobeatPreviewOutput> {
    if (!Object.keys(this.asRecord(args.craftBrief)).length) {
      throw new Error('generate_chapter_microbeat_preview requires an existing craftBrief.');
    }
    assertCompleteChapterCraftBrief(args.craftBrief, { label: 'generate_chapter_microbeat_preview.craftBrief' });
    const craftBrief = this.asRecord(args.craftBrief);
    const sceneCards = this.asRecordArray(args.sceneCards);
    const storyMaterials = this.compactStoryMaterialCandidates(args.storyMaterialCandidates);
    const targetCount = this.targetCount(args.targetCount, craftBrief);

    const { data } = await this.llm.chatJson<MicrobeatLlmOutput>(
      [
        {
          role: 'system',
          content: [
            'You are the AI Novel chapter microBeat planner. Return JSON only, no Markdown.',
            'Generate executable microBeats for the supplied craftBrief. Do not generate prose.',
            'Return exactly this top-level shape: {"microBeats":[...],"materialRefs":[...],"risks":[...]}.',
            'Each microBeat must include beatNo, participants, visibleAction, obstacle, immediateResult, stateDelta, and proseFunction.',
            'stateDelta must contain at least one changed information, relationship, resource, risk, or position item.',
            'proseFunction must be one of: action, dialogue, reveal, payoff, transition, hook.',
            'Do not fill missing craftBrief content. If the input cannot support the requested targetCount, return fewer beats; the backend will fail instead of filling placeholders.',
            'If storyMaterialCandidates is non-empty, materialRefs is mandatory and must include at least one supplied storyMaterialId with role and usage. Do not omit materialRefs.',
            'Do not copy source prose, names, dialogue, or scenes. Adapt only abstract structure into the current project craftBrief.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            instruction: this.text(args.instruction),
            target: { volumeNo: args.volumeNo, chapterNo: args.chapterNo, targetCount },
            craftBrief,
            sceneCards: sceneCards.map((card) => this.compactSceneCard(card)),
            storyMaterialCandidates: storyMaterials,
            requiredMaterialRefIds: storyMaterials.map((material) => this.text(material.id)).filter(Boolean),
            materialRefsContract: storyMaterials.length
              ? 'Return materialRefs with at least one object: {storyMaterialId: one of requiredMaterialRefIds, materialType, role, usage}.'
              : 'Return materialRefs as an empty array.',
          }),
        },
      ],
      {
        appStep: 'generate_chapter_microbeat_preview',
        temperature: 0.1,
        providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
        maxTokens: Math.min(8_000, targetCount * 280 + 1_200),
        timeoutMs: MICROBEAT_PREVIEW_TIMEOUT_MS,
        retries: 0,
        jsonMode: true,
      },
    );

    const microBeats = this.normalizeMicroBeats(data?.microBeats, targetCount);
    const materialRefs = this.normalizeMaterialRefs(data?.materialRefs, storyMaterials);
    return {
      microBeats,
      materialRefs,
      risks: this.stringArray(data?.risks),
      diagnostics: {
        targetCount,
        returnedCount: microBeats.length,
        sceneCardCount: sceneCards.length,
        storyMaterialCandidateCount: storyMaterials.length,
      },
      sourceTrace: {
        sourceType: 'chapter_microbeat_preview',
        originTool: 'generate_chapter_microbeat_preview',
        agentRunId: context.agentRunId,
        volumeNo: args.volumeNo,
        chapterNo: args.chapterNo,
        materialRefs,
      },
      writePlan: {
        mode: 'preview_only',
        target: 'Chapter.craftBrief.microBeats',
        requiresValidation: true,
        requiresApprovalBeforePersist: true,
      },
    };
  }

  private normalizeMicroBeats(value: unknown, targetCount: number): ChapterMicroBeat[] {
    const microBeats = assertChapterMicroBeats(value, {
      label: 'generate_chapter_microbeat_preview.microBeats',
      required: true,
      minItems: targetCount,
      requireStateDelta: true,
    });
    microBeats.forEach((beat, index) => {
      if (beat.beatNo !== index + 1) {
        throw new Error(`generate_chapter_microbeat_preview microBeats must be consecutive from 1; beat ${index + 1} returned beatNo ${beat.beatNo}.`);
      }
    });
    return microBeats;
  }

  private normalizeMaterialRefs(value: unknown, storyMaterials: Array<Record<string, unknown>>): ChapterMicrobeatMaterialRef[] {
    const refs = this.asRecordArray(value);
    if (!storyMaterials.length) {
      if (refs.length) throw new Error('generate_chapter_microbeat_preview materialRefs require upstream storyMaterialCandidates.');
      return [];
    }
    if (!refs.length) throw new Error('generate_chapter_microbeat_preview must return materialRefs when storyMaterialCandidates are provided.');
    const materialById = new Map(storyMaterials.map((item) => [this.text(item.id), item]));
    return refs.map((ref, index) => {
      const storyMaterialId = this.requiredText(ref.storyMaterialId, `materialRefs[${index}].storyMaterialId`);
      const material = materialById.get(storyMaterialId);
      if (!material) throw new Error(`materialRefs[${index}].storyMaterialId is outside storyMaterialCandidates: ${storyMaterialId}`);
      return {
        storyMaterialId,
        materialType: this.text(ref.materialType) || this.text(material.materialType),
        role: this.requiredText(ref.role, `materialRefs[${index}].role`),
        usage: this.requiredText(ref.usage, `materialRefs[${index}].usage`),
        sourceTrace: ref.sourceTrace ?? material.sourceTrace ?? {},
      };
    });
  }

  private targetCount(value: unknown, craftBrief: Record<string, unknown>): number {
    if (value !== undefined && value !== null && value !== '') {
      const numeric = Number(value);
      if (!Number.isInteger(numeric) || numeric < 1 || numeric > 60) throw new Error('targetCount must be an integer between 1 and 60.');
      return numeric;
    }
    return Math.max(3, this.stringArray(craftBrief.actionBeats).length);
  }

  private compactStoryMaterialCandidates(value: unknown): Array<Record<string, unknown>> {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new Error('storyMaterialCandidates must be an array.');
    if (value.length > 5) throw new Error('storyMaterialCandidates cannot exceed 5 items.');
    return value.map((item, index) => {
      const record = this.asRecord(item);
      if (!Object.keys(record).length) throw new Error(`storyMaterialCandidates[${index}] must be an object.`);
      const id = this.text(record.id) || this.text(record.storyMaterialId);
      if (!id) throw new Error(`storyMaterialCandidates[${index}].id is required.`);
      return {
        id,
        materialType: this.text(record.materialType),
        title: this.text(record.title),
        summary: this.truncate(this.text(record.summary), 900),
        structure: record.structure ?? {},
        fitCriteria: record.fitCriteria ?? {},
        risks: record.risks ?? [],
        usage: this.text(record.usage),
        reason: this.text(record.reason),
        sourceTrace: record.sourceTrace ?? {},
      };
    });
  }

  private compactSceneCard(card: Record<string, unknown>): Record<string, unknown> {
    return {
      id: card.id,
      sceneNo: card.sceneNo,
      location: card.location,
      participants: card.participants,
      goal: card.goal,
      conflict: card.conflict,
      outcome: card.outcome,
    };
  }

  private requiredText(value: unknown, path: string): string {
    const item = this.text(value);
    if (!item) throw new Error(`${path} is required.`);
    return item;
  }

  private text(value: unknown): string {
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return '';
  }

  private stringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.map((item) => this.text(item)).filter(Boolean) : [];
  }

  private asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  }

  private asRecordArray(value: unknown): Array<Record<string, unknown>> {
    return Array.isArray(value) ? value.map((item) => this.asRecord(item)).filter((item) => Object.keys(item).length > 0) : [];
  }

  private truncate(value: string, maxLength: number): string {
    return value.length > maxLength ? `${value.slice(0, maxLength)}...` : value;
  }
}
