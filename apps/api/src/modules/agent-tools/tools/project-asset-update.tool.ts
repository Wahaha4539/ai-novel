import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NovelCacheService } from '../../../common/cache/novel-cache.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';

type ProjectAssetType = 'character' | 'lorebook_entry' | 'writing_rule';

interface ProjectAssetReferenceInput {
  assetType?: ProjectAssetType;
  assetId?: string;
  name?: string;
  title?: string;
}

interface GenerateProjectAssetUpdatePreviewInput extends ProjectAssetReferenceInput {
  instruction?: string;
  context?: Record<string, unknown>;
}

interface ValidateProjectAssetUpdateInput {
  preview?: ProjectAssetUpdatePreviewOutput;
}

interface PersistProjectAssetUpdateInput {
  preview?: ProjectAssetUpdatePreviewOutput;
  validation?: ValidateProjectAssetUpdateOutput;
  selectedCandidateIds?: string[];
}

interface ProjectAssetSourceTrace {
  sourceKind: 'planned_project_asset_update';
  originTool: 'generate_project_asset_update_preview';
  agentRunId: string;
  assetType: ProjectAssetType;
  assetId: string;
  instruction: string;
}

interface ProjectAssetSnapshot {
  assetType: ProjectAssetType;
  id: string;
  label: string;
  fields: Record<string, unknown>;
}

interface ProjectAssetUpdateCandidate {
  candidateId: string;
  assetType: ProjectAssetType;
  assetId: string;
  label: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  fieldDiff: Record<string, unknown>;
  rationale: string;
  risks: string[];
  sourceTrace: ProjectAssetSourceTrace;
  metadata: Record<string, unknown>;
}

export interface ProjectAssetUpdatePreviewOutput {
  candidates: ProjectAssetUpdateCandidate[];
  assumptions: string[];
  risks: string[];
  writePlan: {
    mode: 'preview_only';
    target: 'ProjectAsset';
    sourceKind: 'planned_project_asset_update';
    requiresValidation: boolean;
    requiresApprovalBeforePersist: boolean;
    supportedAssetTypes: ProjectAssetType[];
  };
}

export interface ValidateProjectAssetUpdateOutput {
  valid: boolean;
  accepted: Array<{
    candidateId: string;
    assetType: ProjectAssetType;
    assetId: string;
    label: string;
    sourceTrace: ProjectAssetSourceTrace;
  }>;
  rejected: Array<{
    candidateId: string;
    assetType: ProjectAssetType;
    assetId: string;
    label: string;
    reasons: string[];
  }>;
  warnings: string[];
  writePreview: {
    target: 'ProjectAsset';
    sourceKind: 'planned_project_asset_update';
    requiresApprovalBeforePersist: boolean;
    entries: Array<{
      candidateId: string;
      assetType: ProjectAssetType;
      assetId: string;
      label: string;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
      fieldDiff: Record<string, unknown>;
      sourceTrace: ProjectAssetSourceTrace;
    }>;
  };
}

export interface PersistProjectAssetUpdateOutput {
  updatedCount: number;
  skippedUnselectedCount: number;
  updatedAssets: Array<{ assetType: ProjectAssetType; assetId: string; label: string; fields: Record<string, unknown> }>;
  skippedUnselectedCandidates: Array<{ candidateId: string; label: string }>;
  perAssetAudit: Array<{
    candidateId: string;
    assetType: ProjectAssetType;
    assetId: string;
    label: string;
    selected: boolean;
    action: 'updated' | 'skipped_unselected';
    reason: string;
    sourceStep: 'persist_project_asset_update';
  }>;
  approval: { required: true; approved: boolean; mode: string };
  persistedAt: string;
  approvalMessage: string;
}

type ProjectAssetClient = PrismaService | Prisma.TransactionClient;

const PROJECT_ASSET_TYPES: ProjectAssetType[] = ['character', 'lorebook_entry', 'writing_rule'];
const PROJECT_ASSET_TYPE_SET = new Set<string>(PROJECT_ASSET_TYPES);
const PROJECT_ASSET_SOURCE_KIND = 'planned_project_asset_update' as const;
const PROJECT_ASSET_ORIGIN_TOOL = 'generate_project_asset_update_preview' as const;
const PROJECT_ASSET_UPDATE_LLM_TIMEOUT_MS = DEFAULT_LLM_TIMEOUT_MS;
const PROJECT_ASSET_UPDATE_LLM_RETRIES = 1;
const VALIDATION_SEVERITIES = new Set(['error', 'warning', 'info']);

const ALLOWED_FIELDS: Record<ProjectAssetType, Set<string>> = {
  character: new Set([
    'name',
    'alias',
    'roleType',
    'personalityCore',
    'motivation',
    'speechStyle',
    'backstory',
    'growthArc',
    'isDead',
    'scope',
    'activeFromChapter',
    'activeToChapter',
    'metadata',
  ]),
  lorebook_entry: new Set([
    'title',
    'entryType',
    'content',
    'summary',
    'tags',
    'priority',
    'triggerKeywords',
    'relatedEntityIds',
    'status',
    'metadata',
  ]),
  writing_rule: new Set([
    'ruleType',
    'title',
    'content',
    'severity',
    'appliesFromChapterNo',
    'appliesToChapterNo',
    'entityType',
    'entityRef',
    'status',
    'metadata',
  ]),
};

