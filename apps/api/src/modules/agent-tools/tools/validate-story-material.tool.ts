import { Injectable } from '@nestjs/common';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import { MarketResearchService } from '../../market-research/market-research.service';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import type {
  GenerateStoryMaterialPreviewOutput,
  StoryMaterialPreviewCandidate,
  StoryMaterialType,
} from './generate-story-material-preview.tool';

export interface ValidateStoryMaterialInput {
  preview?: GenerateStoryMaterialPreviewOutput;
  candidate?: StoryMaterialPreviewCandidate;
  candidates?: StoryMaterialPreviewCandidate[];
  taskContext?: Record<string, unknown>;
  allowRegenerate?: boolean;
}

export interface StoryMaterialReviewIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  targetRef?: string;
  candidateId?: string;
}

export interface StoryMaterialCandidateValidation {
  candidateId: string;
  title: string;
  materialType: StoryMaterialType;
  status: 'accepted';
  issues: StoryMaterialReviewIssue[];
  risks: string[];
}

export interface ValidateStoryMaterialOutput {
  valid: true;
  acceptedCandidateIds: string[];
  rejectedCandidateIds: string[];
  candidates: StoryMaterialPreviewCandidate[];
  results: StoryMaterialCandidateValidation[];
  issues: StoryMaterialReviewIssue[];
  risks: string[];
  regenerated: boolean;
  attempts: number;
  writeGate: {
    readyToPersist: true;
    nextRequiredTools: string[];
    requiresApprovalBeforePersist: true;
  };
}

interface StoryMaterialRubricOutput {
  valid?: unknown;
  issues?: unknown;
  risks?: unknown;
  candidateReviews?: unknown;
}

interface StoryMaterialRegenerateOutput {
  candidates?: unknown;
}

interface RubricCandidateReview {
  candidateId?: unknown;
  valid?: unknown;
  issues?: unknown;
  risks?: unknown;
}

const VALIDATE_STORY_MATERIAL_TIMEOUT_MS = Math.min(DEFAULT_LLM_TIMEOUT_MS, 180_000);
const STORY_MATERIAL_TYPES: StoryMaterialType[] = [
  'setting_formula',
  'character_formula',
  'power_system_formula',
  'plot_unit',
  'pacing_pattern',
  'microbeat_tree',
];
const ISSUE_SEVERITIES = ['error', 'warning'] as const;

