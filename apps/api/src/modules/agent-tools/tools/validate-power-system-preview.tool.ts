import { Injectable } from '@nestjs/common';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { normalizeLorebookEntryType } from '../../lorebook/lorebook-entry-types';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import type { StoryBiblePreviewCandidate, StoryBiblePreviewOutput } from './generate-story-bible-preview.tool';

interface ValidatePowerSystemPreviewInput {
  preview?: StoryBiblePreviewOutput;
  taskContext?: Record<string, unknown>;
}

type PowerSystemRubricSeverity = 'warning' | 'error';

export interface PowerSystemRubricIssue {
  severity: PowerSystemRubricSeverity;
  path?: string;
  message: string;
  suggestedRepair: string;
}

export interface PowerSystemRubricResult {
  valid: boolean;
  issues: PowerSystemRubricIssue[];
  outlineCompatibility: {
    valid: boolean;
    notes: string[];
  };
  plotRiskReview: {
    valid: boolean;
    notes: string[];
  };
}

interface PowerSystemValidationIssue {
  severity: PowerSystemRubricSeverity;
  path?: string;
  message: string;
  suggestedRepair?: string;
}

export interface ValidatePowerSystemPreviewOutput {
  valid: boolean;
  candidateId: string;
  title: string;
  issueCount: number;
  issues: PowerSystemValidationIssue[];
  rubric: PowerSystemRubricResult;
  writeGate: {
    requiresApprovalBeforePersist: true;
    nextRequiredTools: ['validate_story_bible', 'persist_story_bible'];
  };
}

const POWER_SYSTEM_RUBRIC_TIMEOUT_MS = DEFAULT_LLM_TIMEOUT_MS;
const POWER_SYSTEM_RUBRIC_RETRIES = 1;
const REQUIRED_POWER_SYSTEM_ARRAYS = ['costsAndLimits', 'societyImpact', 'outlineFit', 'plotRiskControls'] as const;