@Injectable()
export class GenerateProjectAssetUpdatePreviewTool implements BaseTool<GenerateProjectAssetUpdatePreviewInput, ProjectAssetUpdatePreviewOutput> {
  name = 'generate_project_asset_update_preview';
  description = 'Generate a preview for modifying one existing Character, LorebookEntry, or WritingRule asset. It never writes business tables.';
  inputSchema = {
    type: 'object' as const,
    required: ['assetType', 'instruction'],
    additionalProperties: false,
    properties: {
      assetType: { type: 'string' as const, enum: PROJECT_ASSET_TYPES },
      assetId: { type: 'string' as const },
      name: { type: 'string' as const },
      title: { type: 'string' as const },
      instruction: { type: 'string' as const, minLength: 1 },
      context: { type: 'object' as const },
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
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Generate Project Asset Update Preview',
    description: 'Plans a modification to an existing project asset row: Character, LorebookEntry, or WritingRule. The output is a preview candidate that must be validated and approved before persistence.',
    whenToUse: [
      'The user asks to modify an existing character profile, role setting, Story Bible/Lorebook entry, world fact, prop/power-system entry, or writing rule.',
      'The target asset is a real business asset, not an Agent artifact card or a story-unit preview.',
      'The change needs LLM-authored creative text or structured field edits before approval.',
    ],
    whenNotToUse: [
      'The user asks to modify storyUnitPlan/unit stories; use generate_story_units_preview and persist_story_units.',
      'The user asks to rewrite volume outline, chapter outline, Chapter.craftBrief, or SceneCard; use the dedicated outline/craftBrief/scene-card tools.',
      'The user asks to import assets from a source document; use the import preview tools.',
      'The target asset cannot be resolved to a current-project row by assetId, name, or title.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      assetType: { source: 'user_message', description: 'One of character, lorebook_entry, writing_rule. Choose from the user intent and target asset kind.' },
      assetId: { source: 'context', description: 'Real row ID from AgentContext or prior read output when available. Do not invent it.' },
      name: { source: 'user_message', description: 'Character name or alias when the target is a character and no ID is available.' },
      title: { source: 'user_message', description: 'LorebookEntry or WritingRule title when no ID is available.' },
      instruction: { source: 'user_message', description: 'The user modification request, including constraints and forbidden changes.' },
      context: { source: 'previous_step', description: 'Optional collect_task_context or inspect_project_context output for surrounding project facts.' },
    },
    preconditions: [
      'The target row must already exist in context.projectId.',
      'The tool may resolve natural names or titles to existing rows, but it must not create new assets.',
    ],
    postconditions: [
      'Returns preview candidates only; no database writes.',
      'Every candidate has sourceTrace for the current agent run and must flow through validate_project_asset_update before persistence.',
    ],
    failureHints: [
      { code: 'ASSET_NOT_FOUND', meaning: 'No current-project asset matched the structured target reference.', suggestedRepair: 'Use an exact assetId, character name, or asset title from project context.' },
      { code: 'ASSET_AMBIGUOUS', meaning: 'Multiple current-project assets matched the target reference.', suggestedRepair: 'Ask the user to choose one target row or pass assetId.' },
      { code: 'LLM_OUTPUT_INVALID', meaning: 'The LLM did not return a valid changes object.', suggestedRepair: 'Regenerate the preview with clearer target fields; do not fill missing creative fields in code.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'assetId', 'characterId', 'lorebookEntryId', 'writingRuleId'],
      allowedSources: ['projectId from ToolContext only', 'assetId/name/title from AgentContext, prior tool output, or user message', 'candidateId generated by this preview tool'],
    },
  };

  constructor(private readonly llm: LlmGatewayService, private readonly prisma: PrismaService) {}

  async run(args: GenerateProjectAssetUpdatePreviewInput, context: ToolContext): Promise<ProjectAssetUpdatePreviewOutput> {
    const assetType = requireAssetType(args.assetType);
    const instruction = requiredText(args.instruction, 'instruction');
    await context.updateProgress?.({
      phase: 'resolving_asset',
      phaseMessage: 'Resolving project asset for update preview',
      progressCurrent: 0,
      progressTotal: 1,
      timeoutMs: PROJECT_ASSET_UPDATE_LLM_TIMEOUT_MS * (PROJECT_ASSET_UPDATE_LLM_RETRIES + 1) + 5_000,
    });
    const asset = await resolveProjectAsset(this.prisma, context.projectId, { assetType, assetId: args.assetId, name: args.name, title: args.title });

    await context.updateProgress?.({
      phase: 'calling_llm',
      phaseMessage: 'Generating project asset update preview',
      progressCurrent: 0,
      progressTotal: 1,
      timeoutMs: PROJECT_ASSET_UPDATE_LLM_TIMEOUT_MS * (PROJECT_ASSET_UPDATE_LLM_RETRIES + 1),
    });

    const response = await this.llm.chatJson<unknown>(
      [
        {
          role: 'system',
          content: [
            'You are the AI Novel project asset editing agent. Return JSON only, no Markdown.',
            'Modify exactly one existing asset. Do not create new assets and do not write chapter prose.',
            'Return { "changes": object, "rationale": string, "assumptions": string[], "risks": string[] }.',
            `Allowed asset types and fields: ${JSON.stringify(allowedFieldSummary())}.`,
            'Only include fields that should change. If the requested modification cannot be done safely, return risks and an empty changes object.',
            'Do not invent database IDs. Preserve facts and user constraints from the current asset and context.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: [
            `Asset type: ${asset.assetType}`,
            `Target asset: ${JSON.stringify(asset, null, 2)}`,
            `User instruction: ${instruction}`,
            `Project context: ${JSON.stringify(args.context ?? {}, null, 2).slice(0, 18000)}`,
          ].join('\n\n'),
        },
      ],
      { appStep: 'generate_project_asset_update_preview', maxTokens: 5000, timeoutMs: PROJECT_ASSET_UPDATE_LLM_TIMEOUT_MS, retries: PROJECT_ASSET_UPDATE_LLM_RETRIES, temperature: 0.2 },
    );

    await context.updateProgress?.({ phase: 'validating', phaseMessage: 'Validating project asset update preview structure', progressCurrent: 1, progressTotal: 1 });
    return normalizeProjectAssetUpdatePreview(response.data, asset, instruction, context);
  }
}

@Injectable()
export class ValidateProjectAssetUpdateTool implements BaseTool<ValidateProjectAssetUpdateInput, ValidateProjectAssetUpdateOutput> {
  name = 'validate_project_asset_update';
  description = 'Validate project asset update preview structure, source trace, current-project references, locked-entry protection, and write-time safety without writing tables.';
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
    displayName: 'Validate Project Asset Update',
    description: 'Read-only validation gate for generate_project_asset_update_preview output. It validates structure, real current-project IDs, locked Lorebook protection, field types, and reference IDs.',
    whenToUse: [
      'Immediately after generate_project_asset_update_preview and before persist_project_asset_update.',
      'The plan needs to prove a real Character, LorebookEntry, or WritingRule update candidate is structurally safe to write.',
    ],
    whenNotToUse: [
      'There is no project asset update preview output.',
      'The target is a volume outline, chapter outline, Chapter.craftBrief, SceneCard, or imported asset preview with dedicated validators.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      preview: { source: 'previous_step', description: 'Output from generate_project_asset_update_preview.' },
    },
    failureHints: [
      { code: 'SOURCE_TRACE_INVALID', meaning: 'A candidate did not come from the current run project asset update preview.', suggestedRepair: 'Regenerate the preview in the current run.' },
      { code: 'LOCKED_ASSET', meaning: 'The target LorebookEntry is locked or candidate metadata tries to lock/unlock an entry.', suggestedRepair: 'Do not modify locked facts through the agent; ask the user to unlock or choose another asset.' },
      { code: 'REFERENCE_INVALID', meaning: 'A relatedEntityIds value does not point to a current-project supported row.', suggestedRepair: 'Use real IDs from project context or leave relatedEntityIds unchanged.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'assetId', 'candidateId'],
      allowedSources: ['projectId from ToolContext only', 'assetId/sourceTrace from generate_project_asset_update_preview output', 'reference IDs read from current-project DB rows'],
    },
  };

  constructor(private readonly prisma: PrismaService) {}

  async run(args: ValidateProjectAssetUpdateInput, context: ToolContext): Promise<ValidateProjectAssetUpdateOutput> {
    const preview = args.preview;
    if (!preview) throw new BadRequestException('validate_project_asset_update requires preview output.');
    assertProjectAssetWritePlan(preview);
    const candidates = previewCandidates(preview);
    if (!candidates.length) throw new BadRequestException('validate_project_asset_update requires at least one candidate.');

    const accepted: ValidateProjectAssetUpdateOutput['accepted'] = [];
    const rejected: ValidateProjectAssetUpdateOutput['rejected'] = [];
    const entries: ValidateProjectAssetUpdateOutput['writePreview']['entries'] = [];
    const warnings: string[] = [];

    for (const candidate of candidates) {
      const result = await validateCandidateForWrite(this.prisma, context, candidate);
      if (result.reasons.length) {
        rejected.push({ candidateId: candidate.candidateId, assetType: candidate.assetType, assetId: candidate.assetId, label: candidate.label, reasons: result.reasons });
        continue;
      }
      accepted.push({ candidateId: candidate.candidateId, assetType: candidate.assetType, assetId: candidate.assetId, label: candidate.label, sourceTrace: candidate.sourceTrace });
      entries.push({
        candidateId: candidate.candidateId,
        assetType: candidate.assetType,
        assetId: candidate.assetId,
        label: candidate.label,
        before: result.current.fields,
        after: buildAfterFields(result.current, candidate, context, new Date().toISOString()),
        fieldDiff: sanitizeChanges(candidate.assetType, candidate.fieldDiff),
        sourceTrace: candidate.sourceTrace,
      });
      if (candidate.assetType === 'lorebook_entry' && candidate.fieldDiff.status === 'archived') {
        warnings.push(`${candidate.label} will be archived and may stop participating in recall.`);
      }
    }

    return {
      valid: accepted.length > 0 && rejected.length === 0,
      accepted,
      rejected,
      warnings: [...new Set(warnings)],
      writePreview: {
        target: 'ProjectAsset',
        sourceKind: PROJECT_ASSET_SOURCE_KIND,
        requiresApprovalBeforePersist: true,
        entries,
      },
    };
  }
}

@Injectable()
export class PersistProjectAssetUpdateTool implements BaseTool<PersistProjectAssetUpdateInput, PersistProjectAssetUpdateOutput> {
  name = 'persist_project_asset_update';
  description = 'Persist approved Character, LorebookEntry, or WritingRule update candidates after validation and explicit user approval.';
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
    required: ['updatedCount', 'skippedUnselectedCount', 'updatedAssets', 'skippedUnselectedCandidates', 'perAssetAudit', 'approval', 'persistedAt', 'approvalMessage'],
    properties: {
      updatedCount: { type: 'number' as const, minimum: 0 },
      skippedUnselectedCount: { type: 'number' as const, minimum: 0 },
      updatedAssets: { type: 'array' as const },
      skippedUnselectedCandidates: { type: 'array' as const },
      perAssetAudit: { type: 'array' as const },
      approval: { type: 'object' as const },
      persistedAt: { type: 'string' as const },
      approvalMessage: { type: 'string' as const },
    },
  };
  allowedModes: Array<'act'> = ['act'];
  riskLevel: 'medium' = 'medium';
  requiresApproval = true;
  sideEffects = ['update_character', 'update_lorebook_entry', 'update_writing_rule', 'invalidate_project_context_cache', 'invalidate_project_recall_cache'];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Persist Project Asset Update',
    description: 'After user approval, writes validated update candidates to existing Character, LorebookEntry, or WritingRule rows in context.projectId only.',
    whenToUse: [
      'validate_project_asset_update has accepted candidates and the user approved writing them.',
      'The agent needs to modify existing project/business assets rather than only replan preview artifacts.',
    ],
    whenNotToUse: [
      'The run is in plan mode or lacks explicit user approval.',
      'There is no generate_project_asset_update_preview and validate_project_asset_update output.',
      'The target is an outline, craftBrief, SceneCard, imported asset preview, or chapter prose with a dedicated persistence tool.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      preview: { source: 'previous_step', description: 'Output from generate_project_asset_update_preview.' },
      validation: { source: 'previous_step', description: 'Output from validate_project_asset_update.' },
      selectedCandidateIds: { source: 'previous_step', description: 'Optional candidate IDs copied from the preview. Unknown IDs are rejected.' },
    },
    preconditions: [
      'context.mode must be act',
      'context.approved must be true',
      'preview.writePlan.requiresApprovalBeforePersist must be true',
      'validation.valid must be true',
    ],
    postconditions: [
      'Updates only existing rows under context.projectId.',
      'Rechecks validation at write time, including locked LorebookEntry protection and relatedEntityIds scope.',
      'Invalidates project context and recall caches for changed assets.',
    ],
    failureHints: [
      { code: 'APPROVAL_REQUIRED', meaning: 'The write step ran without act-mode approval.', suggestedRepair: 'Ask the user to approve the validated asset update.' },
      { code: 'VALIDATION_FAILED', meaning: 'The selected candidates are not accepted by validation or no longer pass write-time validation.', suggestedRepair: 'Run validate_project_asset_update again after resolving the issue.' },
      { code: 'UNKNOWN_SELECTION', meaning: 'selectedCandidateIds includes a candidate not present in the preview.', suggestedRepair: 'Use candidate IDs from generate_project_asset_update_preview output.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'assetId', 'candidateId'],
      allowedSources: ['projectId from ToolContext only', 'candidateId/sourceTrace from preview and validation outputs', 'assetId rechecked in current-project DB rows'],
    },
  };

  constructor(private readonly prisma: PrismaService, private readonly cacheService: NovelCacheService) {}

  async run(args: PersistProjectAssetUpdateInput, context: ToolContext): Promise<PersistProjectAssetUpdateOutput> {
    if (context.mode !== 'act') throw new BadRequestException('persist_project_asset_update can only run in Agent act mode.');
    if (!context.approved) throw new BadRequestException('persist_project_asset_update requires explicit user approval.');
    if (!args.preview) throw new BadRequestException('persist_project_asset_update requires generate_project_asset_update_preview output.');
    if (!args.validation) throw new BadRequestException('persist_project_asset_update requires validate_project_asset_update output.');
    if (args.validation.valid !== true) throw new BadRequestException('validate_project_asset_update did not pass; persist_project_asset_update will not write.');
    assertProjectAssetWritePlan(args.preview);
    if (args.validation.writePreview?.requiresApprovalBeforePersist !== true || args.validation.writePreview?.sourceKind !== PROJECT_ASSET_SOURCE_KIND) {
      throw new BadRequestException('validate_project_asset_update output has an invalid writePreview.');
    }

    const candidates = selectCandidates(args, previewCandidates(args.preview));
    assertSelectedAllowedByValidation(args.validation, candidates, context);
    const selectedIds = new Set(candidates.map((candidate) => candidate.candidateId));
    const skippedUnselectedCandidates = previewCandidates(args.preview)
      .filter((candidate) => !selectedIds.has(candidate.candidateId))
      .map((candidate) => ({ candidateId: candidate.candidateId, label: candidate.label }));
    const persistedAt = new Date().toISOString();

    const result = await this.prisma.$transaction(async (tx) => {
      const updatedAssets: PersistProjectAssetUpdateOutput['updatedAssets'] = [];
      const perAssetAudit: PersistProjectAssetUpdateOutput['perAssetAudit'] = [];

      for (const candidate of candidates) {
        const validationResult = await validateCandidateForWrite(tx, context, candidate);
        if (validationResult.reasons.length) {
          throw new BadRequestException(`Project asset write-time validation failed for ${candidate.label}: ${validationResult.reasons.join('; ')}`);
        }
        const updated = await updateAsset(tx, context, validationResult.current, candidate, persistedAt);
        updatedAssets.push(updated);
        perAssetAudit.push({
          candidateId: candidate.candidateId,
          assetType: candidate.assetType,
          assetId: candidate.assetId,
          label: candidate.label,
          selected: true,
          action: 'updated',
          reason: 'Approved project asset update candidate was persisted.',
          sourceStep: 'persist_project_asset_update',
        });
      }

      skippedUnselectedCandidates.forEach((candidate) => {
        const source = previewCandidates(args.preview).find((item) => item.candidateId === candidate.candidateId);
        if (!source) return;
        perAssetAudit.push({
          candidateId: source.candidateId,
          assetType: source.assetType,
          assetId: source.assetId,
          label: source.label,
          selected: false,
          action: 'skipped_unselected',
          reason: 'Candidate was not selected for this approved persist step.',
          sourceStep: 'persist_project_asset_update',
        });
      });

      return { updatedAssets, perAssetAudit };
    });

    if (result.updatedAssets.some((asset) => asset.assetType === 'character')) {
      await this.cacheService.deleteProjectChapterContexts(context.projectId);
    }
    if (result.updatedAssets.length) {
      await this.cacheService.deleteProjectRecallResults(context.projectId);
    }

    return {
      updatedCount: result.updatedAssets.length,
      skippedUnselectedCount: skippedUnselectedCandidates.length,
      updatedAssets: result.updatedAssets,
      skippedUnselectedCandidates,
      perAssetAudit: result.perAssetAudit,
      approval: { required: true, approved: context.approved, mode: context.mode },
      persistedAt,
      approvalMessage: 'Project asset updates were persisted only after approval, under context.projectId, with write-time validation.',
    };
  }
}

function normalizeProjectAssetUpdatePreview(data: unknown, asset: ProjectAssetSnapshot, instruction: string, context: ToolContext): ProjectAssetUpdatePreviewOutput {
  const record = asRecord(data);
  const changes = sanitizeChanges(asset.assetType, asRecord(record.changes));
  if (!Object.keys(changes).length) {
    throw new Error('generate_project_asset_update_preview requires LLM JSON with a non-empty changes object.');
  }
  const sourceTrace: ProjectAssetSourceTrace = {
    sourceKind: PROJECT_ASSET_SOURCE_KIND,
    originTool: PROJECT_ASSET_ORIGIN_TOOL,
    agentRunId: context.agentRunId,
    assetType: asset.assetType,
    assetId: asset.id,
    instruction: compactText(instruction, 500),
  };
  const candidate: ProjectAssetUpdateCandidate = {
    candidateId: buildCandidateId(asset, instruction),
    assetType: asset.assetType,
    assetId: asset.id,
    label: asset.label,
    before: asset.fields,
    after: { ...asset.fields, ...changes },
    fieldDiff: changes,
    rationale: optionalText(record.rationale) ?? 'User requested this project asset update.',
    risks: stringArray(record.risks),
    sourceTrace,
    metadata: {
      sourceKind: PROJECT_ASSET_SOURCE_KIND,
      sourceTool: PROJECT_ASSET_ORIGIN_TOOL,
      sourceTrace,
    },
  };
  return {
    candidates: [candidate],
    assumptions: stringArray(record.assumptions),
    risks: stringArray(record.risks),
    writePlan: {
      mode: 'preview_only',
      target: 'ProjectAsset',
      sourceKind: PROJECT_ASSET_SOURCE_KIND,
      requiresValidation: true,
      requiresApprovalBeforePersist: true,
      supportedAssetTypes: PROJECT_ASSET_TYPES,
    },
  };
}

async function validateCandidateForWrite(client: ProjectAssetClient, context: ToolContext, candidate: ProjectAssetUpdateCandidate): Promise<{ current: ProjectAssetSnapshot; reasons: string[] }> {
  const reasons: string[] = [];
  const sourceTrace = asRecord(candidate.sourceTrace);
  if (!candidate.candidateId) reasons.push('Missing candidateId.');
  if (!PROJECT_ASSET_TYPE_SET.has(candidate.assetType)) reasons.push(`Unsupported assetType: ${String(candidate.assetType)}.`);
  if (!candidate.assetId) reasons.push('Missing assetId.');
  if (
    sourceTrace.sourceKind !== PROJECT_ASSET_SOURCE_KIND
    || sourceTrace.originTool !== PROJECT_ASSET_ORIGIN_TOOL
    || sourceTrace.agentRunId !== context.agentRunId
    || sourceTrace.assetType !== candidate.assetType
    || sourceTrace.assetId !== candidate.assetId
  ) {
    reasons.push('sourceTrace is not from generate_project_asset_update_preview in the current agent run.');
  }

  let current: ProjectAssetSnapshot | undefined;
  try {
    current = await resolveProjectAsset(client, context.projectId, { assetType: candidate.assetType, assetId: candidate.assetId });
  } catch (error) {
    reasons.push(error instanceof Error ? error.message : String(error));
  }

  try {
    const changes = sanitizeChanges(candidate.assetType, candidate.fieldDiff);
    if (!Object.keys(changes).length) reasons.push('fieldDiff is empty.');
    if (hasLockedMetadata(changes.metadata)) reasons.push('metadata cannot set locked/isLocked/lockState/status.');
    if (current?.assetType === 'lorebook_entry') {
      if (isLockedSnapshot(current)) reasons.push('Locked LorebookEntry cannot be modified.');
      const status = optionalText(changes.status);
      if (status === 'locked') reasons.push('persist_project_asset_update cannot set LorebookEntry status=locked.');
      const relatedEntityIds = stringArray(changes.relatedEntityIds);
      const refs = await loadProjectReferenceIdSet(client, context.projectId, relatedEntityIds);
      relatedEntityIds.forEach((id) => {
        if (!looksLikeUuid(id)) reasons.push(`relatedEntityIds contains a non-UUID value: ${id}.`);
        else if (!refs.has(id)) reasons.push(`relatedEntityIds references an ID outside the current project or unsupported resource: ${id}.`);
      });
    }
    if (current?.assetType === 'writing_rule') {
      const after = { ...current.fields, ...changes };
      const from = optionalInt(after.appliesFromChapterNo);
      const to = optionalInt(after.appliesToChapterNo);
      if (from !== null && to !== null && from > to) reasons.push('WritingRule chapter range is invalid: appliesFromChapterNo must be <= appliesToChapterNo.');
    }
    if (current?.assetType === 'character') {
      const after = { ...current.fields, ...changes };
      const from = optionalInt(after.activeFromChapter);
      const to = optionalInt(after.activeToChapter);
      if (from !== null && to !== null && from > to) reasons.push('Character active chapter range is invalid: activeFromChapter must be <= activeToChapter.');
    }
  } catch (error) {
    reasons.push(error instanceof Error ? error.message : String(error));
  }

  return { current: current ?? emptySnapshot(candidate), reasons: [...new Set(reasons)] };
}

async function updateAsset(client: Prisma.TransactionClient, context: ToolContext, current: ProjectAssetSnapshot, candidate: ProjectAssetUpdateCandidate, persistedAt: string): Promise<PersistProjectAssetUpdateOutput['updatedAssets'][number]> {
  const after = buildAfterFields(current, candidate, context, persistedAt);
  if (candidate.assetType === 'character') {
    const data = characterUpdateData(candidate.fieldDiff, after.metadata);
    const updated = await client.character.update({ where: { id: candidate.assetId }, data, select: characterSelect });
    const snapshot = characterSnapshot(updated);
    return { assetType: snapshot.assetType, assetId: snapshot.id, label: snapshot.label, fields: snapshot.fields };
  }
  if (candidate.assetType === 'lorebook_entry') {
    const data = lorebookUpdateData(candidate.fieldDiff, after.metadata);
    const updated = await client.lorebookEntry.update({ where: { id: candidate.assetId }, data, select: lorebookSelect });
    const snapshot = lorebookSnapshot(updated);
    return { assetType: snapshot.assetType, assetId: snapshot.id, label: snapshot.label, fields: snapshot.fields };
  }
  const data = writingRuleUpdateData(candidate.fieldDiff, after.metadata);
  const updated = await client.writingRule.update({ where: { id: candidate.assetId }, data, select: writingRuleSelect });
  const snapshot = writingRuleSnapshot(updated);
  return { assetType: snapshot.assetType, assetId: snapshot.id, label: snapshot.label, fields: snapshot.fields };
}

function buildAfterFields(current: ProjectAssetSnapshot, candidate: ProjectAssetUpdateCandidate, context: ToolContext, persistedAt: string): Record<string, unknown> {
  const changes = sanitizeChanges(candidate.assetType, candidate.fieldDiff);
  return {
    ...current.fields,
    ...changes,
    metadata: mergeAgentUpdateMetadata(current.fields.metadata, changes.metadata, candidate, context, persistedAt),
  };
}

async function resolveProjectAsset(client: ProjectAssetClient, projectId: string, ref: ProjectAssetReferenceInput): Promise<ProjectAssetSnapshot> {
  const assetType = requireAssetType(ref.assetType);
  await assertProjectExists(client, projectId);
  if (assetType === 'character') return resolveCharacterAsset(client, projectId, ref);
  if (assetType === 'lorebook_entry') return resolveLorebookAsset(client, projectId, ref);
  return resolveWritingRuleAsset(client, projectId, ref);
}

async function assertProjectExists(client: ProjectAssetClient, projectId: string) {
  const project = await client.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) throw new NotFoundException(`Project not found: ${projectId}`);
}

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
  metadata: true,
} satisfies Prisma.CharacterSelect;

