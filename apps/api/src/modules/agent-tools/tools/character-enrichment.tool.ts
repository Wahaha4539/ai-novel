import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NovelCacheService } from '../../../common/cache/novel-cache.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';

type CharacterSelectionMode = 'all' | 'sparse' | 'by_id' | 'by_name' | 'by_source';
type CharacterClient = PrismaService | Prisma.TransactionClient;

interface GenerateCharacterEnrichmentPreviewInput {
  instruction?: string;
  targetCharacterIds?: string[];
  targetNames?: string[];
  sourceFilter?: string[];
  selectionMode?: CharacterSelectionMode;
  maxCharacters?: number;
  context?: Record<string, unknown>;
}

interface ValidateCharacterEnrichmentPreviewInput {
  preview?: CharacterEnrichmentPreviewOutput;
}

interface PersistCharacterEnrichmentInput {
  preview?: CharacterEnrichmentPreviewOutput;
  validation?: ValidateCharacterEnrichmentOutput;
  selectedCandidateIds?: string[];
}

interface CharacterEnrichmentSourceTrace {
  sourceKind: 'planned_character_enrichment';
  originTool: 'generate_character_enrichment_preview';
  agentRunId: string;
  characterId: string;
  instruction: string;
}

interface CharacterSnapshot {
  id: string;
  name: string;
  fields: Record<string, unknown>;
}

interface CharacterEnrichmentCandidate {
  candidateId: string;
  characterId: string;
  name: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  fieldDiff: Record<string, unknown>;
  rationale: string;
  risks: string[];
  sourceTrace: CharacterEnrichmentSourceTrace;
  metadata: Record<string, unknown>;
}

export interface CharacterEnrichmentPreviewOutput {
  candidates: CharacterEnrichmentCandidate[];
  assumptions: string[];
  risks: string[];
  writePlan: {
    mode: 'preview_only';
    target: 'Character';
    sourceKind: 'planned_character_enrichment';
    requiresValidation: boolean;
    requiresApprovalBeforePersist: boolean;
    allowedFields: string[];
  };
}

export interface ValidateCharacterEnrichmentOutput {
  valid: boolean;
  accepted: Array<{
    candidateId: string;
    characterId: string;
    name: string;
    sourceTrace: CharacterEnrichmentSourceTrace;
  }>;
  rejected: Array<{
    candidateId: string;
    characterId: string;
    name: string;
    reasons: string[];
  }>;
  warnings: string[];
  writePreview: {
    target: 'Character';
    sourceKind: 'planned_character_enrichment';
    requiresApprovalBeforePersist: boolean;
    entries: Array<{
      candidateId: string;
      characterId: string;
      name: string;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
      fieldDiff: Record<string, unknown>;
      sourceTrace: CharacterEnrichmentSourceTrace;
    }>;
  };
}

export interface PersistCharacterEnrichmentOutput {
  updatedCount: number;
  skippedUnselectedCount: number;
  updatedCharacters: Array<{ characterId: string; name: string; fields: Record<string, unknown> }>;
  skippedUnselectedCandidates: Array<{ candidateId: string; name: string }>;
  perCharacterAudit: Array<{
    candidateId: string;
    characterId: string;
    name: string;
    selected: boolean;
    action: 'updated' | 'skipped_unselected';
    reason: string;
    sourceStep: 'persist_character_enrichment';
  }>;
  approval: { required: true; approved: boolean; mode: string };
  persistedAt: string;
  approvalMessage: string;
}

const CHARACTER_SELECTION_MODES = ['all', 'sparse', 'by_id', 'by_name', 'by_source'] as const;
const CHARACTER_SELECTION_MODE_SET = new Set<string>(CHARACTER_SELECTION_MODES);
const CHARACTER_ENRICHMENT_SOURCE_KIND = 'planned_character_enrichment' as const;
const CHARACTER_ENRICHMENT_ORIGIN_TOOL = 'generate_character_enrichment_preview' as const;
const CHARACTER_ENRICHMENT_LLM_TIMEOUT_MS = DEFAULT_LLM_TIMEOUT_MS;
const CHARACTER_ENRICHMENT_LLM_RETRIES = 1;
const CHARACTER_ENRICHMENT_FIELDS = [
  'alias',
  'roleType',
  'personalityCore',
  'motivation',
  'speechStyle',
  'backstory',
  'growthArc',
  'scope',
  'activeFromChapter',
  'activeToChapter',
  'metadata',
] as const;
const CHARACTER_ENRICHMENT_FIELD_SET = new Set<string>(CHARACTER_ENRICHMENT_FIELDS);
const CHARACTER_SCOPE_VALUES = ['global', 'volume', 'chapter'] as const;
const CHARACTER_SCOPE_SET = new Set<string>(CHARACTER_SCOPE_VALUES);
const CHARACTER_SCOPE_ALIASES = new Map<string, 'global' | 'volume' | 'chapter'>([
  ['global', 'global'],
  ['book', 'global'],
  ['story', 'global'],
  ['novel', 'global'],
  ['series', 'global'],
  ['series_recurring', 'global'],
  ['cross_volume', 'global'],
  ['multi_volume', 'global'],
  ['recurring', 'global'],
  ['long_term', 'global'],
  ['all_volumes', 'global'],
  ['full_story', 'global'],
  ['全书', 'global'],
  ['整本', 'global'],
  ['全局', 'global'],
  ['长线', 'global'],
  ['跨卷', 'global'],
  ['volume', 'volume'],
  ['volume_arc', 'volume'],
  ['arc', 'volume'],
  ['本卷', 'volume'],
  ['卷', 'volume'],
  ['卷级', 'volume'],
  ['单卷', 'volume'],
  ['chapter', 'chapter'],
  ['chapter_arc', 'chapter'],
  ['local', 'chapter'],
  ['scene', 'chapter'],
  ['章节', 'chapter'],
  ['章', 'chapter'],
  ['单章', 'chapter'],
]);

