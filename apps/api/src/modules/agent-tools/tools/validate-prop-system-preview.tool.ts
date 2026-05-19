import { Injectable } from '@nestjs/common';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { normalizeLorebookEntryType } from '../../lorebook/lorebook-entry-types';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import type { PropSystemPreviewOutput } from './generate-prop-system-preview.tool';
import type { StoryBiblePreviewCandidate } from './generate-story-bible-preview.tool';

interface ValidatePropSystemPreviewInput {
  preview?: PropSystemPreviewOutput;
  taskContext?: Record<string, unknown>;
}

type PropSystemIssueSeverity = 'warning' | 'error';

export interface PropSystemRubricIssue {
  severity: PropSystemIssueSeverity;
  candidateId?: string;
  path?: string;
  message: string;
  suggestedRepair: string;
}

export interface PropSystemRubricResult {
  valid: boolean;
  issues: PropSystemRubricIssue[];
  coverageReview: {
    valid: boolean;
    notes: string[];
  };
  plotFunctionReview: {
    valid: boolean;
    notes: string[];
  };
  constraintReview: {
    valid: boolean;
    notes: string[];
  };
  payoffReview: {
    valid: boolean;
    notes: string[];
  };
  sceneOnlyReview: {
    valid: boolean;
    notes: string[];
  };
}

interface PropSystemValidationIssue {
  severity: PropSystemIssueSeverity;
  candidateId?: string;
  path?: string;
  message: string;
  suggestedRepair?: string;
}

export interface ValidatePropSystemPreviewOutput {
  valid: boolean;
  issues: PropSystemValidationIssue[];
  issueCount: number;
  acceptedCandidateIds: string[];
  rejectedCandidateIds: string[];
  coverageSummary: {
    scope: string;
    bookLevelCount: number;
    volumeLevelCount: number;
    characterBoundCount: number;
    chapterGuidelineCount: number;
    sceneOnlyCount: number;
    storyBibleCandidateCount: number;
    narrativeLevels: string[];
    propCategories: string[];
  };
  rubric: PropSystemRubricResult;
  writeGate: {
    requiresApprovalBeforePersist: true;
    nextRequiredTools: ['validate_story_bible', 'persist_story_bible'];
  };
}

const PROP_SYSTEM_RUBRIC_TIMEOUT_MS = DEFAULT_LLM_TIMEOUT_MS;
const PROP_SYSTEM_RUBRIC_RETRIES = 1;
const VALID_SCOPES = new Set(['book', 'volume', 'character', 'chapter']);
const VALID_STORY_BIBLE_LEVELS = new Set(['book', 'volume', 'character', 'chapter']);