const lorebookSelect = {
  id: true,
  title: true,
  entryType: true,
  content: true,
  summary: true,
  tags: true,
  priority: true,
  triggerKeywords: true,
  relatedEntityIds: true,
  status: true,
  metadata: true,
} satisfies Prisma.LorebookEntrySelect;

const writingRuleSelect = {
  id: true,
  ruleType: true,
  title: true,
  content: true,
  severity: true,
  appliesFromChapterNo: true,
  appliesToChapterNo: true,
  entityType: true,
  entityRef: true,
  status: true,
  metadata: true,
} satisfies Prisma.WritingRuleSelect;

type CharacterRow = Prisma.CharacterGetPayload<{ select: typeof characterSelect }>;
type LorebookRow = Prisma.LorebookEntryGetPayload<{ select: typeof lorebookSelect }>;
type WritingRuleRow = Prisma.WritingRuleGetPayload<{ select: typeof writingRuleSelect }>;

async function resolveCharacterAsset(client: ProjectAssetClient, projectId: string, ref: ProjectAssetReferenceInput): Promise<ProjectAssetSnapshot> {
  const assetId = optionalText(ref.assetId);
  if (assetId) {
    const row = await client.character.findFirst({ where: { id: assetId, projectId }, select: characterSelect });
    if (!row) throw new NotFoundException(`Character not found in project: ${assetId}`);
    return characterSnapshot(row);
  }
  const name = optionalText(ref.name) ?? optionalText(ref.title);
  if (!name) throw new BadRequestException('Character update requires assetId or name.');
  const rows = await client.character.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' }, select: characterSelect, take: 200 });
  const key = normalizeKey(name);
  const matches = rows.filter((row) => normalizeKey(row.name) === key || stringArray(row.alias).some((alias) => normalizeKey(alias) === key));
  if (!matches.length) throw new NotFoundException(`Character not found in project by name: ${name}`);
  if (matches.length > 1) throw new BadRequestException(`Ambiguous Character name in project: ${name}`);
  return characterSnapshot(matches[0]);
}