@Injectable()
export class ValidatePowerSystemPreviewTool implements BaseTool<ValidatePowerSystemPreviewInput, ValidatePowerSystemPreviewOutput> {
  name = 'validate_power_system_preview';
  description = 'Validate a power_system Story Bible preview with deterministic structure checks and an LLM rubric.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      preview: { type: 'object' as const },
      taskContext: { type: 'object' as const },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['valid', 'candidateId', 'title', 'issues', 'rubric', 'writeGate'],
    properties: {
      valid: { type: 'boolean' as const },
      candidateId: { type: 'string' as const },
      title: { type: 'string' as const },
      issueCount: { type: 'number' as const },
      issues: { type: 'array' as const },
      rubric: { type: 'object' as const },
      writeGate: { type: 'object' as const },
    },
  };
  allowedModes: Array<'plan' | 'act'> = ['plan', 'act'];
  riskLevel: 'low' = 'low';
  requiresApproval = false;
  sideEffects: string[] = [];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Validate Power System Preview',
    description: 'Read-only gate for generate_power_system_preview output. It checks deterministic structure and asks an LLM rubric for outline fit and plot-risk semantics before generic Story Bible validation.',
    whenToUse: [
      'Immediately after generate_power_system_preview and before validate_story_bible.',
      'The plan needs to prove the power_system candidate has levels, costs, limits, society impact, outline fit, and approval-before-persist metadata.',
      'The task needs semantic review of outline compatibility or plot risks without backend keyword heuristics.',
    ],
    whenNotToUse: [
      'There is no generate_power_system_preview output.',
      'The candidate is a generic Story Bible asset rather than entryType=power_system.',
      'The user asks for chapter prose or outline persistence.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      preview: { source: 'previous_step', description: 'Output from generate_power_system_preview.' },
      taskContext: { source: 'previous_step', description: 'Context used for rubric review, usually collect_task_context output.' },
    },
    failureHints: [
      { code: 'STRUCTURE_INVALID', meaning: 'The preview is missing required fields, levels, costs, outline fit, or approval-before-persist.', suggestedRepair: 'Regenerate the power system preview; do not patch missing creative content in code.' },
      { code: 'RUBRIC_INVALID', meaning: 'The LLM rubric found blocking outline compatibility or plot-risk problems.', suggestedRepair: 'Regenerate or revise the preview with the rubric issues as constraints.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['entryId', 'projectId', 'chapterId'],
      allowedSources: ['candidateId from generate_power_system_preview output', 'project context from previous read-only tools'],
    },
  };

  constructor(private readonly llm: LlmGatewayService) {}

  async run(args: ValidatePowerSystemPreviewInput, context: ToolContext): Promise<ValidatePowerSystemPreviewOutput> {
    const candidate = this.assertDeterministicStructure(args.preview);
    await context.updateProgress?.({ phase: 'calling_llm', phaseMessage: 'Reviewing power system rubric', timeoutMs: POWER_SYSTEM_RUBRIC_TIMEOUT_MS * (POWER_SYSTEM_RUBRIC_RETRIES + 1) + 5_000 });
    const rubric = await this.reviewRubric(candidate, args.taskContext);
    const issues = rubric.issues.map((issue) => ({
      severity: issue.severity,
      path: issue.path,
      message: issue.message,
      suggestedRepair: issue.suggestedRepair,
    }));
    const blocking = issues.filter((issue) => issue.severity === 'error');
    if (!rubric.valid || !rubric.outlineCompatibility.valid || !rubric.plotRiskReview.valid || blocking.length) {
      throw new Error(`validate_power_system_preview rubric failed: ${issues.map((issue) => issue.message).join('; ') || 'invalid rubric result'}`);
    }

    return {
      valid: true,
      candidateId: this.requiredText(candidate.candidateId, 'candidateId'),
      title: this.requiredText(candidate.title, 'title'),
      issueCount: issues.length,
      issues,
      rubric,
      writeGate: {
        requiresApprovalBeforePersist: true,
        nextRequiredTools: ['validate_story_bible', 'persist_story_bible'],
      },
    };
  }

  private assertDeterministicStructure(preview?: StoryBiblePreviewOutput): StoryBiblePreviewCandidate {
    if (!preview) throw new Error('validate_power_system_preview requires preview output.');
    const candidates = Array.isArray(preview.candidates) ? preview.candidates : [];
    if (!candidates.length) throw new Error('validate_power_system_preview requires at least one candidate.');
    const candidate = candidates[0];
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) throw new Error('validate_power_system_preview primary candidate must be an object.');
    if (normalizeLorebookEntryType(this.requiredText(candidate.entryType, 'candidates[0].entryType')) !== 'power_system') {
      throw new Error('validate_power_system_preview primary candidate must have entryType=power_system.');
    }
    this.requiredText(candidate.title, 'candidates[0].title');
    this.requiredText(candidate.summary, 'candidates[0].summary');
    this.requiredText(candidate.content, 'candidates[0].content');
    this.assertPowerSystemMetadata(candidate.metadata);
    if (preview.writePlan?.requiresApprovalBeforePersist !== true) {
      throw new Error('preview.writePlan.requiresApprovalBeforePersist must be true.');
    }
    return candidate;
  }

  private assertPowerSystemMetadata(metadata: unknown): void {
    const record = this.requiredRecord(metadata, 'metadata');
    const powerSystem = this.requiredRecord(record.powerSystem, 'metadata.powerSystem');
    this.requiredText(powerSystem.source, 'metadata.powerSystem.source');
    this.requiredText(powerSystem.coreRule, 'metadata.powerSystem.coreRule');
    const levels = this.arrayOfRecords(powerSystem.levels, 'metadata.powerSystem.levels');
    if (levels.length < 3) throw new Error('metadata.powerSystem.levels must contain at least 3 levels.');
    levels.forEach((level, index) => {
      const expectedOrder = index + 1;
      const order = this.requiredPositiveInt(level.order, `metadata.powerSystem.levels[${index}].order`);
      if (order !== expectedOrder) throw new Error(`metadata.powerSystem.levels order must be continuous from 1; expected ${expectedOrder} at index ${index}.`);
      this.requiredText(level.name, `metadata.powerSystem.levels[${index}].name`);
      this.requiredText(level.capabilityChange, `metadata.powerSystem.levels[${index}].capabilityChange`);
      this.requiredText(level.promotionRequirement, `metadata.powerSystem.levels[${index}].promotionRequirement`);
      this.requiredText(level.failureCost, `metadata.powerSystem.levels[${index}].failureCost`);
      this.requiredText(level.narrativeFunction, `metadata.powerSystem.levels[${index}].narrativeFunction`);
    });
    for (const key of REQUIRED_POWER_SYSTEM_ARRAYS) {
      const values = this.stringArray(powerSystem[key]);
      if (!values.length) throw new Error(`metadata.powerSystem.${key} must be a non-empty string array.`);
    }
  }

  private async reviewRubric(candidate: StoryBiblePreviewCandidate, taskContext?: Record<string, unknown>): Promise<PowerSystemRubricResult> {
    const { data } = await this.llm.chatJson<Partial<PowerSystemRubricResult>>(
      [
        {
          role: 'system',
          content: [
            'You are a power system quality reviewer for AI novel planning. Return JSON only.',
            'Judge creative semantics only through the requested structured fields. Do not rewrite the candidate.',
            'Return valid=false or severity=error only for blocking issues that make the preview unsafe to send into Story Bible validation.',
            'Return warnings for non-blocking concerns. The backend will not add keyword heuristics, so your structured result is the semantic gate.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            rubric: [
              'Does the source explain conflicts already present in the outline?',
              'Are level changes qualitative rather than simple numeric stacking?',
              'Can promotion requirements become story events?',
              'Do costs and limits preserve tension for death, pursuit, intrigue, and war?',
              'Do high-rank abilities avoid cheaply breaking existing story logic?',
              'Does society impact fit organizations such as academies, sects, kingdoms, families, or churches when present?',
            ],
            candidate,
            taskContext: taskContext ?? {},
            requiredOutput: {
              valid: 'boolean',
              issues: [{ severity: 'warning|error', path: 'optional string', message: 'string', suggestedRepair: 'string' }],
              outlineCompatibility: { valid: 'boolean', notes: ['string'] },
              plotRiskReview: { valid: 'boolean', notes: ['string'] },
            },
          }),
        },
      ],
      {
        appStep: 'validate_power_system_preview_rubric',
        timeoutMs: POWER_SYSTEM_RUBRIC_TIMEOUT_MS,
        retries: POWER_SYSTEM_RUBRIC_RETRIES,
        maxTokens: 3000,
        jsonMode: true,
      },
    );
    return this.normalizeRubric(data);
  }

  private normalizeRubric(data: Partial<PowerSystemRubricResult>): PowerSystemRubricResult {
    if (typeof data.valid !== 'boolean') throw new Error('Power system rubric result must include boolean valid.');
    const outlineCompatibility = this.requiredRecord(data.outlineCompatibility, 'rubric.outlineCompatibility');
    const plotRiskReview = this.requiredRecord(data.plotRiskReview, 'rubric.plotRiskReview');
    const issues = Array.isArray(data.issues)
      ? data.issues.map((item, index) => this.normalizeRubricIssue(item, index))
      : [];
    return {
      valid: data.valid,
      issues,
      outlineCompatibility: {
        valid: this.requiredBoolean(outlineCompatibility.valid, 'rubric.outlineCompatibility.valid'),
        notes: this.stringArray(outlineCompatibility.notes),
      },
      plotRiskReview: {
        valid: this.requiredBoolean(plotRiskReview.valid, 'rubric.plotRiskReview.valid'),
        notes: this.stringArray(plotRiskReview.notes),
      },
    };
  }

  private normalizeRubricIssue(value: unknown, index: number): PowerSystemRubricIssue {
    const issue = this.requiredRecord(value, `rubric.issues[${index}]`);
    const severity = issue.severity === 'warning' || issue.severity === 'error' ? issue.severity : undefined;
    if (!severity) throw new Error(`rubric.issues[${index}].severity must be warning or error.`);
    return {
      severity,
      path: this.text(issue.path, '') || undefined,
      message: this.requiredText(issue.message, `rubric.issues[${index}].message`),
      suggestedRepair: this.requiredText(issue.suggestedRepair, `rubric.issues[${index}].suggestedRepair`),
    };
  }

  private requiredText(value: unknown, path: string): string {
    const text = this.text(value, '');
    if (!text) throw new Error(`${path} must be a non-empty string.`);
    return text;
  }

  private text(value: unknown, fallback: string): string {
    if (typeof value === 'string') return value.trim() || fallback;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return fallback;
  }

  private requiredBoolean(value: unknown, path: string): boolean {
    if (typeof value !== 'boolean') throw new Error(`${path} must be a boolean.`);
    return value;
  }

  private requiredPositiveInt(value: unknown, path: string): number {
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric <= 0) throw new Error(`${path} must be a positive integer.`);
    return numeric;
  }

  private requiredRecord(value: unknown, path: string): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${path} must be an object.`);
    return value as Record<string, unknown>;
  }

  private arrayOfRecords(value: unknown, path: string): Array<Record<string, unknown>> {
    if (!Array.isArray(value)) throw new Error(`${path} must be an array.`);
    return value.map((item, index) => this.requiredRecord(item, `${path}[${index}]`));
  }

  private stringArray(value: unknown): string[] {
    return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()))] : [];
  }
}