@Injectable()
export class ValidatePropSystemPreviewTool implements BaseTool<ValidatePropSystemPreviewInput, ValidatePropSystemPreviewOutput> {
  name = 'validate_prop_system_preview';
  description = 'Validate a layered prop-system preview with deterministic structure checks and an LLM rubric.';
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
    required: ['valid', 'issues', 'acceptedCandidateIds', 'rejectedCandidateIds', 'coverageSummary', 'rubric', 'writeGate'],
    properties: {
      valid: { type: 'boolean' as const },
      issues: { type: 'array' as const },
      issueCount: { type: 'number' as const },
      acceptedCandidateIds: { type: 'array' as const, items: { type: 'string' as const } },
      rejectedCandidateIds: { type: 'array' as const, items: { type: 'string' as const } },
      coverageSummary: { type: 'object' as const },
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
    displayName: 'Validate Prop System Preview',
    description: 'Read-only gate for generate_prop_system_preview output. It checks deterministic structure and asks an LLM rubric for prop-system coverage and plot-risk semantics before generic Story Bible validation.',
    whenToUse: [
      'Immediately after generate_prop_system_preview and before validate_story_bible.',
      'The plan needs to prove item candidates have propSystem metadata, constraints, payoff plans, locked-fact handling, and approval-before-persist metadata.',
      'The task needs semantic review of prop coverage, plot function, limits, payoff, and scene-only boundaries without backend keyword heuristics.',
    ],
    whenNotToUse: [
      'There is no generate_prop_system_preview output.',
      'The candidates are generic Story Bible assets rather than entryType=item prop candidates.',
      'The user asks for chapter prose or outline persistence.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      preview: { source: 'previous_step', description: 'Output from generate_prop_system_preview.' },
      taskContext: { source: 'previous_step', description: 'Context used for rubric review, usually collect_task_context output.' },
    },
    failureHints: [
      { code: 'STRUCTURE_INVALID', meaning: 'The preview is missing required prop layers, item candidate fields, constraints, payoff plans, source metadata, or approval-before-persist.', suggestedRepair: 'Regenerate the prop-system preview; do not patch missing creative content in code.' },
      { code: 'RUBRIC_INVALID', meaning: 'The LLM rubric found blocking coverage, plot-function, limit, payoff, or scene-only boundary problems.', suggestedRepair: 'Regenerate or revise the preview with the rubric issues as constraints.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['entryId', 'projectId', 'chapterId'],
      allowedSources: ['candidateId from generate_prop_system_preview output', 'project context from previous read-only tools'],
    },
  };

  constructor(private readonly llm: LlmGatewayService) {}

  async run(args: ValidatePropSystemPreviewInput, context: ToolContext): Promise<ValidatePropSystemPreviewOutput> {
    const { preview, candidates, coverageSummary } = this.assertDeterministicStructure(args.preview);
    await context.updateProgress?.({ phase: 'calling_llm', phaseMessage: 'Reviewing prop system rubric', timeoutMs: PROP_SYSTEM_RUBRIC_TIMEOUT_MS * (PROP_SYSTEM_RUBRIC_RETRIES + 1) + 5_000 });
    const rubric = await this.reviewRubric(preview, args.taskContext);
    const issues = rubric.issues.map((issue) => ({
      severity: issue.severity,
      candidateId: issue.candidateId,
      path: issue.path,
      message: issue.message,
      suggestedRepair: issue.suggestedRepair,
    }));
    const blocking = issues.filter((issue) => issue.severity === 'error');
    if (
      !rubric.valid
      || !rubric.coverageReview.valid
      || !rubric.plotFunctionReview.valid
      || !rubric.constraintReview.valid
      || !rubric.payoffReview.valid
      || !rubric.sceneOnlyReview.valid
      || blocking.length
    ) {
      throw new Error(`validate_prop_system_preview rubric failed: ${issues.map((issue) => issue.message).join('; ') || 'invalid rubric result'}`);
    }

    return {
      valid: true,
      issues,
      issueCount: issues.length,
      acceptedCandidateIds: candidates.map((candidate) => this.requiredText(candidate.candidateId, 'candidateId')),
      rejectedCandidateIds: [],
      coverageSummary,
      rubric,
      writeGate: {
        requiresApprovalBeforePersist: true,
        nextRequiredTools: ['validate_story_bible', 'persist_story_bible'],
      },
    };
  }

  private assertDeterministicStructure(preview?: PropSystemPreviewOutput): {
    preview: PropSystemPreviewOutput;
    candidates: StoryBiblePreviewCandidate[];
    coverageSummary: ValidatePropSystemPreviewOutput['coverageSummary'];
  } {
    if (!preview) throw new Error('validate_prop_system_preview requires preview output.');
    const propSystem = this.requiredRecord(preview.propSystem, 'propSystem');
    const scope = this.requiredText(propSystem.scope, 'propSystem.scope');
    if (!VALID_SCOPES.has(scope)) throw new Error('propSystem.scope must be one of book, volume, character, chapter.');
    this.requiredText(propSystem.allocationRationale, 'propSystem.allocationRationale');

    const bookLevelProps = this.arrayOfRecords(propSystem.bookLevelProps, 'propSystem.bookLevelProps');
    const volumeLevelProps = this.arrayOfRecords(propSystem.volumeLevelProps, 'propSystem.volumeLevelProps');
    const characterBoundProps = this.arrayOfRecords(propSystem.characterBoundProps, 'propSystem.characterBoundProps');
    const chapterPropGuidelines = this.arrayOfRecords(propSystem.chapterPropGuidelines, 'propSystem.chapterPropGuidelines');
    if (scope === 'book' && (!bookLevelProps.length || !volumeLevelProps.length || !characterBoundProps.length || !chapterPropGuidelines.length)) {
      throw new Error('book scope propSystem must include book, volume, character, and chapter prop layers.');
    }

    [...bookLevelProps, ...volumeLevelProps, ...characterBoundProps].forEach((item, index) => this.assertPlanItem(item, `propSystem.planItems[${index}]`));
    chapterPropGuidelines.forEach((item, index) => {
      this.requiredText(item.title, `propSystem.chapterPropGuidelines[${index}].title`);
      this.requiredText(item.narrativeUse, `propSystem.chapterPropGuidelines[${index}].narrativeUse`);
      this.nonEmptyStringArray(item.constraints, `propSystem.chapterPropGuidelines[${index}].constraints`);
    });

    const storyBiblePreview = this.requiredRecord(preview.storyBiblePreview, 'storyBiblePreview');
    const candidates = this.arrayOfRecords(storyBiblePreview.candidates, 'storyBiblePreview.candidates') as unknown as StoryBiblePreviewCandidate[];
    if (scope !== 'chapter' && !candidates.length) {
      throw new Error('storyBiblePreview.candidates must contain at least one item candidate for book, volume, or character prop-system scopes.');
    }
    candidates.forEach((candidate, index) => this.assertCandidate(candidate, index));

    const sceneOnlyCandidates = this.arrayOfRecords(preview.sceneOnlyCandidates, 'sceneOnlyCandidates');
    sceneOnlyCandidates.forEach((item, index) => {
      this.assertPlanItem(item, `sceneOnlyCandidates[${index}]`);
      if (item.shouldPersistToStoryBible === true) throw new Error(`sceneOnlyCandidates[${index}].shouldPersistToStoryBible must be false.`);
    });

    if (preview.writePlan?.requiresApprovalBeforePersist !== true) {
      throw new Error('preview.writePlan.requiresApprovalBeforePersist must be true.');
    }
    if (preview.storyBiblePreview?.writePlan?.requiresApprovalBeforePersist !== true) {
      throw new Error('storyBiblePreview.writePlan.requiresApprovalBeforePersist must be true.');
    }

    const propMetadata = candidates.map((candidate, index) => this.candidatePropSystem(candidate, index));
    return {
      preview,
      candidates,
      coverageSummary: {
        scope,
        bookLevelCount: bookLevelProps.length,
        volumeLevelCount: volumeLevelProps.length,
        characterBoundCount: characterBoundProps.length,
        chapterGuidelineCount: chapterPropGuidelines.length,
        sceneOnlyCount: sceneOnlyCandidates.length,
        storyBibleCandidateCount: candidates.length,
        narrativeLevels: [...new Set(propMetadata.map((item) => this.requiredText(item.narrativeLevel, 'metadata.propSystem.narrativeLevel')))],
        propCategories: [...new Set(propMetadata.map((item) => this.requiredText(item.propCategory, 'metadata.propSystem.propCategory')))],
      },
    };
  }

  private assertPlanItem(item: Record<string, unknown>, path: string): void {
    this.requiredText(item.title, `${path}.title`);
    this.requiredText(item.propCategory, `${path}.propCategory`);
    this.requiredText(item.narrativeLevel, `${path}.narrativeLevel`);
    this.requiredText(item.summary, `${path}.summary`);
    this.nonEmptyStringArray(item.constraints, `${path}.constraints`);
  }

  private assertCandidate(candidate: StoryBiblePreviewCandidate, index: number): void {
    const path = `storyBiblePreview.candidates[${index}]`;
    this.requiredText(candidate.candidateId, `${path}.candidateId`);
    this.requiredText(candidate.title, `${path}.title`);
    if (normalizeLorebookEntryType(this.requiredText(candidate.entryType, `${path}.entryType`)) !== 'item') {
      throw new Error(`${path}.entryType must be item.`);
    }
    this.requiredText(candidate.summary, `${path}.summary`);
    this.requiredText(candidate.content, `${path}.content`);
    this.requiredText(candidate.impactAnalysis, `${path}.impactAnalysis`);
    this.requiredText(candidate.lockedFactHandling, `${path}.lockedFactHandling`);
    const metadata = this.requiredRecord(candidate.metadata, `${path}.metadata`);
    if (this.requiredText(metadata.sourceKind, `${path}.metadata.sourceKind`) !== 'planned_story_bible_asset') {
      throw new Error(`${path}.metadata.sourceKind must be planned_story_bible_asset.`);
    }
    const sourceTrace = this.requiredRecord(candidate.sourceTrace, `${path}.sourceTrace`);
    if (this.requiredText(sourceTrace.originTool, `${path}.sourceTrace.originTool`) !== 'generate_prop_system_preview') {
      throw new Error(`${path}.sourceTrace.originTool must be generate_prop_system_preview.`);
    }
    this.candidatePropSystem(candidate, index);
  }

  private candidatePropSystem(candidate: StoryBiblePreviewCandidate, index: number): Record<string, unknown> {
    const path = `storyBiblePreview.candidates[${index}].metadata.propSystem`;
    const metadata = this.requiredRecord(candidate.metadata, `storyBiblePreview.candidates[${index}].metadata`);
    const propSystem = this.requiredRecord(metadata.propSystem, path);
    this.requiredText(propSystem.propCategory, `${path}.propCategory`);
    if (!Array.isArray(propSystem.secondaryRoles)) throw new Error(`${path}.secondaryRoles must be an array.`);
    const narrativeLevel = this.requiredText(propSystem.narrativeLevel, `${path}.narrativeLevel`);
    if (!VALID_STORY_BIBLE_LEVELS.has(narrativeLevel)) throw new Error(`${path}.narrativeLevel must be book, volume, character, or chapter.`);
    this.requiredText(propSystem.ownerOrFaction, `${path}.ownerOrFaction`);
    this.requiredText(propSystem.firstAppearanceSuggestion, `${path}.firstAppearanceSuggestion`);
    this.requiredText(propSystem.payoffPlan, `${path}.payoffPlan`);
    this.nonEmptyStringArray(propSystem.constraints, `${path}.constraints`);
    this.nonEmptyStringArray(propSystem.riskNotes, `${path}.riskNotes`);
    return propSystem;
  }

  private async reviewRubric(preview: PropSystemPreviewOutput, taskContext?: Record<string, unknown>): Promise<PropSystemRubricResult> {
    const { data } = await this.llm.chatJson<Partial<PropSystemRubricResult>>(
      [
        {
          role: 'system',
          content: [
            'You are a prop system quality reviewer for AI novel planning. Return JSON only.',
            'Judge creative semantics only through the requested structured fields. Do not rewrite the preview.',
            'Return valid=false or severity=error only for blocking issues that make the preview unsafe to send into Story Bible validation.',
            'Return warnings for non-blocking concerns. The backend will not add keyword heuristics, so your structured result is the semantic gate.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            rubric: [
              'Is the prop count and layer distribution enough for the requested scope?',
              'Do long-term props have clear functions tied to main plot, volume goals, or character relationships?',
              'Do power_tool, forbidden_risk, evidence, identity, and clue props include limits, costs, or risks that preserve conflict?',
              'Do foreshadowing and clue props have explicit payoff or upgrade plans?',
              'Are scene-only props kept out of hard Story Bible persistence unless they are long-term reusable items?',
            ],
            preview,
            taskContext: taskContext ?? {},
            requiredOutput: {
              valid: 'boolean',
              issues: [{ severity: 'warning|error', candidateId: 'optional string', path: 'optional string', message: 'string', suggestedRepair: 'string' }],
              coverageReview: { valid: 'boolean', notes: ['string'] },
              plotFunctionReview: { valid: 'boolean', notes: ['string'] },
              constraintReview: { valid: 'boolean', notes: ['string'] },
              payoffReview: { valid: 'boolean', notes: ['string'] },
              sceneOnlyReview: { valid: 'boolean', notes: ['string'] },
            },
          }),
        },
      ],
      {
        appStep: 'validate_prop_system_preview_rubric',
        temperature: 0.1,
        providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
        timeoutMs: PROP_SYSTEM_RUBRIC_TIMEOUT_MS,
        retries: PROP_SYSTEM_RUBRIC_RETRIES,
        maxTokens: 3600,
        jsonMode: true,
      },
    );
    return this.normalizeRubric(data);
  }

  private normalizeRubric(data: Partial<PropSystemRubricResult>): PropSystemRubricResult {
    if (typeof data.valid !== 'boolean') throw new Error('Prop system rubric result must include boolean valid.');
    return {
      valid: data.valid,
      issues: Array.isArray(data.issues) ? data.issues.map((item, index) => this.normalizeRubricIssue(item, index)) : [],
      coverageReview: this.normalizeRubricSection(data.coverageReview, 'rubric.coverageReview'),
      plotFunctionReview: this.normalizeRubricSection(data.plotFunctionReview, 'rubric.plotFunctionReview'),
      constraintReview: this.normalizeRubricSection(data.constraintReview, 'rubric.constraintReview'),
      payoffReview: this.normalizeRubricSection(data.payoffReview, 'rubric.payoffReview'),
      sceneOnlyReview: this.normalizeRubricSection(data.sceneOnlyReview, 'rubric.sceneOnlyReview'),
    };
  }

  private normalizeRubricSection(value: unknown, path: string): { valid: boolean; notes: string[] } {
    const record = this.requiredRecord(value, path);
    return {
      valid: this.requiredBoolean(record.valid, `${path}.valid`),
      notes: this.stringArray(record.notes),
    };
  }

  private normalizeRubricIssue(value: unknown, index: number): PropSystemRubricIssue {
    const issue = this.requiredRecord(value, `rubric.issues[${index}]`);
    const severity = issue.severity === 'warning' || issue.severity === 'error' ? issue.severity : undefined;
    if (!severity) throw new Error(`rubric.issues[${index}].severity must be warning or error.`);
    return {
      severity,
      candidateId: this.text(issue.candidateId, '') || undefined,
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

  private nonEmptyStringArray(value: unknown, path: string): string[] {
    const values = this.stringArray(value);
    if (!values.length) throw new Error(`${path} must be a non-empty string array.`);
    return values;
  }
}