async function resolveLorebookAsset(client: ProjectAssetClient, projectId: string, ref: ProjectAssetReferenceInput): Promise<ProjectAssetSnapshot> {
  const assetId = optionalText(ref.assetId);
  if (assetId) {
    const row = await client.lorebookEntry.findFirst({ where: { id: assetId, projectId }, select: lorebookSelect });
    if (!row) throw new NotFoundException(`LorebookEntry not found in project: ${assetId}`);
    return lorebookSnapshot(row);
  }
  const title = optionalText(ref.title) ?? optionalText(ref.name);
  if (!title) throw new BadRequestException('LorebookEntry update requires assetId or title.');
  const rows = await client.lorebookEntry.findMany({ where: { projectId, title: { equals: title, mode: 'insensitive' } }, orderBy: { createdAt: 'asc' }, select: lorebookSelect });
  if (!rows.length) throw new NotFoundException(`LorebookEntry not found in project by title: ${title}`);
  if (rows.length > 1) throw new BadRequestException(`Ambiguous LorebookEntry title in project: ${title}`);
  return lorebookSnapshot(rows[0]);
}

async function resolveWritingRuleAsset(client: ProjectAssetClient, projectId: string, ref: ProjectAssetReferenceInput): Promise<ProjectAssetSnapshot> {
  const assetId = optionalText(ref.assetId);
  if (assetId) {
    const row = await client.writingRule.findFirst({ where: { id: assetId, projectId }, select: writingRuleSelect });
    if (!row) throw new NotFoundException(`WritingRule not found in project: ${assetId}`);
    return writingRuleSnapshot(row);
  }
  const title = optionalText(ref.title) ?? optionalText(ref.name);
  if (!title) throw new BadRequestException('WritingRule update requires assetId or title.');
  const rows = await client.writingRule.findMany({ where: { projectId, title: { equals: title, mode: 'insensitive' } }, orderBy: { createdAt: 'asc' }, select: writingRuleSelect });
  if (!rows.length) throw new NotFoundException(`WritingRule not found in project by title: ${title}`);
  if (rows.length > 1) throw new BadRequestException(`Ambiguous WritingRule title in project: ${title}`);
  return writingRuleSnapshot(rows[0]);
}

