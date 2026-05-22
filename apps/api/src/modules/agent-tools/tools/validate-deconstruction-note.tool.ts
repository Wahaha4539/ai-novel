import { Injectable } from '@nestjs/common';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import type {
  DeconstructionNotePreviewCandidate,
  DeconstructionNoteType,
  GenerateDeconstructionNotePreviewOutput,
} from './generate-deconstruction-note-preview.tool';

export interface ValidateDeconstructionNoteInput {
  preview?: GenerateDeconstructionNotePreviewOutput;
  candidate?: DeconstructionNotePreviewCandidate;
  candidates?: DeconstructionNotePreviewCandidate[];
  taskContext?: Record<string, unknown>;
}

export interface DeconstructionNoteReviewIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  targetRef?: string;
  candidateId?: string;
}

export interface DeconstructionNoteCandidateValidation {
  candidateId: string;
  title: string;
  noteType: DeconstructionNoteType;
  status: 'accepted' | 'rejected';
  issues: DeconstructionNoteReviewIssue[];
  risks: string[];
}

export interface ValidateDeconstructionNoteOutput {
  valid: boolean;
  acceptedCandidateIds: string[];
  rejectedCandidateIds: string[];
  results: DeconstructionNoteCandidateValidation[];
  issues: DeconstructionNoteReviewIssue[];
  risks: string[];
  writeGate: {
    readyToPersist: boolean;
    nextRequiredTools: string[];
    requiresApprovalBeforePersist: true;
  };
}

interface RubricCandidateReview {
  candidateId?: unknown;
  valid?: unknown;
  issues?: unknown;
  risks?: unknown;
}

interface DeconstructionNoteRubricOutput {
  valid?: unknown;
  issues?: unknown;
  risks?: unknown;
  candidateReviews?: unknown;
}

const VALIDATE_DECONSTRUCTION_NOTE_TIMEOUT_MS = Math.min(DEFAULT_LLM_TIMEOUT_MS, 180_000);
const REVIEW_ISSUE_SEVERITIES = ['error', 'warning'] as const;
const NOTE_TYPES = ['setting', 'character', 'power_system', 'plot_unit', 'pacing', 'microbeat_observation'] as const;