@Injectable()
export class ValidateStoryMaterialTool implements BaseTool<ValidateStoryMaterialInput, ValidateStoryMaterialOutput> {
  name = 'validate_story_material';
  description = 'Validate StoryMaterial preview candidates with deterministic structure/source checks and an LLM abstraction-quality rubric.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      preview: { type: 'object' as const },
      candidate: { type: 'object' as const },
      candidates: { type: 'array' as const, items: { type: 'object' as const } },
      taskContext: { type: 'object' as const },
      allowRegenerate: { type: 'boolean' as const },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['valid', 'acceptedCandidateIds', 'rejectedCandidateIds', 'candidates', 'results', 'issues', 'risks', 'regenerated', 'attempts', 'writeGate'],
    properties: {
      valid: { type: 'boolean' as const },
      acceptedCandidateIds: { type: 'array' as const, items: { type: 'string' as const } },
      rejectedCandidateIds: { type: 'array' as const, items: { type: 'string' as const } },
      candidates: { type: 'array' as const, items: { type: 'object' as const } },
      results: { type: 'array' as const, items: { type: 'object' as const } },
      issues: { type: 'array' as const, items: { type: 'object' as const } },
      risks: { type: 'array' as const, items: { type: 'string' as const } },
      regenerated: { type: 'boolean' as const },
      attempts: { type: 'number' as const },
      writeGate: { type: 'object' as const },
    },
  };
  allowedModes: Array<'plan' | 'act'> = ['plan', 'act'];
  riskLevel: 'low' = 'low';
  requiresApproval = false;
  sideEffects: string[] = [];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Validate Story Material',
    description: 'Check StoryMaterial preview structure, sourceNoteIds, and LLM rubric quality. If quality fails, the tool may ask the LLM to regenerate once; no deterministic fallback is allowed.',
    whenToUse: [
      'After generate_story_material_preview and before persist_story_material.',
      'When StoryMaterial candidates need abstraction, portability, plot-function, and copyright-risk review.',
    ],
    whenNotToUse: [
      'Do not use for chapter prose review.',
      'Do not use as a keyword blacklist or deterministic creative-semantic classifier.',
      'Do not persist from this tool; approved persist_story_material is required later.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      preview: { source: 'previous_step', resolverTool: 'generate_story_material_preview', description: 'Full StoryMaterial preview output to validate.' },
      candidate: { source: 'previous_step', description: 'Single candidate when selected explicitly.' },
      candidates: { source: 'previous_step', description: 'Candidate array when preview wrapper is unavailable.' },
      taskContext: { source: 'previous_step', description: 'Optional project/task context for LLM rubric review.' },
      allowRegenerate: { source: 'literal', description: 'Defaults to true. When true, one LLM regeneration is allowed if the rubric fails.' },
    },
    examples: [
      {
        user: '校验这些故事素材，能过就准备写入。',
        plan: [
          { tool: 'validate_story_material', args: { preview: '{{steps.generate_story_material_preview.output}}' } },
          { tool: 'persist_story_material', args: { validation: '{{steps.validate_story_material.output}}' } },
        ],
      },
    ],
    failureHints: [
      { code: 'INVALID_STORY_MATERIAL_STRUCTURE', meaning: 'A candidate is missing required structure, sourceNoteIds, or material-specific fields.', suggestedRepair: 'Regenerate the preview; do not fill plot structures in code.' },
      { code: 'LLM_RUBRIC_FAILED', meaning: 'The rubric failed and either regeneration was disabled or one regeneration still failed.', suggestedRepair: 'Retry with better deconstruction notes or narrower material type.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'StoryMaterial id', 'DeconstructionNote id'],
      allowedSources: ['sourceNoteIds from existing project DeconstructionNote rows', 'candidateId from preview/regeneration output'],
    },
  };

  constructor(
    private readonly llm: LlmGatewayService,
    private readonly marketResearchService: MarketResearchService,
  ) {}

  async run(args: ValidateStoryMaterialInput, context: ToolContext): Promise<ValidateStoryMaterialOutput> {
    const initial = this.extractCandidates(args);
    const normalized = initial.map((candidate, index) => this.validateCandidateStructure(candidate, index));
    await this.assertSourceNotesExist(normalized, context);
    const firstReview = await this.review(normalized, args.taskContext, context, 'validate_story_material_rubric');
    if (this.rubricAccepts(firstReview)) {
      return this.acceptedOutput(normalized, firstReview, false, 1);
    }

    if (args.allowRegenerate === false) {
      throw new Error(`validate_story_material rubric failed: ${this.issueSummary(firstReview)}`);
    }

    const regenerated = await this.regenerate(normalized, firstReview, args.taskContext, context);
    const normalizedRegenerated = regenerated.map((candidate, index) => this.validateCandidateStructure(candidate, index));
    await this.assertSourceNotesExist(normalizedRegenerated, context);
    const secondReview = await this.review(normalizedRegenerated, args.taskContext, context, 'validate_story_material_regenerated_rubric');
    if (!this.rubricAccepts(secondReview)) {
      throw new Error(`validate_story_material rubric failed after one regeneration: ${this.issueSummary(secondReview)}`);
    }
    return this.acceptedOutput(normalizedRegenerated, secondReview, true, 2);
  }

  private extractCandidates(args: ValidateStoryMaterialInput): StoryMaterialPreviewCandidate[] {
    if (args.preview) {
      const preview = this.requiredRecord(args.preview, 'preview') as unknown as GenerateStoryMaterialPreviewOutput;
      if (!Array.isArray(preview.candidates)) throw new Error('preview.candidates must be an array.');
      if (!preview.writePlan?.requiresApprovalBeforePersist) {
        throw new Error('preview.writePlan.requiresApprovalBeforePersist must be true.');
      }
      return preview.candidates;
    }
    if (args.candidate) return [args.candidate];
    if (args.candidates) {
      if (!Array.isArray(args.candidates)) throw new Error('candidates must be an array.');
      return args.candidates;
    }
    throw new Error('validate_story_material requires preview, candidate, or candidates.');
  }

  private validateCandidateStructure(candidate: unknown, index: number): StoryMaterialPreviewCandidate {
    const record = this.requiredRecord(candidate, `candidates[${index}]`);
    const candidateId = this.requiredText(record.candidateId, `candidates[${index}].candidateId`);
    const materialType = this.materialType(record.materialType, `candidates[${index}].materialType`);
    const title = this.requiredText(record.title, `candidates[${index}].title`);
    const summary = this.requiredText(record.summary, `candidates[${index}].summary`, 20);
    const structure = this.nonEmptyRecord(record.structure, `candidates[${index}].structure`);
    this.validateMaterialStructure(materialType, structure, `candidates[${index}].structure`);
    const sourceNoteIds = this.nonEmptyStringArray(record.sourceNoteIds, `candidates[${index}].sourceNoteIds`);
    const sourceTrace = this.nonEmptyRecord(record.sourceTrace, `candidates[${index}].sourceTrace`);
    if (record.status !== 'draft') throw new Error(`candidates[${index}].status must be draft.`);
    return {
      candidateId,
      materialType,
      title,
      platformTarget: this.optionalText(record.platformTarget),
      genreTags: this.stringArray(record.genreTags),
      summary,
      structure,
      fitCriteria: this.record(record.fitCriteria) ?? {},
      risks: this.stringArray(record.risks),
      sourceNoteIds,
      sourceTrace: sourceTrace as unknown as StoryMaterialPreviewCandidate['sourceTrace'],
      status: 'draft',
    };
  }

  private async assertSourceNotesExist(candidates: StoryMaterialPreviewCandidate[], context: ToolContext) {
    const ids = [...new Set(candidates.flatMap((candidate) => candidate.sourceNoteIds))];
    for (const noteId of ids) {
      await this.marketResearchService.getDeconstructionNote(context.projectId, noteId);
    }
  }

  private async review(
    candidates: StoryMaterialPreviewCandidate[],
    taskContext: Record<string, unknown> | undefined,
    context: ToolContext,
    appStep: string,
  ): Promise<StoryMaterialRubricOutput> {
    const { data } = await this.llm.chatJson<StoryMaterialRubricOutput>(
      [
        {
          role: 'system',
          content: [
            'You are the AI Novel StoryMaterial quality reviewer. Return JSON only, no Markdown.',
            'Review creative semantics using an LLM rubric. The backend only enforces structure, source ids, and explicit valid/issues fields.',
            'Return exactly this top-level shape: {"valid":boolean,"issues":[...],"risks":[...],"candidateReviews":[...]}.',
            'Each candidateReviews item must include candidateId, valid, issues, and risks.',
            'Each issue must include severity ("error" or "warning"), code, message, and optional targetRef/candidateId.',
            'Rubric checks: abstraction level, portability to a new project, complete plot function, source-proximity concerns, and whether plot_unit or microbeat_tree structure can drive later planning without prose copying.',
            'Do not use keyword blacklists. Judge semantic risk and abstraction quality directly and return structured issues.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            projectId: context.projectId,
            candidates,
            taskContext: taskContext ?? {},
          }),
        },
      ],
      {
        appStep,
        temperature: 0.1,
        providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
        maxTokens: Math.min(4_500, candidates.length * 520 + 1_000),
        timeoutMs: VALIDATE_STORY_MATERIAL_TIMEOUT_MS,
        retries: 0,
        jsonMode: true,
      },
    );
    this.assertRubricShape(data);
    return data;
  }

  private async regenerate(
    candidates: StoryMaterialPreviewCandidate[],
    review: StoryMaterialRubricOutput,
    taskContext: Record<string, unknown> | undefined,
    context: ToolContext,
  ): Promise<StoryMaterialPreviewCandidate[]> {
    const { data } = await this.llm.chatJson<StoryMaterialRegenerateOutput>(
      [
        {
          role: 'system',
          content: [
            'You are the AI Novel StoryMaterial regeneration assistant. Return JSON only, no Markdown.',
            'Regenerate StoryMaterial candidates to fix the supplied rubric issues. Do not fill templates deterministically.',
            'Return exactly this top-level shape: {"candidates":[...]}.',
            'Keep sourceNoteIds from the original candidates. Keep output abstract and portable.',
            'plot_unit.structure and microbeat_tree.structure must satisfy the same required fields as the preview tool.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({ candidates, review, taskContext: taskContext ?? {}, projectId: context.projectId }),
        },
      ],
      {
        appStep: 'validate_story_material_regenerate',
        temperature: 0.1,
        providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
        maxTokens: Math.min(5_500, candidates.length * 720 + 1_200),
        timeoutMs: VALIDATE_STORY_MATERIAL_TIMEOUT_MS,
        retries: 0,
        jsonMode: true,
      },
    );
    if (!Array.isArray(data?.candidates)) throw new Error('validate_story_material regeneration output must include candidates array.');
    if (data.candidates.length < candidates.length) {
      throw new Error(`validate_story_material regeneration returned ${data.candidates.length} candidates, fewer than original ${candidates.length}.`);
    }
    return data.candidates.slice(0, candidates.length).map((raw, index) => {
      const record = this.requiredRecord(raw, `regenerated.candidates[${index}]`);
      const original = candidates[index];
      return {
        candidateId: this.optionalText(record.candidateId) ?? original.candidateId,
        materialType: this.materialType(record.materialType, `regenerated.candidates[${index}].materialType`),
        title: this.requiredText(record.title, `regenerated.candidates[${index}].title`),
        platformTarget: this.optionalText(record.platformTarget) ?? original.platformTarget,
        genreTags: this.stringArray(record.genreTags).length ? this.stringArray(record.genreTags) : original.genreTags,
        summary: this.requiredText(record.summary, `regenerated.candidates[${index}].summary`, 20),
        structure: this.requiredRecord(record.structure, `regenerated.candidates[${index}].structure`),
        fitCriteria: this.record(record.fitCriteria) ?? original.fitCriteria,
        risks: this.stringArray(record.risks),
        sourceNoteIds: this.nonEmptyStringArray(record.sourceNoteIds, `regenerated.candidates[${index}].sourceNoteIds`),
        sourceTrace: {
          ...original.sourceTrace,
          regeneratedByTool: 'validate_story_material',
          regenerateAgentRunId: context.agentRunId,
          regenerationAttempt: 1,
          priorIssues: this.issues(review.issues, 'review.issues'),
        },
        status: 'draft',
      };
    });
  }

  private acceptedOutput(
    candidates: StoryMaterialPreviewCandidate[],
    review: StoryMaterialRubricOutput,
    regenerated: boolean,
    attempts: number,
  ): ValidateStoryMaterialOutput {
    const candidateReviews = this.candidateReviews(review.candidateReviews, candidates);
    const topIssues = this.issues(review.issues, 'rubric.issues');
    const topRisks = this.stringArray(review.risks);
    const reviewById = new Map(candidateReviews.map((item) => [item.candidateId, item]));
    const results = candidates.map((candidate) => {
      const candidateReview = reviewById.get(candidate.candidateId);
      const issues = candidateReview?.issues ?? topIssues.filter((issue) => !issue.candidateId || issue.candidateId === candidate.candidateId);
      return {
        candidateId: candidate.candidateId,
        title: candidate.title,
        materialType: candidate.materialType,
        status: 'accepted' as const,
        issues,
        risks: candidateReview?.risks ?? topRisks,
      };
    });
    return {
      valid: true,
      acceptedCandidateIds: candidates.map((candidate) => candidate.candidateId),
      rejectedCandidateIds: [],
      candidates,
      results,
      issues: [
        ...topIssues,
        ...results.flatMap((result) => result.issues.map((issue) => ({ ...issue, candidateId: issue.candidateId ?? result.candidateId }))),
      ],
      risks: [...new Set([...topRisks, ...results.flatMap((result) => result.risks)])],
      regenerated,
      attempts,
      writeGate: {
        readyToPersist: true,
        nextRequiredTools: ['persist_story_material'],
        requiresApprovalBeforePersist: true,
      },
    };
  }

  private rubricAccepts(review: StoryMaterialRubricOutput): boolean {
    if (review.valid !== true) return false;
    const reviews = this.candidateReviews(review.candidateReviews, []);
    return reviews.every((item) => item.valid === true && item.issues.every((issue) => issue.severity !== 'error'))
      && this.issues(review.issues, 'rubric.issues').every((issue) => issue.severity !== 'error');
  }

  private assertRubricShape(review: StoryMaterialRubricOutput) {
    if (typeof review?.valid !== 'boolean') throw new Error('validate_story_material rubric.valid must be boolean.');
    this.issues(review.issues, 'rubric.issues');
    if (review.candidateReviews !== undefined && !Array.isArray(review.candidateReviews)) {
      throw new Error('validate_story_material rubric.candidateReviews must be an array when provided.');
    }
  }

  private candidateReviews(value: unknown, candidates: StoryMaterialPreviewCandidate[]): Array<{ candidateId: string; valid: boolean; issues: StoryMaterialReviewIssue[]; risks: string[] }> {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new Error('rubric.candidateReviews must be an array when provided.');
    const knownIds = new Set(candidates.map((candidate) => candidate.candidateId));
    return value.map((raw, index) => {
      const record = this.requiredRecord(raw, `rubric.candidateReviews[${index}]`) as RubricCandidateReview;
      const candidateId = this.requiredText(record.candidateId, `rubric.candidateReviews[${index}].candidateId`);
      if (knownIds.size > 0 && !knownIds.has(candidateId)) {
        throw new Error(`rubric.candidateReviews[${index}].candidateId is not in candidates: ${candidateId}`);
      }
      if (typeof record.valid !== 'boolean') throw new Error(`rubric.candidateReviews[${index}].valid must be boolean.`);
      return {
        candidateId,
        valid: record.valid,
        issues: this.issues(record.issues, `rubric.candidateReviews[${index}].issues`),
        risks: this.stringArray(record.risks),
      };
    });
  }

  private issueSummary(review: StoryMaterialRubricOutput): string {
    const issues = [
      ...this.issues(review.issues, 'rubric.issues'),
      ...this.candidateReviews(review.candidateReviews, []).flatMap((item) => item.issues),
    ];
    return issues.map((issue) => issue.message).filter(Boolean).join('; ') || 'rubric returned valid=false';
  }

  private validateMaterialStructure(materialType: StoryMaterialType, structure: Record<string, unknown>, path: string) {
    if (materialType === 'plot_unit') {
      this.requiredText(structure.entryState, `${path}.entryState`);
      this.requiredText(structure.localGoal, `${path}.localGoal`);
      this.nonEmptyArray(structure.obstacles, `${path}.obstacles`);
      this.nonEmptyArray(structure.escalationBeats, `${path}.escalationBeats`);
      this.requiredText(structure.turningPoint, `${path}.turningPoint`);
      this.requiredText(structure.payoff, `${path}.payoff`);
      this.nonEmptyRecord(structure.stateDelta, `${path}.stateDelta`);
    }
    if (materialType === 'microbeat_tree') {
      const beats = this.nonEmptyArray(structure.beats, `${path}.beats`);
      beats.forEach((raw, index) => {
        const beat = this.requiredRecord(raw, `${path}.beats[${index}]`);
        this.integer(beat.beatNo, `${path}.beats[${index}].beatNo`);
        this.nonEmptyStringArray(beat.participants, `${path}.beats[${index}].participants`);
        this.requiredText(beat.visibleAction, `${path}.beats[${index}].visibleAction`);
        this.requiredText(beat.obstacle, `${path}.beats[${index}].obstacle`);
        this.requiredText(beat.immediateResult, `${path}.beats[${index}].immediateResult`);
        this.nonEmptyRecord(beat.stateDelta, `${path}.beats[${index}].stateDelta`);
      });
    }
  }

  private issues(value: unknown, path: string): StoryMaterialReviewIssue[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new Error(`${path} must be an array.`);
    return value.map((raw, index) => {
      const record = this.requiredRecord(raw, `${path}[${index}]`);
      const severity = this.requiredText(record.severity, `${path}[${index}].severity`) as StoryMaterialReviewIssue['severity'];
      if (!(ISSUE_SEVERITIES as readonly string[]).includes(severity)) {
        throw new Error(`${path}[${index}].severity must be error or warning.`);
      }
      return {
        severity,
        code: this.requiredText(record.code, `${path}[${index}].code`),
        message: this.requiredText(record.message, `${path}[${index}].message`),
        targetRef: this.optionalText(record.targetRef),
        candidateId: this.optionalText(record.candidateId),
      };
    });
  }

  private materialType(value: unknown, path: string): StoryMaterialType {
    const text = this.requiredText(value, path);
    if ((STORY_MATERIAL_TYPES as string[]).includes(text)) return text as StoryMaterialType;
    throw new Error(`${path} must be one of ${STORY_MATERIAL_TYPES.join(', ')}.`);
  }

  private integer(value: unknown, path: string): number {
    const numeric = Number(value);
    if (!Number.isInteger(numeric)) throw new Error(`${path} must be an integer.`);
    return numeric;
  }

  private requiredText(value: unknown, path: string, minLength = 1): string {
    const text = this.optionalText(value);
    if (!text || text.length < minLength) {
      throw new Error(`${path} must be a non-empty string${minLength > 1 ? ` of at least ${minLength} characters` : ''}.`);
    }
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

  private nonEmptyRecord(value: unknown, path: string): Record<string, unknown> {
    const record = this.requiredRecord(value, path);
    if (!Object.keys(record).length) throw new Error(`${path} must be a non-empty object.`);
    return record;
  }

  private requiredRecord(value: unknown, path: string): Record<string, unknown> {
    const record = this.record(value);
    if (!record) throw new Error(`${path} must be an object.`);
    return record;
  }

  private record(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  }

  private nonEmptyArray(value: unknown, path: string): unknown[] {
    if (!Array.isArray(value) || value.length === 0) throw new Error(`${path} must be a non-empty array.`);
    return value;
  }

  private nonEmptyStringArray(value: unknown, path: string): string[] {
    const values = this.stringArray(value);
    if (!values.length) throw new Error(`${path} must be a non-empty string array.`);
    return values;
  }

  private stringArray(value: unknown): string[] {
    if (typeof value === 'string' && value.trim()) return [value.trim()];
    return Array.isArray(value)
      ? [...new Set(value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()))]
      : [];
  }
}