function characterSnapshot(row: CharacterRow): ProjectAssetSnapshot {
  return {
    assetType: 'character',
    id: row.id,
    label: row.name,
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
      metadata: asRecord(row.metadata),
    },
  };
}

function lorebookSnapshot(row: LorebookRow): ProjectAssetSnapshot {
  return {
    assetType: 'lorebook_entry',
    id: row.id,
    label: row.title,
    fields: {
      title: row.title,
      entryType: row.entryType,
      content: row.content,
      summary: row.summary,
      tags: stringArray(row.tags),
      priority: row.priority,
      triggerKeywords: stringArray(row.triggerKeywords),
      relatedEntityIds: stringArray(row.relatedEntityIds),
      status: row.status,
      metadata: asRecord(row.metadata),
    },
  };
}

function writingRuleSnapshot(row: WritingRuleRow): ProjectAssetSnapshot {
  return {
    assetType: 'writing_rule',
    id: row.id,
    label: row.title,
    fields: {
      ruleType: row.ruleType,
      title: row.title,
      content: row.content,
      severity: row.severity,
      appliesFromChapterNo: row.appliesFromChapterNo,
      appliesToChapterNo: row.appliesToChapterNo,
      entityType: row.entityType,
      entityRef: row.entityRef,
      status: row.status,
      metadata: asRecord(row.metadata),
    },
  };
}