const characterSelect = {
  id: true,
  name: true,
  alias: true,
  roleType: true,
  personalityCore: true,
  motivation: true,
  speechStyle: true,
  backstory: true,
  growthArc: true,
  isDead: true,
  scope: true,
  activeFromChapter: true,
  activeToChapter: true,
  source: true,
  metadata: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CharacterSelect;

type CharacterRow = Prisma.CharacterGetPayload<{ select: typeof characterSelect }>;

@Injectable()
export class GenerateCharacterEnrichmentPreviewTool implements BaseTool<GenerateCharacterEnrichmentPreviewInput, CharacterEnrichmentPreviewOutput> {
  name = 'generate_character_enrichment_preview';
  description = 'Generate LLM-authored enrichment candidates for existing Character rows. It never creates new characters or writes tables.';
  inputSchema = {
    type: 'object' as const,
    required: ['instruction'],
    additionalProperties: false,
    properties: {
      instruction: { type: 'string' as const, minLength: 1 },
      targetCharacterIds: { type: 'array' as const, items: { type: 'string' as const } },
      targetNames: { type: 'array' as const, items: { type: 'string' as const } },
      sourceFilter: { type: 'array' as const, items: { type: 'string' as const } },
      selectionMode: { type: 'string' as const, enum: [...CHARACTER_SELECTION_MODES] },
      maxCharacters: { type: 'number' as const, minimum: 1, maximum: 50 },
      context: { type: 'object' as const },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['candidates', 'assumptions', 'risks', 'writePlan'],
    properties: {
      candidates: {
        type: 'array' as const,
        items: {
          type: 'object' as const,
          required: ['candidateId', 'characterId', 'name', 'before', 'after', 'fieldDiff', 'rationale', 'risks', 'sourceTrace', 'metadata'],
          additionalProperties: false,
          properties: {
            candidateId: { type: 'string' as const },
            characterId: { type: 'string' as const },
            name: { type: 'string' as const },
            before: { type: 'object' as const },
            after: {
              type: 'object' as const,
              properties: {
                scope: { type: ['string', 'null'] as const, enum: [...CHARACTER_SCOPE_VALUES, null] },
              },
            },
            fieldDiff: {
              type: 'object' as const,
              additionalProperties: false,
              properties: {
                alias: { type: 'array' as const, items: { type: 'string' as const } },
                roleType: { type: ['string', 'null'] as const },
                personalityCore: { type: ['string', 'null'] as const },
                motivation: { type: ['string', 'null'] as const },
                speechStyle: { type: ['string', 'null'] as const },
                backstory: { type: ['string', 'null'] as const },
                growthArc: { type: ['string', 'null'] as const },
                scope: { type: ['string', 'null'] as const, enum: [...CHARACTER_SCOPE_VALUES, null] },
                activeFromChapter: { type: 'number' as const, minimum: 1 },
                activeToChapter: { type: ['number', 'null'] as const, minimum: 1 },
                metadata: { type: 'object' as const },
              },
            },
            rationale: { type: 'string' as const },
            risks: { type: 'array' as const, items: { type: 'string' as const } },
            sourceTrace: { type: 'object' as const },
            metadata: { type: 'object' as const },
          },
        },
      },
      assumptions: { type: 'array' as const, items: { type: 'string' as const } },
      risks: { type: 'array' as const, items: { type: 'string' as const } },
      writePlan: { type: 'object' as const },
    },
  };
  allowedModes: Array<'plan' | 'act'> = ['plan', 'act'];
  riskLevel: 'low' = 'low';
  requiresApproval = false;
  sideEffects: string[] = [];
  executionTimeoutMs = CHARACTER_ENRICHMENT_LLM_TIMEOUT_MS * (CHARACTER_ENRICHMENT_LLM_RETRIES + 1) + 60_000;
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Generate Character Enrichment Preview',
    description: 'Reads existing Character rows and asks the LLM to enrich their reusable profile fields: personalityCore, motivation, speechStyle, backstory, growthArc, roleType, alias, scope, and metadata notes. The output is a preview only.',
    whenToUse: [
      'The user wants to deepen, enrich, or flesh out existing character profiles that are too thin.',
      'The target is the official Character table, including roles created from guided setup or document import.',
      'The agent needs batch character profile edits before approval.',
    ],
    whenNotToUse: [
      'The user wants to create brand-new recurring characters from a volume outline; use volume character candidate tools.',
      'The user wants to import characters from a source document; use import preview tools.',
      'The user wants to rewrite chapter prose, chapter outlines, SceneCards, or Story Bible entries.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      instruction: { source: 'user_message', description: 'The user request and creative constraints for character enrichment.' },
      targetCharacterIds: { source: 'context', description: 'Optional real Character IDs from project context or a resolver. Do not invent IDs.' },
      targetNames: { source: 'user_message', description: 'Optional exact character names or aliases if the user names specific characters.' },
      sourceFilter: { source: 'context', description: 'Optional structured Character.source values such as guided or auto_extracted when the context already identifies the source.' },
      selectionMode: { source: 'literal', description: 'Use all by default; use sparse only when the plan explicitly wants rows with missing/short reusable profile fields.' },
      maxCharacters: { source: 'literal', description: 'Bound the candidate pool. Defaults to 16 and never exceeds 50.' },
      context: { source: 'previous_step', description: 'Optional inspect_project_context or collect_task_context output for project facts, outline, relationships, and style constraints.' },
    },
    preconditions: [
      'Targets must already exist as Character rows under context.projectId.',
      'The LLM may enrich existing creative fields, but the backend will reject missing reusable profile fields.',
    ],
    postconditions: [
      'Returns preview candidates only; no database writes.',
      'Every candidate contains sourceTrace for the current agent run and must flow through validate_character_enrichment_preview before persistence.',
    ],
    failureHints: [
      { code: 'CHARACTER_NOT_FOUND', meaning: 'A requested Character ID/name/source selection matched no current-project rows.', suggestedRepair: 'Inspect project context and pass real Character IDs or names.' },
      { code: 'LLM_OUTPUT_INVALID', meaning: 'The LLM did not return complete reusable profile fields.', suggestedRepair: 'Regenerate with clearer character constraints; do not fill missing fields in code.' },
      { code: 'NO_ENRICHMENT_CANDIDATES', meaning: 'No enrichment candidates were produced.', suggestedRepair: 'Ask the user to choose target characters or broaden maxCharacters/sourceFilter.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'characterId', 'candidateId'],
      allowedSources: ['projectId from ToolContext only', 'characterId/name/source from AgentContext, prior tool output, or user message', 'candidateId generated by this preview tool'],
    },
  };

  constructor(private readonly llm: LlmGatewayService, private readonly prisma: PrismaService) {}

  async run(args: GenerateCharacterEnrichmentPreviewInput, context: ToolContext): Promise<CharacterEnrichmentPreviewOutput> {
    const instruction = requiredText(args.instruction, 'instruction');
    await context.updateProgress?.({
      phase: 'resolving_characters',
      phaseMessage: 'Resolving characters for enrichment',
      progressCurrent: 0,
      progressTotal: 1,
      timeoutMs: CHARACTER_ENRICHMENT_LLM_TIMEOUT_MS * (CHARACTER_ENRICHMENT_LLM_RETRIES + 1) + 5_000,
    });

    const characters = await loadTargetCharacters(this.prisma, context.projectId, args);
    const projectBrief = await loadProjectBrief(this.prisma, context.projectId);
    const snapshots = characters.map(characterSnapshot);

    await context.updateProgress?.({
      phase: 'calling_llm',
      phaseMessage: 'Generating character enrichment preview',
      progressCurrent: 0,
      progressTotal: 1,
      timeoutMs: CHARACTER_ENRICHMENT_LLM_TIMEOUT_MS * (CHARACTER_ENRICHMENT_LLM_RETRIES + 1),
    });

    const response = await this.llm.chatJson<unknown>(
      [
        {
          role: 'system',
          content: [
            'You are the AI Novel character enrichment agent. Return JSON only, no Markdown.',
            'Enrich existing Character rows only. Do not create new characters, chapters, outlines, lorebook entries, or prose.',
            'Return { "candidates": array, "assumptions": string[], "risks": string[] }.',
            'Each candidate must use a characterId from the provided candidatePool and return { characterId, changes, rationale, risks }.',
            `Allowed changes fields: ${CHARACTER_ENRICHMENT_FIELDS.join(', ')}.`,
            `Field enum: changes.scope may only be ${CHARACTER_SCOPE_VALUES.map((item) => `"${item}"`).join(', ')}.`,
            'If changes.scope is present, it must be exactly one of "global", "volume", or "chapter". Use "global" for whole-book, longline, cross-volume, series, or recurring roles; never output "series", "series_recurring", "book", "arc", "local", or Chinese scope labels.',
            'roleType is not an enum; write a short reusable narrative role label there.',
            'Every enriched character must be ready for downstream writing after changes: roleType, personalityCore, motivation, speechStyle, backstory, and growthArc must all be specific reusable prose.',
            'Use available project facts, outline signals, relationships, and user constraints. When you infer beyond explicit facts, record it in assumptions or risks.',
            'If you cannot safely enrich a character, omit that candidate and explain why in risks. Do not output placeholders.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: [
            `User instruction: ${instruction}`,
            `Selection: ${JSON.stringify(selectionSummary(args), null, 2)}`,
            `Project brief:\n${JSON.stringify(projectBrief, null, 2).slice(0, 10000)}`,
            `Candidate pool:\n${JSON.stringify(snapshots, null, 2).slice(0, 18000)}`,
            `Additional context:\n${JSON.stringify(args.context ?? {}, null, 2).slice(0, 18000)}`,
          ].join('\n\n'),
        },
      ],
      { appStep: 'generate_character_enrichment_preview', maxTokens: 9000, timeoutMs: CHARACTER_ENRICHMENT_LLM_TIMEOUT_MS, retries: CHARACTER_ENRICHMENT_LLM_RETRIES, temperature: 0.25 },
    );
    recordLlmUsage(context, 'generate_character_enrichment_preview', response.result);

    await context.updateProgress?.({ phase: 'validating', phaseMessage: 'Validating character enrichment preview structure', progressCurrent: 1, progressTotal: 1 });
    return normalizeCharacterEnrichmentPreview(response.data, snapshots, instruction, context);
  }
}

@Injectable()
export class ValidateCharacterEnrichmentPreviewTool implements BaseTool<ValidateCharacterEnrichmentPreviewInput, ValidateCharacterEnrichmentOutput> {
  name = 'validate_character_enrichment_preview';
  description = 'Validate character enrichment candidates, source traces, current-project references, field shapes, and write-time safety without writing tables.';
  inputSchema = {
    type: 'object' as const,
    required: ['preview'],
    additionalProperties: false,
    properties: {
      preview: { type: 'object' as const },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['valid', 'accepted', 'rejected', 'warnings', 'writePreview'],
    properties: {
      valid: { type: 'boolean' as const },
      accepted: { type: 'array' as const },
      rejected: { type: 'array' as const },
      warnings: { type: 'array' as const },
      writePreview: { type: 'object' as const },
    },
  };
  allowedModes: Array<'plan' | 'act'> = ['plan', 'act'];
  riskLevel: 'low' = 'low';
  requiresApproval = false;
  sideEffects: string[] = [];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Validate Character Enrichment Preview',
    description: 'Read-only validation gate for generate_character_enrichment_preview output. It validates real current-project Character IDs, source trace, allowed fields, and reusable profile completeness.',
    whenToUse: [
      'Immediately after generate_character_enrichment_preview and before persist_character_enrichment.',
      'The plan needs to prove character profile updates are structurally safe to write.',
    ],
    whenNotToUse: [
      'There is no character enrichment preview output.',
      'The target is import preview, outline candidate persistence, Story Bible entries, SceneCards, or chapter prose.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      preview: { source: 'previous_step', description: 'Output from generate_character_enrichment_preview.' },
    },
    failureHints: [
      { code: 'SOURCE_TRACE_INVALID', meaning: 'A candidate did not come from the current run character enrichment preview.', suggestedRepair: 'Regenerate the preview in the current run.' },
      { code: 'CHARACTER_REFERENCE_INVALID', meaning: 'A candidate points to a missing or outside-project Character row.', suggestedRepair: 'Inspect project context and regenerate with real Character IDs.' },
      { code: 'CHARACTER_PROFILE_INCOMPLETE', meaning: 'The after profile is still missing required reusable fields.', suggestedRepair: 'Regenerate the preview; do not fill missing creative fields in code.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'characterId', 'candidateId'],
      allowedSources: ['projectId from ToolContext only', 'characterId/sourceTrace from generate_character_enrichment_preview output'],
    },
  };

  constructor(private readonly prisma: PrismaService) {}

  async run(args: ValidateCharacterEnrichmentPreviewInput, context: ToolContext): Promise<ValidateCharacterEnrichmentOutput> {
    const preview = args.preview;
    if (!preview) throw new BadRequestException('validate_character_enrichment_preview requires preview output.');
    assertCharacterEnrichmentWritePlan(preview);
    const candidates = previewCandidates(preview);
    if (!candidates.length) throw new BadRequestException('validate_character_enrichment_preview requires at least one candidate.');

    const accepted: ValidateCharacterEnrichmentOutput['accepted'] = [];
    const rejected: ValidateCharacterEnrichmentOutput['rejected'] = [];
    const entries: ValidateCharacterEnrichmentOutput['writePreview']['entries'] = [];
    const warnings: string[] = [];
    const validatedAt = new Date().toISOString();

    for (const candidate of candidates) {
      const result = await validateCandidateForWrite(this.prisma, context, candidate, validatedAt);
      if (result.reasons.length) {
        rejected.push({ candidateId: candidate.candidateId, characterId: candidate.characterId, name: candidate.name, reasons: result.reasons });
        continue;
      }
      accepted.push({ candidateId: candidate.candidateId, characterId: candidate.characterId, name: result.current.name, sourceTrace: candidate.sourceTrace });
      entries.push({
        candidateId: candidate.candidateId,
        characterId: candidate.characterId,
        name: result.current.name,
        before: result.current.fields,
        after: buildAfterFields(result.current, candidate.fieldDiff, candidate.sourceTrace, context, validatedAt),
        fieldDiff: sanitizeCharacterChanges(candidate.fieldDiff),
        sourceTrace: candidate.sourceTrace,
      });
      warnings.push(...candidate.risks);
    }

    return {
      valid: accepted.length > 0 && rejected.length === 0,
      accepted,
      rejected,
      warnings: [...new Set(warnings.filter(Boolean))],
      writePreview: {
        target: 'Character',
        sourceKind: CHARACTER_ENRICHMENT_SOURCE_KIND,
        requiresApprovalBeforePersist: true,
        entries,
      },
    };
  }
}

@Injectable()
export class PersistCharacterEnrichmentTool implements BaseTool<PersistCharacterEnrichmentInput, PersistCharacterEnrichmentOutput> {
  name = 'persist_character_enrichment';
  description = 'Persist approved character enrichment candidates after validation and explicit user approval.';
  inputSchema = {
    type: 'object' as const,
    required: ['preview', 'validation'],
    additionalProperties: false,
    properties: {
      preview: { type: 'object' as const },
      validation: { type: 'object' as const },
      selectedCandidateIds: { type: 'array' as const, items: { type: 'string' as const } },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['updatedCount', 'skippedUnselectedCount', 'updatedCharacters', 'skippedUnselectedCandidates', 'perCharacterAudit', 'approval', 'persistedAt', 'approvalMessage'],
    properties: {
      updatedCount: { type: 'number' as const, minimum: 0 },
      skippedUnselectedCount: { type: 'number' as const, minimum: 0 },
      updatedCharacters: { type: 'array' as const },
      skippedUnselectedCandidates: { type: 'array' as const },
      perCharacterAudit: { type: 'array' as const },
      approval: { type: 'object' as const },
      persistedAt: { type: 'string' as const },
      approvalMessage: { type: 'string' as const },
    },
  };
  allowedModes: Array<'act'> = ['act'];
  riskLevel: 'medium' = 'medium';
  requiresApproval = true;
  sideEffects = ['update_character', 'invalidate_project_context_cache', 'invalidate_project_recall_cache'];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Persist Character Enrichment',
    description: 'After user approval, writes validated character enrichment candidates to existing Character rows in context.projectId only.',
    whenToUse: [
      'validate_character_enrichment_preview accepted candidates and the user approved writing them.',
      'The agent needs to update existing Character rows with enriched profile fields.',
    ],
    whenNotToUse: [
      'The run is in plan mode or lacks explicit user approval.',
      'There is no generate_character_enrichment_preview and validate_character_enrichment_preview output.',
      'The target is new character creation, outline candidate persistence, import preview persistence, or chapter prose.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      preview: { source: 'previous_step', description: 'Output from generate_character_enrichment_preview.' },
      validation: { source: 'previous_step', description: 'Output from validate_character_enrichment_preview.' },
      selectedCandidateIds: { source: 'previous_step', description: 'Optional candidate IDs copied from preview. Unknown IDs are rejected.' },
    },
    preconditions: [
      'context.mode must be act',
      'context.approved must be true',
      'preview.writePlan.requiresApprovalBeforePersist must be true',
      'validation.valid must be true',
    ],
    postconditions: [
      'Updates only existing Character rows under context.projectId.',
      'Rechecks validation at write time.',
      'Invalidates project context and recall caches for changed character profiles.',
    ],
    failureHints: [
      { code: 'APPROVAL_REQUIRED', meaning: 'The write step ran without act-mode approval.', suggestedRepair: 'Ask the user to approve the validated character enrichment.' },
      { code: 'VALIDATION_FAILED', meaning: 'Selected candidates are not accepted or no longer pass write-time validation.', suggestedRepair: 'Run validate_character_enrichment_preview again after resolving the issue.' },
      { code: 'UNKNOWN_SELECTION', meaning: 'selectedCandidateIds includes a candidate not present in the preview.', suggestedRepair: 'Use candidate IDs from generate_character_enrichment_preview output.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'characterId', 'candidateId'],
      allowedSources: ['projectId from ToolContext only', 'candidateId/sourceTrace from preview and validation outputs', 'characterId rechecked in current-project DB rows'],
    },
  };

  constructor(private readonly prisma: PrismaService, private readonly cacheService: NovelCacheService) {}

  async run(args: PersistCharacterEnrichmentInput, context: ToolContext): Promise<PersistCharacterEnrichmentOutput> {
    if (context.mode !== 'act') throw new BadRequestException('persist_character_enrichment can only run in Agent act mode.');
    if (!context.approved) throw new BadRequestException('persist_character_enrichment requires explicit user approval.');
    if (!args.preview) throw new BadRequestException('persist_character_enrichment requires generate_character_enrichment_preview output.');
    if (!args.validation) throw new BadRequestException('persist_character_enrichment requires validate_character_enrichment_preview output.');
    if (args.validation.valid !== true) throw new BadRequestException('validate_character_enrichment_preview did not pass; persist_character_enrichment will not write.');
    assertCharacterEnrichmentWritePlan(args.preview);
    if (args.validation.writePreview?.requiresApprovalBeforePersist !== true || args.validation.writePreview?.sourceKind !== CHARACTER_ENRICHMENT_SOURCE_KIND) {
      throw new BadRequestException('validate_character_enrichment_preview output has an invalid writePreview.');
    }

    const candidates = selectCandidates(args, previewCandidates(args.preview));
    assertSelectedAllowedByValidation(args.validation, candidates, context);
    const selectedIds = new Set(candidates.map((candidate) => candidate.candidateId));
    const skippedUnselectedCandidates = previewCandidates(args.preview)
      .filter((candidate) => !selectedIds.has(candidate.candidateId))
      .map((candidate) => ({ candidateId: candidate.candidateId, name: candidate.name }));
    const persistedAt = new Date().toISOString();

    const result = await this.prisma.$transaction(async (tx) => {
      const updatedCharacters: PersistCharacterEnrichmentOutput['updatedCharacters'] = [];
      const perCharacterAudit: PersistCharacterEnrichmentOutput['perCharacterAudit'] = [];

      for (const candidate of candidates) {
        const validationResult = await validateCandidateForWrite(tx, context, candidate, persistedAt);
        if (validationResult.reasons.length) {
          throw new BadRequestException(`Character enrichment write-time validation failed for ${candidate.name}: ${validationResult.reasons.join('; ')}`);
        }
        const after = buildAfterFields(validationResult.current, candidate.fieldDiff, candidate.sourceTrace, context, persistedAt);
        const data = characterUpdateData(candidate.fieldDiff, after.metadata);
        const updated = await tx.character.update({ where: { id: candidate.characterId }, data, select: characterSelect });
        const snapshot = characterSnapshot(updated);
        updatedCharacters.push({ characterId: snapshot.id, name: snapshot.name, fields: snapshot.fields });
        perCharacterAudit.push({
          candidateId: candidate.candidateId,
          characterId: candidate.characterId,
          name: snapshot.name,
          selected: true,
          action: 'updated',
          reason: 'Approved character enrichment candidate was persisted.',
          sourceStep: 'persist_character_enrichment',
        });
      }

      skippedUnselectedCandidates.forEach((candidate) => {
        const source = previewCandidates(args.preview).find((item) => item.candidateId === candidate.candidateId);
        if (!source) return;
        perCharacterAudit.push({
          candidateId: source.candidateId,
          characterId: source.characterId,
          name: source.name,
          selected: false,
          action: 'skipped_unselected',
          reason: 'Candidate was not selected for this approved persist step.',
          sourceStep: 'persist_character_enrichment',
        });
      });

      return { updatedCharacters, perCharacterAudit };
    });

    if (result.updatedCharacters.length) {
      await this.cacheService.deleteProjectChapterContexts(context.projectId);
      await this.cacheService.deleteProjectRecallResults(context.projectId);
    }

    return {
      updatedCount: result.updatedCharacters.length,
      skippedUnselectedCount: skippedUnselectedCandidates.length,
      updatedCharacters: result.updatedCharacters,
      skippedUnselectedCandidates,
      perCharacterAudit: result.perCharacterAudit,
      approval: { required: true, approved: context.approved, mode: context.mode },
      persistedAt,
      approvalMessage: 'Character enrichments were persisted only after approval, under context.projectId, with write-time validation.',
    };
  }
}

async function loadTargetCharacters(client: CharacterClient, projectId: string, args: GenerateCharacterEnrichmentPreviewInput): Promise<CharacterRow[]> {
  const project = await client.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) throw new NotFoundException(`Project not found: ${projectId}`);

  const maxCharacters = clampPositiveInt(args.maxCharacters, 16, 1, 50);
  const targetIds = stringArray(args.targetCharacterIds);
  const targetNames = stringArray(args.targetNames);
  const sourceFilter = stringArray(args.sourceFilter);
  const selectionMode = normalizeSelectionMode(args.selectionMode, { targetIds, targetNames, sourceFilter });

  let rows: CharacterRow[];
  if (targetIds.length) {
    rows = await client.character.findMany({ where: { projectId, id: { in: targetIds } }, orderBy: { createdAt: 'asc' }, select: characterSelect, take: Math.max(targetIds.length, maxCharacters) });
    const found = new Set(rows.map((row) => row.id));
    const missing = targetIds.filter((id) => !found.has(id));
    if (missing.length) throw new NotFoundException(`Character not found in project: ${missing.join(', ')}`);
  } else if (targetNames.length) {
    rows = await client.character.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' }, select: characterSelect, take: 200 });
    rows = resolveRowsByNames(rows, targetNames);
  } else if (sourceFilter.length) {
    rows = await client.character.findMany({ where: { projectId, source: { in: sourceFilter } }, orderBy: { createdAt: 'asc' }, select: characterSelect, take: maxCharacters });
  } else {
    rows = await client.character.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' }, select: characterSelect, take: maxCharacters });
  }

  const selected = selectionMode === 'sparse' ? rows.filter(isSparseCharacter) : rows;
  if (!selected.length) throw new NotFoundException('No Character rows matched the enrichment selection.');
  return selected.slice(0, maxCharacters);
}

async function loadProjectBrief(client: CharacterClient, projectId: string) {
  const [project, volumes, chapters, lorebookEntries, relationships] = await Promise.all([
    client.project.findUnique({ where: { id: projectId }, select: { title: true, genre: true, theme: true, tone: true, logline: true, synopsis: true, outline: true } }),
    client.volume.findMany({ where: { projectId }, orderBy: { volumeNo: 'asc' }, select: { volumeNo: true, title: true, synopsis: true, objective: true, chapterCount: true }, take: 12 }),
    client.chapter.findMany({ where: { projectId }, orderBy: { chapterNo: 'asc' }, select: { chapterNo: true, title: true, objective: true, conflict: true, outline: true }, take: 40 }),
    client.lorebookEntry.findMany({ where: { projectId, status: { not: 'archived' } }, orderBy: { createdAt: 'asc' }, select: { title: true, entryType: true, summary: true, content: true, tags: true }, take: 30 }),
    client.relationshipEdge.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' }, select: { characterAName: true, characterBName: true, relationType: true, publicState: true, hiddenState: true, conflictPoint: true, emotionalArc: true }, take: 50 }),
  ]);

  return {
    project,
    volumes,
    chapters,
    lorebookEntries: lorebookEntries.map((entry) => ({
      title: entry.title,
      entryType: entry.entryType,
      summary: entry.summary,
      content: compactText(entry.content, 600),
      tags: stringArray(entry.tags),
    })),
    relationships,
  };
}

function resolveRowsByNames(rows: CharacterRow[], targetNames: string[]): CharacterRow[] {
  const result: CharacterRow[] = [];
  for (const name of targetNames) {
    const key = normalizeKey(name);
    const matches = rows.filter((row) => normalizeKey(row.name) === key || stringArray(row.alias).some((alias) => normalizeKey(alias) === key));
    if (!matches.length) throw new NotFoundException(`Character not found in project by name: ${name}`);
    if (matches.length > 1) throw new BadRequestException(`Ambiguous Character name in project: ${name}`);
    if (!result.some((row) => row.id === matches[0].id)) result.push(matches[0]);
  }
  return result;
}

function normalizeCharacterEnrichmentPreview(data: unknown, snapshots: CharacterSnapshot[], instruction: string, context: ToolContext): CharacterEnrichmentPreviewOutput {
  const record = asRecord(data);
  const rawCandidates = arrayOfRecords(record.candidates);
  if (!rawCandidates.length) throw new Error('generate_character_enrichment_preview requires at least one LLM candidate.');
  const byId = new Map(snapshots.map((snapshot) => [snapshot.id, snapshot]));
  const candidates = rawCandidates.map((candidate, index) => {
    const characterId = requiredText(candidate.characterId, `candidates[${index}].characterId`);
    const current = byId.get(characterId);
    if (!current) throw new Error(`candidates[${index}].characterId is not in the provided candidate pool: ${characterId}`);
    const changes = sanitizeCharacterChanges(candidate.changes);
    if (!Object.keys(changes).length) throw new Error(`candidates[${index}].changes must contain at least one changed field.`);
    const sourceTrace: CharacterEnrichmentSourceTrace = {
      sourceKind: CHARACTER_ENRICHMENT_SOURCE_KIND,
      originTool: CHARACTER_ENRICHMENT_ORIGIN_TOOL,
      agentRunId: context.agentRunId,
      characterId,
      instruction: compactText(instruction, 500),
    };
    const after = buildAfterFields(current, changes, sourceTrace, context);
    assertReusableProfileComplete(after, `candidates[${index}].after`);
    return {
      candidateId: buildCandidateId(current, instruction),
      characterId,
      name: current.name,
      before: current.fields,
      after,
      fieldDiff: changes,
      rationale: optionalText(candidate.rationale) ?? 'User requested richer character profile fields.',
      risks: stringArray(candidate.risks),
      sourceTrace,
      metadata: {
        sourceKind: CHARACTER_ENRICHMENT_SOURCE_KIND,
        sourceTool: CHARACTER_ENRICHMENT_ORIGIN_TOOL,
        sourceTrace,
      },
    };
  });

  return {
    candidates,
    assumptions: stringArray(record.assumptions),
    risks: stringArray(record.risks),
    writePlan: {
      mode: 'preview_only',
      target: 'Character',
      sourceKind: CHARACTER_ENRICHMENT_SOURCE_KIND,
      requiresValidation: true,
      requiresApprovalBeforePersist: true,
      allowedFields: [...CHARACTER_ENRICHMENT_FIELDS],
    },
  };
}

async function validateCandidateForWrite(client: CharacterClient, context: ToolContext, candidate: CharacterEnrichmentCandidate, timestamp?: string): Promise<{ current: CharacterSnapshot; reasons: string[] }> {
  const reasons: string[] = [];
  if (!candidate.candidateId) reasons.push('Missing candidateId.');
  if (!candidate.characterId) reasons.push('Missing characterId.');
  if (!sameSourceTrace(candidate.sourceTrace, context, candidate.characterId)) reasons.push('sourceTrace is not from generate_character_enrichment_preview in the current agent run.');

  let current: CharacterSnapshot | undefined;
  try {
    current = await resolveCharacterById(client, context.projectId, candidate.characterId);
  } catch (error) {
    reasons.push(error instanceof Error ? error.message : String(error));
  }

  try {
    const changes = sanitizeCharacterChanges(candidate.fieldDiff);
    if (!Object.keys(changes).length) reasons.push('fieldDiff is empty.');
    const after = current ? buildAfterFields(current, changes, candidate.sourceTrace, context, timestamp) : undefined;
    if (after) {
      assertReusableProfileComplete(after, candidate.name);
      assertChapterRange(after);
    }
  } catch (error) {
    reasons.push(error instanceof Error ? error.message : String(error));
  }

  return { current: current ?? { id: candidate.characterId, name: candidate.name, fields: {} }, reasons: [...new Set(reasons)] };
}

async function resolveCharacterById(client: CharacterClient, projectId: string, characterId: string): Promise<CharacterSnapshot> {
  const row = await client.character.findFirst({ where: { id: characterId, projectId }, select: characterSelect });
  if (!row) throw new NotFoundException(`Character not found in project: ${characterId}`);
  return characterSnapshot(row);
}

function characterSnapshot(row: CharacterRow): CharacterSnapshot {
  return {
    id: row.id,
    name: row.name,
    fields: {
      name: row.name,
      alias: stringArray(row.alias),
      roleType: row.roleType,
      personalityCore: row.personalityCore,
      motivation: row.motivation,
      speechStyle: row.speechStyle,
      backstory: row.backstory,
      growthArc: row.growthArc,
      isDead: row.isDead,
      scope: row.scope,
      activeFromChapter: row.activeFromChapter,
      activeToChapter: row.activeToChapter,
      source: row.source,
      metadata: asRecord(row.metadata),
      createdAt: row.createdAt?.toISOString?.() ?? row.createdAt,
      updatedAt: row.updatedAt?.toISOString?.() ?? row.updatedAt,
    },
  };
}

function buildAfterFields(current: CharacterSnapshot, changesValue: unknown, sourceTrace: CharacterEnrichmentSourceTrace, context: ToolContext, persistedAt?: string): Record<string, unknown> {
  const changes = sanitizeCharacterChanges(changesValue);
  return {
    ...current.fields,
    ...changes,
    metadata: mergeCharacterEnrichmentMetadata(current.fields.metadata, changes.metadata, sourceTrace, context, persistedAt),
  };
}

function sanitizeCharacterChanges(raw: unknown): Record<string, unknown> {
  const record = asRecord(raw);
  const unexpected = Object.keys(record).filter((key) => !CHARACTER_ENRICHMENT_FIELD_SET.has(key));
  if (unexpected.length) throw new Error(`Unsupported character enrichment fields: ${unexpected.join(', ')}`);
  const changes: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(record)) {
    if (value === undefined) continue;
    changes[field] = sanitizeCharacterField(field, value);
  }
  return changes;
}

function sanitizeCharacterField(field: string, value: unknown): unknown {
  if (field === 'metadata') {
    if (value === null) return {};
    const metadata = asRecord(value);
    if (value !== null && !Object.keys(metadata).length && typeof value !== 'object') throw new Error('character.metadata must be a JSON object.');
    delete metadata.locked;
    delete metadata.isLocked;
    delete metadata.lockState;
    return metadata;
  }
  if (field === 'alias') return stringArray(value).slice(0, 12);
  if (field === 'activeFromChapter' || field === 'activeToChapter') return nullablePositiveInt(value, `character.${field}`);
  if (field === 'scope') {
    const scope = nullableText(value);
    if (scope === null) return null;
    return normalizeCharacterScope(scope);
  }
  return nullableText(value);
}

function normalizeCharacterScope(value: string): 'global' | 'volume' | 'chapter' {
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const normalized = CHARACTER_SCOPE_ALIASES.get(key);
  if (normalized) return normalized;
  if (CHARACTER_SCOPE_SET.has(key)) return key as 'global' | 'volume' | 'chapter';
  throw new Error('character.scope must be one of global, volume, chapter.');
}

function characterUpdateData(changesValue: unknown, metadata: unknown): Prisma.CharacterUpdateInput {
  const changes = sanitizeCharacterChanges(changesValue);
  const data: Record<string, unknown> = { metadata: toJsonValue(metadata) };
  for (const key of Object.keys(changes)) {
    if (key === 'alias') data.alias = toJsonValue(changes.alias);
    else if (key !== 'metadata') data[key] = changes[key];
  }
  return data as Prisma.CharacterUpdateInput;
}

function mergeCharacterEnrichmentMetadata(existing: unknown, patch: unknown, sourceTrace: CharacterEnrichmentSourceTrace, context: ToolContext, persistedAt?: string): Record<string, unknown> {
  const base = { ...asRecord(existing), ...asRecord(patch) };
  delete base.locked;
  delete base.isLocked;
  delete base.lockState;
  return {
    ...base,
    sourceKind: CHARACTER_ENRICHMENT_SOURCE_KIND,
    sourceTool: persistedAt ? 'persist_character_enrichment' : CHARACTER_ENRICHMENT_ORIGIN_TOOL,
    sourceTrace,
    agentRunId: context.agentRunId,
    lastCharacterEnrichment: {
      candidateId: buildCandidateId({ id: sourceTrace.characterId, name: '', fields: {} }, sourceTrace.instruction),
      updatedAt: persistedAt ?? null,
    },
  };
}

function assertReusableProfileComplete(fields: Record<string, unknown>, label: string) {
  requiredText(fields.roleType, `${label}.roleType`, 2);
  requiredText(fields.personalityCore, `${label}.personalityCore`, 12);
  requiredText(fields.motivation, `${label}.motivation`, 12);
  requiredText(fields.speechStyle, `${label}.speechStyle`, 8);
  requiredText(fields.backstory, `${label}.backstory`, 16);
  requiredText(fields.growthArc, `${label}.growthArc`, 12);
}

function assertChapterRange(fields: Record<string, unknown>) {
  const from = optionalInt(fields.activeFromChapter);
  const to = optionalInt(fields.activeToChapter);
  if (from !== null && to !== null && from > to) throw new Error('Character active chapter range is invalid: activeFromChapter must be <= activeToChapter.');
}

function assertCharacterEnrichmentWritePlan(preview: CharacterEnrichmentPreviewOutput) {
  if (preview.writePlan?.target !== 'Character') throw new BadRequestException('Character enrichment preview has an invalid writePlan target.');
  if (preview.writePlan?.sourceKind !== CHARACTER_ENRICHMENT_SOURCE_KIND) throw new BadRequestException('Character enrichment preview sourceKind is invalid.');
  if (preview.writePlan?.requiresApprovalBeforePersist !== true) throw new BadRequestException('Character enrichment preview did not declare approval-before-persist.');
}

function previewCandidates(preview?: CharacterEnrichmentPreviewOutput): CharacterEnrichmentCandidate[] {
  return Array.isArray(preview?.candidates)
    ? preview.candidates.filter((item): item is CharacterEnrichmentCandidate => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    : [];
}

function selectCandidates(args: PersistCharacterEnrichmentInput, candidates: CharacterEnrichmentCandidate[]): CharacterEnrichmentCandidate[] {
  const selectedIds = stringArray(args.selectedCandidateIds);
  const candidateIds = new Set(candidates.map((candidate) => candidate.candidateId));
  const unknownIds = selectedIds.filter((candidateId) => !candidateIds.has(candidateId));
  if (unknownIds.length) throw new BadRequestException(`Unknown character enrichment candidateId selection: ${unknownIds.join(', ')}`);
  if (selectedIds.length) {
    const selected = new Set(selectedIds);
    return candidates.filter((candidate) => selected.has(candidate.candidateId));
  }
  const acceptedIds = new Set(stringArray(args.validation?.accepted?.map((item) => item.candidateId)));
  return acceptedIds.size ? candidates.filter((candidate) => acceptedIds.has(candidate.candidateId)) : candidates;
}

function assertSelectedAllowedByValidation(validation: ValidateCharacterEnrichmentOutput, selected: CharacterEnrichmentCandidate[], context: ToolContext) {
  const acceptedById = new Map(validation.accepted.map((item) => [item.candidateId, item]));
  const writeById = new Map(validation.writePreview?.entries?.map((entry) => [entry.candidateId, entry]) ?? []);
  const rejectedIds = new Set(validation.rejected.map((item) => item.candidateId));
  const errors: string[] = [];
  selected.forEach((candidate) => {
    const accepted = acceptedById.get(candidate.candidateId);
    const write = writeById.get(candidate.candidateId);
    if (rejectedIds.has(candidate.candidateId)) errors.push(`${candidate.name} was rejected by validate_character_enrichment_preview`);
    if (!accepted) errors.push(`${candidate.name} was not accepted by validate_character_enrichment_preview`);
    if (!write) errors.push(`${candidate.name} is missing validate_character_enrichment_preview writePreview`);
    if (accepted && accepted.characterId !== candidate.characterId) errors.push(`${candidate.candidateId} character reference does not match validation output`);
    if (!sameSourceTrace(candidate.sourceTrace, context, candidate.characterId) || !sameSourceTrace(accepted?.sourceTrace, context, candidate.characterId)) {
      errors.push(`${candidate.name} sourceTrace does not match validate_character_enrichment_preview output`);
    }
    if (!sameSourceTrace(write?.sourceTrace, context, candidate.characterId)) errors.push(`${candidate.name} sourceTrace does not match writePreview`);
  });
  if (errors.length) throw new BadRequestException(`validate_character_enrichment_preview output does not approve selected candidates: ${[...new Set(errors)].join('; ')}`);
}

function sameSourceTrace(trace: CharacterEnrichmentSourceTrace | undefined, context: ToolContext, characterId: string): boolean {
  return Boolean(trace)
    && trace?.sourceKind === CHARACTER_ENRICHMENT_SOURCE_KIND
    && trace?.originTool === CHARACTER_ENRICHMENT_ORIGIN_TOOL
    && trace?.agentRunId === context.agentRunId
    && trace?.characterId === characterId;
}

function selectionSummary(args: GenerateCharacterEnrichmentPreviewInput) {
  const targetIds = stringArray(args.targetCharacterIds);
  const targetNames = stringArray(args.targetNames);
  const sourceFilter = stringArray(args.sourceFilter);
  return {
    selectionMode: normalizeSelectionMode(args.selectionMode, { targetIds, targetNames, sourceFilter }),
    targetCharacterIds: targetIds,
    targetNames,
    sourceFilter,
    maxCharacters: clampPositiveInt(args.maxCharacters, 16, 1, 50),
  };
}

function normalizeSelectionMode(value: unknown, hints: { targetIds: string[]; targetNames: string[]; sourceFilter: string[] }): CharacterSelectionMode {
  const text = optionalText(value);
  if (text && CHARACTER_SELECTION_MODE_SET.has(text)) return text as CharacterSelectionMode;
  if (hints.targetIds.length) return 'by_id';
  if (hints.targetNames.length) return 'by_name';
  if (hints.sourceFilter.length) return 'by_source';
  return 'all';
}

function isSparseCharacter(row: CharacterRow): boolean {
  const reusableFields = [row.roleType, row.personalityCore, row.motivation, row.speechStyle, row.backstory, row.growthArc];
  return reusableFields.some((value) => !optionalText(value) || optionalText(value)!.length < 8);
}

function buildCandidateId(character: CharacterSnapshot, instruction: string): string {
  return `ce_${hashText(`${character.id}:${instruction}`).slice(0, 10)}`;
}

function hashText(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function recordLlmUsage(context: ToolContext, appStep: string, result: { model?: string; usage?: Record<string, number>; rawPayloadSummary?: Record<string, unknown>; elapsedMs?: number }) {
  context.recordLlmUsage?.({
    appStep,
    model: result.model,
    usage: result.usage,
    rawPayloadSummary: result.rawPayloadSummary,
    elapsedMs: result.elapsedMs,
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
}

function arrayOfRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item)) : [];
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => optionalText(item)).filter((item): item is string => Boolean(item));
}

function requiredText(value: unknown, label: string, minLength = 1): string {
  const text = optionalText(value);
  if (!text || text.length < minLength) throw new Error(`${label} must be a non-empty string${minLength > 1 ? ` of at least ${minLength} characters` : ''}.`);
  return text;
}

function optionalText(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

function nullableText(value: unknown): string | null {
  return optionalText(value) ?? null;
}

function optionalInt(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function nullablePositiveInt(value: unknown, label: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) throw new Error(`${label} must be a positive integer or null.`);
  return number;
}

function clampPositiveInt(value: unknown, fallback: number, min: number, max: number): number {
  const number = Number(value);
  if (!Number.isInteger(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

function compactText(value: unknown, maxLength: number): string {
  const text = optionalText(value) ?? '';
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function normalizeKey(value: string): string {
  return value.trim().toLowerCase();
}

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? {})) as Prisma.InputJsonValue;
}
