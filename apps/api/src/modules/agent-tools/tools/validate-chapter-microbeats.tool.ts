import { Injectable } from '@nestjs/common';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import { assertChapterMicroBeats, assertCompleteChapterCraftBrief, type ChapterMicroBeat } from './chapter-craft-brief-contracts';
import type { ChapterMicrobeatMaterialRef, GenerateChapterMicrobeatPreviewOutput } from './generate-chapter-microbeat-preview.tool';

export interface ValidateChapterMicrobeatsInput {
  preview?: GenerateChapterMicrobeatPreviewOutput;
  microBeats?: unknown;
  craftBrief?: Record<string, unknown>;
  materialRefs?: unknown;
  taskContext?: Record<string, unknown>;
  allowRegenerate?: boolean;
}

export interface ChapterMicrobeatReviewIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  beatNo?: number;
  targetRef?: string;
}

export interface ChapterMicrobeatBeatReview {
  beatNo: number;
  valid: boolean;
  issues: ChapterMicrobeatReviewIssue[];
  risks: string[];
}

export interface ValidateChapterMicrobeatsOutput {
  valid: true;
  microBeats: ChapterMicroBeat[];
  materialRefs: ChapterMicrobeatMaterialRef[];
  issues: ChapterMicrobeatReviewIssue[];
  risks: string[];
  beatReviews: ChapterMicrobeatBeatReview[];
  regenerated: boolean;
  attempts: number;
  diagnostics: {
    beatCount: number;
    materialRefCount: number;
    hasCraftBrief: boolean;
    rubricIssueCount: number;
  };
  sourceTrace: {
    sourceType: 'chapter_microbeat_validation';
    originTool: 'validate_chapter_microbeats';
    agentRunId: string;
    previewSourceTrace?: unknown;
    regenerated: boolean;
    attempts: number;
  };
  writeGate: {
    readyToPersist: true;
    nextRequiredTools: ['persist_chapter_microbeats'];
    requiresApprovalBeforePersist: true;
  };
}

interface MicrobeatRubricOutput {
  valid?: unknown;
  issues?: unknown;
  risks?: unknown;
  beatReviews?: unknown;
}

interface MicrobeatRegenerateOutput {
  microBeats?: unknown;
  risks?: unknown;
}

interface NormalizedMicrobeatInput {
  microBeats: ChapterMicroBeat[];
  materialRefs: ChapterMicrobeatMaterialRef[];
  craftBrief?: Record<string, unknown>;
  previewSourceTrace?: unknown;
}

const VALIDATE_CHAPTER_MICROBEATS_TIMEOUT_MS = Math.min(DEFAULT_LLM_TIMEOUT_MS, 180_000);
const MICROBEAT_ISSUE_SEVERITIES = ['error', 'warning'] as const;