function sanitizeChanges(assetType: ProjectAssetType, raw: unknown): Record<string, unknown> {
  const record = asRecord(raw);
  const allowed = ALLOWED_FIELDS[assetType];
  const unexpected = Object.keys(record).filter((key) => !allowed.has(key));
  if (unexpected.length) throw new Error(`Unsupported ${assetType} update fields: ${unexpected.join(', ')}`);
  const changes: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(record)) {
    if (value === undefined) continue;
    changes[field] = sanitizeField(assetType, field, value);
  }
  return changes;
}

function sanitizeField(assetType: ProjectAssetType, field: string, value: unknown): unknown {
  if (field === 'metadata') {
    if (value === null) return {};
    const metadata = asRecord(value);
    if (value !== null && !Object.keys(metadata).length && typeof value !== 'object') throw new Error(`${assetType}.${field} must be a JSON object.`);
    return metadata;
  }
  if (field === 'alias' || field === 'tags' || field === 'triggerKeywords' || field === 'relatedEntityIds') return stringArray(value);
  if (field === 'isDead') return booleanValue(value, `${assetType}.${field}`);
  if (field === 'activeFromChapter' || field === 'activeToChapter' || field === 'appliesFromChapterNo' || field === 'appliesToChapterNo') return nullablePositiveInt(value, `${assetType}.${field}`);
  if (field === 'priority') return priorityValue(value);
  if (field === 'severity') {
    const severity = requiredText(value, `${assetType}.${field}`);
    if (!VALIDATION_SEVERITIES.has(severity)) throw new Error(`writing_rule.severity must be one of error, warning, info.`);
    return severity;
  }
  if (requiredStringField(assetType, field)) return requiredText(value, `${assetType}.${field}`);
  return nullableText(value);
}