@Injectable()
export class ValidateDeconstructionNoteTool implements BaseTool<ValidateDeconstructionNoteInput, ValidateDeconstructionNoteOutput> {
  name = 'validate_deconstruction_note';
  description = 'Validate DeconstructionNote preview candidates with deterministic structure checks and an LLM rubric for abstraction and copyright-risk review.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      preview: { type: 'object' as const },
      candidate: { type: 'object' as const },
      candidates: { type: 'array' as const, items: { type: 'object' as const } },
      taskContext: { type: 'object' as const },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['valid', 'acceptedCandidateIds', 'rejectedCandidateIds', 'results', 'issues', 'risks', 'writeGate'],
    properties: {
      valid: { type: 'boolean' as const },
      acceptedCandidateIds: { type: 'array' as const, items: { type: 'string' as const } },
      rejectedCandidateIds: { type: 'array' as const, items: { type: 'string' as const } },
      results: { type: 'array' as const, items: { type: 'object' as const } },
      issues: { type: 'array' as const, items: { type: 'object' as const } },
      risks: { type: 'array' as const, items: { type: 'string' as const } },
      writeGate: { type: 'object' as const },
    },
  };
  allowedModes: Array<'plan' | 'act'> = ['plan', 'act'];
  riskLevel: 'low' = 'low';
  requiresApproval = false;
  sideEffects: string[] = [];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Validate Deconstruction Note',
    description: 'Check DeconstructionNote preview structure, then ask an LLM rubric to decide abstraction quality, competitor proximity, and downstream usefulness. This tool never persists rows.',
    whenToUse: [
      'After generate_deconstruction_note_preview and before any persist_deconstruction_note step.',
      'When a deconstruction note candidate must be reviewed for abstraction level, source-proximity concerns, and usefulness as later StoryMaterial input.',
    ],
    whenNotToUse: [
      'Do not use for final chapter prose review.',
      'Do not use as a keyword blocker or deterministic creative-semantic classifier.',
      'Do not persist from this tool; approved persist_deconstruction_note is required after accepted output.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      preview: { source: 'previous_step', resolverTool: 'generate_deconstruction_note_preview', description: 'Full preview output to validate.' },
      candidate: { source: 'previous_step', description: 'Single candidate when the planner selects one preview candidate explicitly.' },
      candidates: { source: 'previous_step', description: 'Candidate array when the previous step returns candidates outside the standard preview wrapper.' },
      taskContext: { source: 'previous_step', description: 'Optional project/task context for rubric review. It is not used for backend semantic routing.' },
    },
    examples: [
      {
        user: '检查这些拆文记录能不能写入。',
        plan: [
          { tool: 'validate_deconstruction_note', args: { preview: '{{steps.generate_deconstruction_note_preview.output}}' } },
          { tool: 'persist_deconstruction_note', args: { validation: '{{steps.validate_deconstruction_note.output}}', approvedCandidateIds: '{{context.approvedIds}}' } },
        ],
      },
    ],
    failureHints: [
      { code: 'INVALID_DECONSTRUCTION_NOTE_STRUCTURE', meaning: 'A candidate is missing required fields, sourceTrace, or an allowed noteType.', suggestedRepair: 'Regenerate the preview instead of filling missing fields in code.' },
      { code: 'LLM_RUBRIC_FAILED', meaning: 'The LLM rubric call failed, timed out, or returned invalid structure.', suggestedRepair: 'Retry validation with narrower context.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'persisted DeconstructionNote id', 'comparableWorkId'],
      allowedSources: ['candidateId from preview output', 'projectId from ToolContext only', 'comparableWorkId only from existing sourceTrace'],
    },
  };

  constructor(private readonly llm: LlmGatewayService) {}

  async run(args: ValidateDeconstructionNoteInput, context: ToolContext): Promise<ValidateDeconstructionNoteOutput> {
    const candidates = this.extractCandidates(args);
    const normalized = candidates.map((candidate, index) => this.validateCandidateStructure(candidate, index));
    const { data } = await this.llm.chatJson<DeconstructionNoteRubricOutput>(
      [
        {
          role: 'system',
          content: [
            'You are the AI Novel deconstruction-note quality reviewer. Return JSON only, no Markdown.',
            'Review creative semantics using an LLM rubric. The backend will only enforce structure and explicit valid/issues fields.',
            'Return exactly this top-level shape: {"valid":boolean,"issues":[...],"risks":[...],"candidateReviews":[...]}.',
            'Each issue must include severity ("error" or "warning"), code, message, and optional targetRef/candidateId.',
            'Each candidateReviews item must include candidateId, valid, issues, and risks.',
            'Rubric checks: whether the note remains too close to a comparable work, whether it abstracts to reusable functions rather than copied expression, whether it has enough structural signal for StoryMaterial generation, and whether risks are clearly stated.',
            'Do not use keyword blacklists. Judge abstraction and source-proximity concerns semantically and report explicit structured issues.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            projectId: context.projectId,
            candidateCount: normalized.length,
            candidates: normalized.map((candidate) => ({
              candidateId: candidate.candidateId,
              title: candidate.title,
              noteType: candidate.noteType,
              chapterRange: candidate.chapterRange,
              content: candidate.content,
              extractedSignals: candidate.extractedSignals,
              sourceTrace: candidate.sourceTrace,
            })),
            taskContext: args.taskContext ?? {},
          }),
        },
      ],
      {
        appStep: 'validate_deconstruction_note_rubric',
        temperature: 0.1,
        providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
        maxTokens: Math.min(4_000, normalized.length * 420 + 1_000),
        timeoutMs: VALIDATE_DECONSTRUCTION_NOTE_TIMEOUT_MS,
        retries: 0,
        jsonMode: true,
      },
    );

    return this.normalizeRubric(data, normalized);
  }

  private extractCandidates(args: ValidateDeconstructionNoteInput): DeconstructionNotePreviewCandidate[] {
    if (args.preview) {
      const preview = this.requiredRecord(args.preview, 'preview') as unknown as GenerateDeconstructionNotePreviewOutput;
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
    throw new Error('validate_deconstruction_note requires preview, candidate, or candidates.');
  }

  private validateCandidateStructure(candidate: unknown, index: number): DeconstructionNotePreviewCandidate {
    const record = this.requiredRecord(candidate, `candidates[${index}]`);
    const candidateId = this.requiredText(record.candidateId, `candidates[${index}].candidateId`);
    const title = this.requiredText(record.title, `candidates[${index}].title`);
    const noteType = this.noteType(record.noteType, `candidates[${index}].noteType`);
    const chapterRange = this.record(record.chapterRange) ?? {};
    const content = this.requiredText(record.content, `candidates[${index}].content`, 20);
    const extractedSignals = this.nonEmptyRecord(record.extractedSignals, `candidates[${index}].extractedSignals`);
    const sourceTrace = this.nonEmptyRecord(record.sourceTrace, `candidates[${index}].sourceTrace`);
    if (record.status !== 'draft') throw new Error(`candidates[${index}].status must be draft.`);
    return {
      candidateId,
      title,
      noteType,
      chapterRange,
      content,
      extractedSignals,
      sourceTrace: sourceTrace as unknown as DeconstructionNotePreviewCandidate['sourceTrace'],
      status: 'draft',
    };
  }

  private normalizeRubric(data: DeconstructionNoteRubricOutput, candidates: DeconstructionNotePreviewCandidate[]): ValidateDeconstructionNoteOutput {
    if (typeof data?.valid !== 'boolean') throw new Error('validate_deconstruction_note rubric.valid must be boolean.');
    const topIssues = this.issues(data.issues, 'rubric.issues');
    const topRisks = this.stringArray(data.risks);
    const candidateReviews = this.candidateReviews(data.candidateReviews, candidates);
    const reviewById = new Map(candidateReviews.map((review) => [review.candidateId, review]));
    const results = candidates.map((candidate) => {
      const review = reviewById.get(candidate.candidateId) ?? {
        candidateId: candidate.candidateId,
        valid: data.valid === true,
        issues: topIssues.filter((issue) => !issue.candidateId || issue.candidateId === candidate.candidateId),
        risks: topRisks,
      };
      const blockingIssues = review.issues.some((issue) => issue.severity === 'error');
      const accepted = review.valid === true && !blockingIssues;
      return {
        candidateId: candidate.candidateId,
        title: candidate.title,
        noteType: candidate.noteType,
        status: accepted ? 'accepted' as const : 'rejected' as const,
        issues: review.issues,
        risks: review.risks,
      };
    });
    const acceptedCandidateIds = results.filter((result) => result.status === 'accepted').map((result) => result.candidateId);
    const rejectedCandidateIds = results.filter((result) => result.status === 'rejected').map((result) => result.candidateId);
    const issues = [
      ...topIssues,
      ...results.flatMap((result) => result.issues.map((issue) => ({ ...issue, candidateId: issue.candidateId ?? result.candidateId }))),
    ];
    const risks = [...new Set([...topRisks, ...results.flatMap((result) => result.risks)])];
    return {
      valid: rejectedCandidateIds.length === 0,
      acceptedCandidateIds,
      rejectedCandidateIds,
      results,
      issues,
      risks,
      writeGate: {
        readyToPersist: acceptedCandidateIds.length > 0,
        nextRequiredTools: ['persist_deconstruction_note'],
        requiresApprovalBeforePersist: true,
      },
    };
  }

  private candidateReviews(value: unknown, candidates: DeconstructionNotePreviewCandidate[]): Array<{ candidateId: string; valid: boolean; issues: DeconstructionNoteReviewIssue[]; risks: string[] }> {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new Error('rubric.candidateReviews must be an array when provided.');
    const knownIds = new Set(candidates.map((candidate) => candidate.candidateId));
    return value.map((raw, index) => {
      const record = this.requiredRecord(raw, `rubric.candidateReviews[${index}]`) as RubricCandidateReview;
      const candidateId = this.requiredText(record.candidateId, `rubric.candidateReviews[${index}].candidateId`);
      if (!knownIds.has(candidateId)) throw new Error(`rubric.candidateReviews[${index}].candidateId is not in candidates: ${candidateId}`);
      if (typeof record.valid !== 'boolean') throw new Error(`rubric.candidateReviews[${index}].valid must be boolean.`);
      return {
        candidateId,
        valid: record.valid,
        issues: this.issues(record.issues, `rubric.candidateReviews[${index}].issues`),
        risks: this.stringArray(record.risks),
      };
    });
  }

  private issues(value: unknown, path: string): DeconstructionNoteReviewIssue[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new Error(`${path} must be an array.`);
    return value.map((raw, index) => {
      const record = this.requiredRecord(raw, `${path}[${index}]`);
      const severity = this.requiredText(record.severity, `${path}[${index}].severity`) as DeconstructionNoteReviewIssue['severity'];
      if (!(REVIEW_ISSUE_SEVERITIES as readonly string[]).includes(severity)) {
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

  private noteType(value: unknown, path: string): DeconstructionNoteType {
    const text = this.requiredText(value, path);
    if ((NOTE_TYPES as readonly string[]).includes(text)) return text as DeconstructionNoteType;
    throw new Error(`${path} must be one of ${NOTE_TYPES.join(', ')}.`);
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

  private stringArray(value: unknown): string[] {
    if (typeof value === 'string' && value.trim()) return [value.trim()];
    return Array.isArray(value)
      ? [...new Set(value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()))]
      : [];
  }
}