@Injectable()
export class ValidateChapterMicrobeatsTool implements BaseTool<ValidateChapterMicrobeatsInput, ValidateChapterMicrobeatsOutput> {
  name = 'validate_chapter_microbeats';
  description = 'Validate chapter microBeats with deterministic structure checks and an LLM rubric for execution density, continuity, and state-change coverage.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      preview: { type: 'object' as const },
      microBeats: { type: 'array' as const, items: { type: 'object' as const } },
      craftBrief: { type: 'object' as const },
      materialRefs: { type: 'array' as const, items: { type: 'object' as const } },
      taskContext: { type: 'object' as const },
      allowRegenerate: { type: 'boolean' as const },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['valid', 'microBeats', 'materialRefs', 'issues', 'risks', 'beatReviews', 'regenerated', 'attempts', 'diagnostics', 'sourceTrace', 'writeGate'],
    properties: {
      valid: { type: 'boolean' as const },
      microBeats: { type: 'array' as const, items: { type: 'object' as const } },
      materialRefs: { type: 'array' as const, items: { type: 'object' as const } },
      issues: { type: 'array' as const, items: { type: 'object' as const } },
      risks: { type: 'array' as const, items: { type: 'string' as const } },
      beatReviews: { type: 'array' as const, items: { type: 'object' as const } },
      regenerated: { type: 'boolean' as const },
      attempts: { type: 'number' as const },
      diagnostics: { type: 'object' as const },
      sourceTrace: { type: 'object' as const },
      writeGate: { type: 'object' as const },
    },
  };
  allowedModes: Array<'plan' | 'act'> = ['plan', 'act'];
  riskLevel: 'low' = 'low';
  requiresApproval = false;
  sideEffects: string[] = [];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Validate Chapter MicroBeats',
    description: 'Checks microBeat structure and asks an LLM rubric to judge action density, continuity, state-delta coverage, and prose executability. It never persists rows.',
    whenToUse: [
      'After generate_chapter_microbeat_preview and before persist_chapter_microbeats.',
      'When chapter microBeats need quality validation without generating prose.',
    ],
    whenNotToUse: [
      'Do not use without generated microBeats.',
      'Do not use as a keyword classifier for writing style.',
      'Do not persist from this tool; an approved persist_chapter_microbeats step is required later.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      preview: { source: 'previous_step', resolverTool: 'generate_chapter_microbeat_preview', description: 'Full microBeat preview output to validate.' },
      microBeats: { source: 'previous_step', description: 'MicroBeats array when the preview wrapper is unavailable.' },
      craftBrief: { source: 'previous_step', description: 'Optional Chapter.craftBrief for rubric coverage review.' },
      materialRefs: { source: 'previous_step', description: 'Optional StoryMaterial refs from preview output.' },
      taskContext: { source: 'previous_step', description: 'Optional project/chapter context for LLM rubric review.' },
      allowRegenerate: { source: 'literal', description: 'Defaults to true. When true, one LLM regeneration is allowed if rubric quality fails.' },
    },
    examples: [
      {
        user: '检查第 3 章的情节点能不能写正文。',
        plan: [
          { tool: 'generate_chapter_microbeat_preview', args: { craftBrief: '{{steps.resolve_chapter.output.chapter.craftBrief}}', chapterNo: 3 } },
          { tool: 'validate_chapter_microbeats', args: { preview: '{{steps.generate_chapter_microbeat_preview.output}}' } },
          { tool: 'persist_chapter_microbeats', args: { validation: '{{steps.validate_chapter_microbeats.output}}' } },
        ],
      },
    ],
    failureHints: [
      { code: 'INVALID_MICROBEAT_STRUCTURE', meaning: 'A microBeat is missing participants, action, obstacle, result, stateDelta, or valid proseFunction.', suggestedRepair: 'Regenerate microBeats; do not fill missing beats with templates.' },
      { code: 'LLM_RUBRIC_FAILED', meaning: 'The quality rubric failed after one regeneration or regeneration was disabled.', suggestedRepair: 'Regenerate with a narrower craftBrief or more concrete SceneCards.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'chapterId', 'StoryMaterial id'],
      allowedSources: ['microBeat beatNo from preview output', 'materialRefs from generate_chapter_microbeat_preview output'],
    },
  };

  constructor(private readonly llm: LlmGatewayService) {}

  async run(args: ValidateChapterMicrobeatsInput, context: ToolContext): Promise<ValidateChapterMicrobeatsOutput> {
    const initial = this.extractInput(args);
    const firstReview = await this.review(initial, args.taskContext, context, 'validate_chapter_microbeats_rubric');
    if (this.rubricAccepts(firstReview, initial.microBeats)) {
      return this.acceptedOutput(initial, firstReview, context, false, 1);
    }

    if (args.allowRegenerate === false) {
      throw new Error(`validate_chapter_microbeats rubric failed: ${this.issueSummary(firstReview, initial.microBeats)}`);
    }

    const regenerated = await this.regenerate(initial, firstReview, args.taskContext, context);
    const secondReview = await this.review(regenerated, args.taskContext, context, 'validate_chapter_microbeats_regenerated_rubric');
    if (!this.rubricAccepts(secondReview, regenerated.microBeats)) {
      throw new Error(`validate_chapter_microbeats rubric failed after one regeneration: ${this.issueSummary(secondReview, regenerated.microBeats)}`);
    }
    return this.acceptedOutput(regenerated, secondReview, context, true, 2);
  }

  private extractInput(args: ValidateChapterMicrobeatsInput): NormalizedMicrobeatInput {
    if (args.preview) {
      if (args.preview.writePlan?.target !== 'Chapter.craftBrief.microBeats' || args.preview.writePlan?.requiresApprovalBeforePersist !== true) {
        throw new Error('microBeat preview has an invalid writePlan.');
      }
      const craftBrief = this.optionalCraftBrief(args.craftBrief);
      return {
        microBeats: this.normalizeMicroBeats(args.preview.microBeats, 1),
        materialRefs: this.normalizeMaterialRefs(args.preview.materialRefs),
        craftBrief,
        previewSourceTrace: args.preview.sourceTrace,
      };
    }
    if (args.microBeats) {
      return {
        microBeats: this.normalizeMicroBeats(args.microBeats, 1),
        materialRefs: this.normalizeMaterialRefs(args.materialRefs),
        craftBrief: this.optionalCraftBrief(args.craftBrief),
      };
    }
    throw new Error('validate_chapter_microbeats requires preview or microBeats.');
  }

  private normalizeMicroBeats(value: unknown, minItems: number): ChapterMicroBeat[] {
    const microBeats = assertChapterMicroBeats(value, {
      label: 'validate_chapter_microbeats.microBeats',
      required: true,
      minItems,
      requireStateDelta: true,
    });
    microBeats.forEach((beat, index) => {
      if (beat.beatNo !== index + 1) {
        throw new Error(`validate_chapter_microbeats microBeats must be consecutive from 1; beat ${index + 1} returned beatNo ${beat.beatNo}.`);
      }
    });
    return microBeats;
  }

  private normalizeMaterialRefs(value: unknown): ChapterMicrobeatMaterialRef[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new Error('validate_chapter_microbeats materialRefs must be an array.');
    return value.map((raw, index) => {
      const ref = this.requiredRecord(raw, `materialRefs[${index}]`);
      return {
        storyMaterialId: this.requiredText(ref.storyMaterialId, `materialRefs[${index}].storyMaterialId`),
        materialType: this.optionalText(ref.materialType),
        role: this.requiredText(ref.role, `materialRefs[${index}].role`),
        usage: this.requiredText(ref.usage, `materialRefs[${index}].usage`),
        sourceTrace: ref.sourceTrace ?? {},
      };
    });
  }

  private optionalCraftBrief(value: unknown): Record<string, unknown> | undefined {
    if (value === undefined || value === null) return undefined;
    assertCompleteChapterCraftBrief(value, { label: 'validate_chapter_microbeats.craftBrief' });
    return this.requiredRecord(value, 'craftBrief');
  }

  private async review(
    input: NormalizedMicrobeatInput,
    taskContext: Record<string, unknown> | undefined,
    context: ToolContext,
    appStep: string,
  ): Promise<MicrobeatRubricOutput> {
    const { data } = await this.llm.chatJson<MicrobeatRubricOutput>(
      [
        {
          role: 'system',
          content: [
            'You are the AI Novel chapter microBeat quality reviewer. Return JSON only, no Markdown.',
            'Review creative execution quality using an LLM rubric. The backend only enforces structure and explicit valid/issues fields.',
            'Return exactly this top-level shape: {"valid":boolean,"issues":[...],"risks":[...],"beatReviews":[...]}.',
            'Each beatReviews item must include beatNo, valid, issues, and risks.',
            'Each issue must include severity ("error" or "warning"), code, message, and optional beatNo/targetRef.',
            'Rubric checks: action density, continuity with craftBrief, coverage of actionBeats and sceneBeats, concrete stateDelta coverage, and whether each beat is executable as prose without filler.',
            'Do not use keyword blacklists or style buzzwords. Judge semantics directly and return structured issues located by beatNo where applicable.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            projectId: context.projectId,
            craftBrief: input.craftBrief ?? {},
            microBeats: input.microBeats,
            materialRefs: input.materialRefs,
            taskContext: taskContext ?? {},
          }),
        },
      ],
      {
        appStep,
        temperature: 0.1,
        providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
        maxTokens: Math.min(5_000, input.microBeats.length * 420 + 1_200),
        timeoutMs: VALIDATE_CHAPTER_MICROBEATS_TIMEOUT_MS,
        retries: 0,
        jsonMode: true,
      },
    );
    this.assertRubricShape(data);
    return data;
  }

  private async regenerate(
    input: NormalizedMicrobeatInput,
    review: MicrobeatRubricOutput,
    taskContext: Record<string, unknown> | undefined,
    context: ToolContext,
  ): Promise<NormalizedMicrobeatInput> {
    const { data } = await this.llm.chatJson<MicrobeatRegenerateOutput>(
      [
        {
          role: 'system',
          content: [
            'You are the AI Novel chapter microBeat regeneration assistant. Return JSON only, no Markdown.',
            'Regenerate the supplied microBeats to fix rubric issues. Do not generate prose and do not fill deterministic templates.',
            'Return exactly this top-level shape: {"microBeats":[...],"risks":[...]}.',
            'Each microBeat must include beatNo, participants, visibleAction, obstacle, immediateResult, stateDelta, and proseFunction.',
            'Keep the same beat count or more. Preserve StoryMaterial refs as upstream references; do not invent new StoryMaterial ids.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            projectId: context.projectId,
            craftBrief: input.craftBrief ?? {},
            microBeats: input.microBeats,
            materialRefs: input.materialRefs,
            review,
            taskContext: taskContext ?? {},
          }),
        },
      ],
      {
        appStep: 'validate_chapter_microbeats_regenerate',
        temperature: 0.1,
        providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
        maxTokens: Math.min(6_000, input.microBeats.length * 520 + 1_200),
        timeoutMs: VALIDATE_CHAPTER_MICROBEATS_TIMEOUT_MS,
        retries: 0,
        jsonMode: true,
      },
    );
    return {
      ...input,
      microBeats: this.normalizeMicroBeats(data?.microBeats, input.microBeats.length),
    };
  }

  private acceptedOutput(
    input: NormalizedMicrobeatInput,
    review: MicrobeatRubricOutput,
    context: ToolContext,
    regenerated: boolean,
    attempts: number,
  ): ValidateChapterMicrobeatsOutput {
    const issues = this.issues(review.issues, 'rubric.issues');
    const beatReviews = this.beatReviews(review.beatReviews, input.microBeats);
    const risks = [...new Set([...this.stringArray(review.risks), ...beatReviews.flatMap((item) => item.risks)])];
    const allIssues = [
      ...issues,
      ...beatReviews.flatMap((item) => item.issues.map((issue) => ({ ...issue, beatNo: issue.beatNo ?? item.beatNo }))),
    ];
    return {
      valid: true,
      microBeats: input.microBeats,
      materialRefs: input.materialRefs,
      issues: allIssues,
      risks,
      beatReviews,
      regenerated,
      attempts,
      diagnostics: {
        beatCount: input.microBeats.length,
        materialRefCount: input.materialRefs.length,
        hasCraftBrief: Boolean(input.craftBrief),
        rubricIssueCount: allIssues.length,
      },
      sourceTrace: {
        sourceType: 'chapter_microbeat_validation',
        originTool: 'validate_chapter_microbeats',
        agentRunId: context.agentRunId,
        previewSourceTrace: input.previewSourceTrace,
        regenerated,
        attempts,
      },
      writeGate: {
        readyToPersist: true,
        nextRequiredTools: ['persist_chapter_microbeats'],
        requiresApprovalBeforePersist: true,
      },
    };
  }

  private rubricAccepts(review: MicrobeatRubricOutput, microBeats: ChapterMicroBeat[]): boolean {
    if (review.valid !== true) return false;
    const issues = this.issues(review.issues, 'rubric.issues');
    const beatReviews = this.beatReviews(review.beatReviews, microBeats);
    return issues.every((issue) => issue.severity !== 'error')
      && beatReviews.every((item) => item.valid === true && item.issues.every((issue) => issue.severity !== 'error'));
  }

  private assertRubricShape(review: MicrobeatRubricOutput): void {
    if (typeof review?.valid !== 'boolean') throw new Error('validate_chapter_microbeats rubric.valid must be boolean.');
    this.issues(review.issues, 'rubric.issues');
    if (!Array.isArray(review.beatReviews)) throw new Error('validate_chapter_microbeats rubric.beatReviews must be an array.');
  }

  private beatReviews(value: unknown, microBeats: ChapterMicroBeat[]): ChapterMicrobeatBeatReview[] {
    if (value === undefined || value === null) throw new Error('rubric.beatReviews must be an array.');
    if (!Array.isArray(value)) throw new Error('rubric.beatReviews must be an array when provided.');
    const knownBeatNos = new Set(microBeats.map((beat) => beat.beatNo));
    const reviews = value.map((raw, index) => {
      const record = this.requiredRecord(raw, `rubric.beatReviews[${index}]`);
      const beatNo = this.positiveInt(record.beatNo, `rubric.beatReviews[${index}].beatNo`);
      if (!knownBeatNos.has(beatNo)) throw new Error(`rubric.beatReviews[${index}].beatNo is not in microBeats: ${beatNo}`);
      if (typeof record.valid !== 'boolean') throw new Error(`rubric.beatReviews[${index}].valid must be boolean.`);
      return {
        beatNo,
        valid: record.valid,
        issues: this.issues(record.issues, `rubric.beatReviews[${index}].issues`, beatNo),
        risks: this.stringArray(record.risks),
      };
    });
    if (reviews.length !== microBeats.length) {
      throw new Error(`rubric.beatReviews must include one review per microBeat; received ${reviews.length}/${microBeats.length}.`);
    }
    return reviews;
  }

  private issues(value: unknown, path: string, fallbackBeatNo?: number): ChapterMicrobeatReviewIssue[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new Error(`${path} must be an array.`);
    return value.map((raw, index) => {
      const record = this.requiredRecord(raw, `${path}[${index}]`);
      const severity = this.requiredText(record.severity, `${path}[${index}].severity`) as ChapterMicrobeatReviewIssue['severity'];
      if (!(MICROBEAT_ISSUE_SEVERITIES as readonly string[]).includes(severity)) {
        throw new Error(`${path}[${index}].severity must be error or warning.`);
      }
      const beatNo = record.beatNo === undefined || record.beatNo === null ? fallbackBeatNo : this.positiveInt(record.beatNo, `${path}[${index}].beatNo`);
      return {
        severity,
        code: this.requiredText(record.code, `${path}[${index}].code`),
        message: this.requiredText(record.message, `${path}[${index}].message`),
        beatNo,
        targetRef: this.optionalText(record.targetRef),
      };
    });
  }

  private issueSummary(review: MicrobeatRubricOutput, microBeats: ChapterMicroBeat[]): string {
    const issues = [
      ...this.issues(review.issues, 'rubric.issues'),
      ...this.beatReviews(review.beatReviews, microBeats).flatMap((item) => item.issues),
    ];
    return issues.map((issue) => [issue.beatNo ? `beat ${issue.beatNo}` : undefined, issue.message].filter(Boolean).join(': ')).filter(Boolean).join('; ') || 'rubric returned valid=false';
  }

  private requiredRecord(value: unknown, path: string): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${path} must be an object.`);
    return value as Record<string, unknown>;
  }

  private requiredText(value: unknown, path: string): string {
    const text = this.optionalText(value);
    if (!text) throw new Error(`${path} is required.`);
    return text;
  }

  private optionalText(value: unknown): string | undefined {
    if (typeof value === 'string') {
      const text = value.trim();
      return text ? text : undefined;
    }
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return undefined;
  }

  private positiveInt(value: unknown, path: string): number {
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric < 1) throw new Error(`${path} must be a positive integer.`);
    return numeric;
  }

  private stringArray(value: unknown): string[] {
    if (typeof value === 'string' && value.trim()) return [value.trim()];
    return Array.isArray(value)
      ? [...new Set(value.map((item) => this.optionalText(item)).filter((item): item is string => Boolean(item)))]
      : [];
  }
}