function requiredStringField(assetType: ProjectAssetType, field: string): boolean {
  if (assetType === 'character') return field === 'name';
  if (assetType === 'lorebook_entry') return field === 'title' || field === 'entryType' || field === 'content' || field === 'status';
  return field === 'ruleType' || field === 'title' || field === 'content' || field === 'status';
}

function characterUpdateData(changesValue: unknown, metadata: unknown): Prisma.CharacterUpdateInput {
  const changes = sanitizeChanges('character', changesValue);
  const data: Record<string, unknown> = { metadata: toJsonValue(metadata) };
  for (const key of Object.keys(changes)) {
    if (key === 'alias') data.alias = toJsonValue(changes.alias);
    else if (key !== 'metadata') data[key] = changes[key];
  }
  return data as Prisma.CharacterUpdateInput;
}

function lorebookUpdateData(changesValue: unknown, metadata: unknown): Prisma.LorebookEntryUpdateInput {
  const changes = sanitizeChanges('lorebook_entry', changesValue);
  const data: Record<string, unknown> = { metadata: toJsonValue(metadata) };
  for (const key of Object.keys(changes)) {
    if (key === 'tags' || key === 'triggerKeywords' || key === 'relatedEntityIds') data[key] = toJsonValue(changes[key]);
    else if (key !== 'metadata') data[key] = changes[key];
  }
  return data as Prisma.LorebookEntryUpdateInput;
}

function writingRuleUpdateData(changesValue: unknown, metadata: unknown): Prisma.WritingRuleUpdateInput {
  const changes = sanitizeChanges('writing_rule', changesValue);
  const data: Record<string, unknown> = { metadata: toJsonValue(metadata) };
  for (const key of Object.keys(changes)) {
    if (key !== 'metadata') data[key] = changes[key];
  }
  return data as Prisma.WritingRuleUpdateInput;
}

async function loadProjectReferenceIdSet(client: ProjectAssetClient, projectId: string, ids: string[]): Promise<Set<string>> {
  const uuidIds = [...new Set(ids.filter(looksLikeUuid))];
  if (!uuidIds.length) return new Set();
  const [lorebookEntries, characters, chapters, volumes, relationships, timelineEvents] = await Promise.all([
    client.lorebookEntry.findMany({ where: { projectId, id: { in: uuidIds } }, select: { id: true } }),
    client.character.findMany({ where: { projectId, id: { in: uuidIds } }, select: { id: true } }),
    client.chapter.findMany({ where: { projectId, id: { in: uuidIds } }, select: { id: true } }),
    client.volume.findMany({ where: { projectId, id: { in: uuidIds } }, select: { id: true } }),
    client.relationshipEdge.findMany({ where: { projectId, id: { in: uuidIds } }, select: { id: true } }),
    client.timelineEvent.findMany({ where: { projectId, id: { in: uuidIds } }, select: { id: true } }),
  ]);
  return new Set([...lorebookEntries, ...characters, ...chapters, ...volumes, ...relationships, ...timelineEvents].map((item) => item.id));
}

function assertProjectAssetWritePlan(preview: ProjectAssetUpdatePreviewOutput) {
  if (preview.writePlan?.target !== 'ProjectAsset') throw new BadRequestException('Project asset preview has an invalid writePlan target.');
  if (preview.writePlan?.sourceKind !== PROJECT_ASSET_SOURCE_KIND) throw new BadRequestException('Project asset preview sourceKind is invalid.');
  if (preview.writePlan?.requiresApprovalBeforePersist !== true) throw new BadRequestException('Project asset preview did not declare approval-before-persist.');
}

function previewCandidates(preview?: ProjectAssetUpdatePreviewOutput): ProjectAssetUpdateCandidate[] {
  return Array.isArray(preview?.candidates)
    ? preview.candidates.filter((item): item is ProjectAssetUpdateCandidate => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    : [];
}

function selectCandidates(args: PersistProjectAssetUpdateInput, candidates: ProjectAssetUpdateCandidate[]): ProjectAssetUpdateCandidate[] {
  const selectedIds = stringArray(args.selectedCandidateIds);
  const candidateIds = new Set(candidates.map((candidate) => candidate.candidateId));
  const unknownIds = selectedIds.filter((candidateId) => !candidateIds.has(candidateId));
  if (unknownIds.length) throw new BadRequestException(`Unknown project asset update candidateId selection: ${unknownIds.join(', ')}`);
  if (selectedIds.length) {
    const selected = new Set(selectedIds);
    return candidates.filter((candidate) => selected.has(candidate.candidateId));
  }
  const acceptedIds = new Set(stringArray(args.validation?.accepted?.map((item) => item.candidateId)));
  return acceptedIds.size ? candidates.filter((candidate) => acceptedIds.has(candidate.candidateId)) : candidates;
}

function assertSelectedAllowedByValidation(validation: ValidateProjectAssetUpdateOutput, selected: ProjectAssetUpdateCandidate[], context: ToolContext) {
  const acceptedById = new Map(validation.accepted.map((item) => [item.candidateId, item]));
  const writeById = new Map(validation.writePreview?.entries?.map((entry) => [entry.candidateId, entry]) ?? []);
  const rejectedIds = new Set(validation.rejected.map((item) => item.candidateId));
  const errors: string[] = [];
  selected.forEach((candidate) => {
    const accepted = acceptedById.get(candidate.candidateId);
    const write = writeById.get(candidate.candidateId);
    if (rejectedIds.has(candidate.candidateId)) errors.push(`${candidate.label} was rejected by validate_project_asset_update`);
    if (!accepted) errors.push(`${candidate.label} was not accepted by validate_project_asset_update`);
    if (!write) errors.push(`${candidate.label} is missing validate_project_asset_update writePreview`);
    if (accepted && (accepted.assetId !== candidate.assetId || accepted.assetType !== candidate.assetType)) errors.push(`${candidate.candidateId} asset reference does not match validation output`);
    if (!sameSourceTrace(candidate.sourceTrace, accepted?.sourceTrace) || candidate.sourceTrace.agentRunId !== context.agentRunId) errors.push(`${candidate.label} sourceTrace does not match validate_project_asset_update output`);
    if (write && !sameSourceTrace(candidate.sourceTrace, write.sourceTrace)) errors.push(`${candidate.label} sourceTrace does not match writePreview`);
  });
  if (errors.length) throw new BadRequestException(`validate_project_asset_update output does not approve selected candidates: ${[...new Set(errors)].join('; ')}`);
}

function mergeAgentUpdateMetadata(existing: unknown, patch: unknown, candidate: ProjectAssetUpdateCandidate, context: ToolContext, persistedAt: string): Record<string, unknown> {
  const base = { ...asRecord(existing), ...asRecord(patch) };
  delete base.locked;
  delete base.isLocked;
  delete base.lockState;
  return {
    ...base,
    sourceKind: PROJECT_ASSET_SOURCE_KIND,
    sourceTool: 'persist_project_asset_update',
    sourceTrace: candidate.sourceTrace,
    agentRunId: context.agentRunId,
    lastAgentAssetUpdate: {
      candidateId: candidate.candidateId,
      assetType: candidate.assetType,
      updatedAt: persistedAt,
    },
  };
}

function isLockedSnapshot(snapshot: ProjectAssetSnapshot): boolean {
  return snapshot.assetType === 'lorebook_entry'
    && (snapshot.fields.status === 'locked' || hasLockedMetadata(snapshot.fields.metadata));
}

function hasLockedMetadata(metadata: unknown): boolean {
  const record = asRecord(metadata);
  return record.locked === true || record.isLocked === true || optionalText(record.lockState) === 'locked' || optionalText(record.status) === 'locked';
}

function requireAssetType(value: unknown): ProjectAssetType {
  const text = optionalText(value);
  if (!text || !PROJECT_ASSET_TYPE_SET.has(text)) throw new BadRequestException(`Unsupported project asset type: ${text ?? '<missing>'}`);
  return text as ProjectAssetType;
}

function emptySnapshot(candidate: ProjectAssetUpdateCandidate): ProjectAssetSnapshot {
  return { assetType: candidate.assetType, id: candidate.assetId, label: candidate.label, fields: {} };
}

function allowedFieldSummary(): Record<ProjectAssetType, string[]> {
  return {
    character: [...ALLOWED_FIELDS.character],
    lorebook_entry: [...ALLOWED_FIELDS.lorebook_entry],
    writing_rule: [...ALLOWED_FIELDS.writing_rule],
  };
}

function buildCandidateId(asset: ProjectAssetSnapshot, instruction: string): string {
  return `pau_${asset.assetType}_${hashText(`${asset.id}:${instruction}`).slice(0, 10)}`;
}

function hashText(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function sameSourceTrace(left?: ProjectAssetSourceTrace, right?: ProjectAssetSourceTrace): boolean {
  return Boolean(left && right)
    && left?.sourceKind === right?.sourceKind
    && left?.originTool === right?.originTool
    && left?.agentRunId === right?.agentRunId
    && left?.assetType === right?.assetType
    && left?.assetId === right?.assetId;
}

function requiredText(value: unknown, label: string): string {
  const text = optionalText(value);
  if (!text) throw new Error(`${label} is required.`);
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

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) return [...new Set(value.map(optionalText).filter((item): item is string => Boolean(item)))];
  const text = optionalText(value);
  return text ? [text] : [];
}

function booleanValue(value: unknown, label: string): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${label} must be boolean.`);
}

function nullablePositiveInt(value: unknown, label: string): number | null {
  if (value === null || value === '') return null;
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isInteger(numeric) || numeric < 1) throw new Error(`${label} must be a positive integer or null.`);
  return numeric;
}

function optionalInt(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isInteger(numeric) ? numeric : null;
}

function priorityValue(value: unknown): number {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isInteger(numeric) || numeric < 0 || numeric > 100) throw new Error('lorebook_entry.priority must be an integer between 0 and 100.');
  return numeric;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function compactText(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length > maxLength ? normalized.slice(0, maxLength) : normalized;
}

function normalizeKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function looksLikeUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}
