import { Injectable } from '@nestjs/common';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { normalizeLorebookEntryType } from '../../lorebook/lorebook-entry-types';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import type { StoryBiblePreviewCandidate, StoryBiblePreviewOutput, StoryBibleSourceTrace } from './generate-story-bible-preview.tool';

export interface GeneratePowerSystemPreviewInput {
  context?: Record<string, unknown>;
  instruction?: string;
  focus?: string[];
  maxCandidates?: number;
}

export interface PowerSystemLevel {
  name: string;
  order: number;
  capabilityChange: string;
  promotionRequirement: string;
  failureCost: string;
  narrativeFunction: string;
}

export interface PowerSystemBranch {
  name: string;
  role: string;
  strengths: string[];
  limits: string[];
}

export interface PowerSystemMetadata {
  source: string;
  coreRule: string;
  levels: PowerSystemLevel[];
  branches: PowerSystemBranch[];
  costsAndLimits: string[];
  forbiddenAbilities: string[];
  societyImpact: string[];
  outlineFit: string[];
  plotRiskControls: string[];
}

type PowerSystemLlmOutput = Partial<StoryBiblePreviewOutput> & { candidates?: unknown };

const POWER_SYSTEM_PREVIEW_LLM_TIMEOUT_MS = DEFAULT_LLM_TIMEOUT_MS;
const POWER_SYSTEM_PREVIEW_LLM_RETRIES = 1;
const POWER_SYSTEM_PREVIEW_PHASE_TIMEOUT_MS = POWER_SYSTEM_PREVIEW_LLM_TIMEOUT_MS * (POWER_SYSTEM_PREVIEW_LLM_RETRIES + 1) + 5_000;
const POWER_SYSTEM_REQUIRED_ARRAYS = ['branches', 'costsAndLimits', 'forbiddenAbilities', 'societyImpact', 'outlineFit', 'plotRiskControls'] as const;

@Injectable()
export class GeneratePowerSystemPreviewTool implements BaseTool<GeneratePowerSystemPreviewInput, StoryBiblePreviewOutput> {
  name = 'generate_power_system_preview';
  description = 'Generate an approval-ready power system Story Bible preview without writing to the database.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      context: { type: 'object' as const },
      instruction: { type: 'string' as const },
      focus: { type: 'array' as const, items: { type: 'string' as const } },
      maxCandidates: { type: 'number' as const, minimum: 1, maximum: 8, integer: true },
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
    displayName: 'Generate Power System Preview',
    description: 'Create a structured power_system Story Bible candidate from outline and worldbuilding context. This tool only previews LorebookEntry candidates and never persists data.',
    whenToUse: [
      'The user asks to design a power, magic, cultivation, class, rank, or ability system from the current outline.',
      'The result must become a Story Bible/LorebookEntry preview with levels, promotion, costs, limits, society impact, and outline fit.',
      'A later validate_power_system_preview step must check structure and creative rubric before validate_story_bible.',
    ],
    whenNotToUse: [
      'The user asks to write, rewrite, or polish chapter prose.',
      'The user asks to persist data immediately; validate_power_system_preview, validate_story_bible, and approved persist_story_bible must run later.',
      'The request only needs generic worldbuilding not centered on a power/rank/ability system.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      context: { source: 'previous_step', description: 'Project and task context from inspect_project_context or collect_task_context.' },
      instruction: { source: 'user_message', description: 'The user request and constraints for the power system.' },
      focus: { source: 'literal', description: 'Optional focus areas such as outline, locked_world_facts, lorebook, characters, factions.' },
      maxCandidates: { source: 'literal', description: 'Maximum power_system Story Bible candidates to preview. Defaults to 1; every returned candidate must be entryType=power_system.' },
    },
    examples: [
      {
        user: 'Design a complete power system from the current outline, with levels, promotion, costs, and society impact.',
        plan: [
          { tool: 'inspect_project_context', args: {} },
          { tool: 'collect_task_context', args: { taskType: 'power_system_design', focus: ['outline', 'lorebook', 'locked_world_facts', 'characters'] } },
          { tool: 'generate_power_system_preview', args: { context: '{{steps.collect_task_context.output}}', instruction: '{{context.userMessage}}', focus: ['power_system', 'outline_fit'] } },
          { tool: 'validate_power_system_preview', args: { preview: '{{steps.generate_power_system_preview.output}}', taskContext: '{{steps.collect_task_context.output}}' } },
          { tool: 'validate_story_bible', args: { preview: '{{steps.generate_power_system_preview.output}}', taskContext: '{{steps.collect_task_context.output}}' } },
        ],
      },
    ],
    failureHints: [
      { code: 'LLM_FAILED', meaning: 'The LLM call failed, timed out, or returned invalid JSON.', suggestedRepair: 'Retry with narrower context or clearer constraints.' },
      { code: 'INVALID_POWER_SYSTEM_PREVIEW', meaning: 'The LLM output is missing a power_system candidate, content, core rules, levels, costs, or outline fit.', suggestedRepair: 'Regenerate the preview instead of filling placeholders.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['entryId', 'projectId', 'chapterId'],
      allowedSources: ['candidateId generated from LLM candidate title/type', 'projectId from ToolContext only'],
    },
  };

  constructor(private readonly llm: LlmGatewayService) {}

  async run(args: GeneratePowerSystemPreviewInput, context: ToolContext): Promise<StoryBiblePreviewOutput> {
    const maxCandidates = Math.min(8, Math.max(1, Number(args.maxCandidates) || 1));
    const focus = this.stringArray(args.focus);
    const instruction = this.requiredText(args.instruction, 'instruction');
    await context.updateProgress?.({
      phase: 'calling_llm',
      phaseMessage: 'Generating power system preview',
      progressCurrent: 0,
      progressTotal: maxCandidates,
      timeoutMs: POWER_SYSTEM_PREVIEW_PHASE_TIMEOUT_MS,
    });

    const { data } = await this.llm.chatJson<PowerSystemLlmOutput>(
      [
        {
          role: 'system',
          content: [
            'You are the AI Novel power system planning agent. Return JSON only, no Markdown.',
            'Generate planned Story Bible assets for LorebookEntry storage, not chapter prose and not outline rewrites.',
            'Return exactly this top-level shape: {"candidates":[...],"assumptions":[...],"risks":[...]}.',
            'Return no more than Max candidates candidates. When Max candidates is 1, the candidates array must contain exactly one item.',
            'Every candidate must include non-empty title, entryType, summary, content, impactAnalysis, lockedFactHandling, tags, triggerKeywords, relatedEntityIds, priority, relatedExistingFacts, and metadata.',
            'Every candidate returned by this tool must be entryType="power_system". Do not create supporting institution, plot_safety, rule, or social impact candidates; include those details inside the power_system content and metadata.',
            'The first candidate must be entryType="power_system". Its content must be complete prose written by you, not a placeholder.',
            'The first candidate metadata.powerSystem must include source, coreRule, levels, branches, costsAndLimits, forbiddenAbilities, societyImpact, outlineFit, and plotRiskControls.',
            'levels must contain at least 3 items. Each level must include name, order, capabilityChange, promotionRequirement, failureCost, and narrativeFunction. order starts at 1 and is continuous.',
            'metadata.powerSystem.branches must be an array of objects with name, role, strengths array, and limits array.',
            'metadata.powerSystem.costsAndLimits, forbiddenAbilities, societyImpact, outlineFit, and plotRiskControls must be arrays of strings, not objects or prose blocks.',
            'Do not claim planned facts already happened unless the supplied context says they happened. Do not overwrite locked facts.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: `Instruction: ${instruction}
Focus: ${focus.join(', ') || 'power_system'}
Max candidates: ${maxCandidates}
Project context:
${JSON.stringify(args.context ?? {}, null, 2).slice(0, 26000)}`,
        },
      ],
      {
        appStep: 'generate_power_system_preview',
        maxTokens: Math.min(9000, maxCandidates * 1100 + 2600),
        timeoutMs: POWER_SYSTEM_PREVIEW_LLM_TIMEOUT_MS,
        retries: POWER_SYSTEM_PREVIEW_LLM_RETRIES,
        jsonMode: true,
      },
    );

    await context.updateProgress?.({ phase: 'validating', phaseMessage: 'Validating power system preview structure', progressCurrent: maxCandidates, progressTotal: maxCandidates });
    return this.normalize(data, args, context, maxCandidates);
  }

  private normalize(data: PowerSystemLlmOutput, args: GeneratePowerSystemPreviewInput, context: ToolContext, maxCandidates: number): StoryBiblePreviewOutput {
    if (!Array.isArray(data.candidates)) {
      throw new Error('generate_power_system_preview requires LLM JSON with candidates array.');
    }
    if (!data.candidates.length) {
      throw new Error('generate_power_system_preview requires at least one power_system candidate.');
    }

    const rawCandidates = data.candidates.slice(0, maxCandidates);
    const main = this.asRecord(rawCandidates[0]);
    if (!main) throw new Error('generate_power_system_preview first candidate must be an object.');
    if (this.normalizeEntryType(main.entryType) !== 'power_system') {
      throw new Error('generate_power_system_preview first candidate must have entryType=power_system.');
    }

    const focus = this.stringArray(args.focus);
    const instruction = this.requiredText(args.instruction, 'instruction');
    const contextSources = this.extractContextSources(args.context).slice(0, 12);
    const candidates = rawCandidates.map((raw, index) => this.normalizeCandidate(raw, index, instruction, focus, contextSources, context));
    candidates.forEach((candidate, index) => {
      if (candidate.entryType !== 'power_system') throw new Error(`generate_power_system_preview candidates[${index}].entryType must be power_system.`);
    });
    this.assertPowerSystemCandidate(candidates[0]);

    return {
      candidates,
      assumptions: this.stringArray(data.assumptions),
      risks: this.stringArray(data.risks),
      writePlan: {
        mode: 'preview_only',
        target: 'LorebookEntry',
        sourceKind: 'planned_story_bible_asset',
        requiresValidation: true,
        requiresApprovalBeforePersist: true,
      },
    };
  }

  private normalizeCandidate(raw: unknown, index: number, instruction: string, focus: string[], contextSources: StoryBibleSourceTrace['contextSources'], context: ToolContext): StoryBiblePreviewCandidate {
    const record = this.asRecord(raw);
    if (!record) throw new Error(`generate_power_system_preview candidate ${index + 1} must be an object.`);
    const title = this.requiredText(record.title, `candidates[${index}].title`);
    const entryType = this.normalizeEntryType(record.entryType);
    const summary = this.requiredText(record.summary, `candidates[${index}].summary`);
    const content = this.requiredText(record.content, `candidates[${index}].content`);
    const tags = this.stringArray(record.tags);
    const explicitTriggerKeywords = this.stringArray(record.triggerKeywords);
    const triggerKeywords = explicitTriggerKeywords.length
      ? explicitTriggerKeywords
      : [...new Set([title, ...tags].filter(Boolean))];
    const relatedEntityIds = this.stringArray(record.relatedEntityIds);
    const priority = Math.min(100, Math.max(0, Number(record.priority) || 50));
    const candidateId = this.text(record.candidateId, '') || this.buildCandidateId(title, entryType, index);
    const sourceTrace: StoryBibleSourceTrace = {
      sourceKind: 'planned_story_bible_asset',
      originTool: 'generate_power_system_preview',
      agentRunId: context.agentRunId,
      candidateIndex: index,
      instruction: this.compactText(instruction, 500),
      focus,
      contextSources,
    };
    const metadata = {
      ...this.requiredRecord(record.metadata, `candidates[${index}].metadata`),
      sourceKind: 'planned_story_bible_asset' as const,
      lifecycle: 'planned',
      sourceTool: 'generate_power_system_preview',
      sourceTrace,
    };

    return {
      candidateId,
      title,
      entryType,
      summary,
      content,
      tags,
      triggerKeywords,
      relatedEntityIds,
      priority,
      impactAnalysis: this.requiredText(record.impactAnalysis, `candidates[${index}].impactAnalysis`),
      relatedExistingFacts: this.stringArray(record.relatedExistingFacts),
      lockedFactHandling: this.requiredText(record.lockedFactHandling, `candidates[${index}].lockedFactHandling`),
      sourceTrace,
      metadata,
      diffKey: { title, entryType },
      proposedFields: { title, entryType, summary, content, tags, triggerKeywords, relatedEntityIds, priority },
    };
  }

  private assertPowerSystemCandidate(candidate: StoryBiblePreviewCandidate): void {
    if (candidate.entryType !== 'power_system') throw new Error('generate_power_system_preview main candidate must have entryType=power_system.');
    const metadata = this.requiredRecord(candidate.metadata, 'metadata');
    const powerSystem = this.powerSystemMetadata(metadata.powerSystem);
    if (powerSystem.levels.length < 3) throw new Error('metadata.powerSystem.levels must contain at least 3 levels.');
    powerSystem.levels.forEach((level, index) => {
      const expectedOrder = index + 1;
      if (level.order !== expectedOrder) throw new Error(`metadata.powerSystem.levels order must be continuous from 1; expected ${expectedOrder} at index ${index}.`);
    });
  }

  private powerSystemMetadata(value: unknown): PowerSystemMetadata {
    const record = this.requiredRecord(value, 'metadata.powerSystem');
    const levels = this.arrayOfRecords(record.levels, 'metadata.powerSystem.levels').map((item, index) => ({
      name: this.requiredText(item.name, `metadata.powerSystem.levels[${index}].name`),
      order: this.requiredPositiveInt(item.order, `metadata.powerSystem.levels[${index}].order`),
      capabilityChange: this.requiredText(item.capabilityChange, `metadata.powerSystem.levels[${index}].capabilityChange`),
      promotionRequirement: this.requiredText(item.promotionRequirement, `metadata.powerSystem.levels[${index}].promotionRequirement`),
      failureCost: this.requiredText(item.failureCost, `metadata.powerSystem.levels[${index}].failureCost`),
      narrativeFunction: this.requiredText(item.narrativeFunction, `metadata.powerSystem.levels[${index}].narrativeFunction`),
    }));
    const branches = this.arrayOfRecords(record.branches, 'metadata.powerSystem.branches').map((item, index) => ({
      name: this.requiredText(item.name, `metadata.powerSystem.branches[${index}].name`),
      role: this.requiredText(item.role, `metadata.powerSystem.branches[${index}].role`),
      strengths: this.stringArray(item.strengths),
      limits: this.stringArray(item.limits),
    }));
    for (const key of POWER_SYSTEM_REQUIRED_ARRAYS) {
      if (!Array.isArray(record[key])) throw new Error(`metadata.powerSystem.${key} must be an array.`);
    }

    return {
      source: this.requiredText(record.source, 'metadata.powerSystem.source'),
      coreRule: this.requiredText(record.coreRule, 'metadata.powerSystem.coreRule'),
      levels,
      branches,
      costsAndLimits: this.stringArray(record.costsAndLimits),
      forbiddenAbilities: this.stringArray(record.forbiddenAbilities),
      societyImpact: this.stringArray(record.societyImpact),
      outlineFit: this.stringArray(record.outlineFit),
      plotRiskControls: this.stringArray(record.plotRiskControls),
    };
  }

  private normalizeEntryType(value: unknown): string {
    return normalizeLorebookEntryType(this.requiredText(value, 'entryType'));
  }

  private buildCandidateId(title: string, entryType: string, index: number): string {
    const seed = `${index}:${entryType}:${title}`;
    let hash = 2166136261;
    for (let i = 0; i < seed.length; i += 1) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `psc_${index + 1}_${(hash >>> 0).toString(36)}`;
  }

  private extractContextSources(context?: Record<string, unknown>): StoryBibleSourceTrace['contextSources'] {
    if (!context) return [];
    return [
      ...this.sourceRefs(context.worldFacts, 'lorebook'),
      ...this.sourceRefs(context.lorebookEntries, 'lorebook'),
      ...this.sourceRefs(context.volumes, 'volume'),
      ...this.sourceRefs(context.chapters, 'chapter'),
      ...this.sourceRefs(context.characters, 'character'),
      ...this.sourceRefs(context.plotEvents, 'story_event'),
      ...this.sourceRefs(context.memoryChunks, 'memory'),
    ];
  }

  private sourceRefs(value: unknown, sourceType: string): StoryBibleSourceTrace['contextSources'] {
    if (!Array.isArray(value)) return [];
    return value
      .map((item) => this.asRecord(item))
      .filter((item): item is Record<string, unknown> => Boolean(item))
      .map((item) => ({
        sourceType,
        sourceId: this.text(item.id, '') || undefined,
        title: this.text(item.title, '') || this.text(item.summary, '') || undefined,
        locked: item.locked === true || this.text(item.status, '') === 'locked',
      }));
  }

  private compactText(value: string, maxLength: number): string {
    const text = value.replace(/\s+/g, ' ').trim();
    return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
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

  private requiredPositiveInt(value: unknown, path: string): number {
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric <= 0) throw new Error(`${path} must be a positive integer.`);
    return numeric;
  }

  private requiredRecord(value: unknown, path: string): Record<string, unknown> {
    const record = this.asRecord(value);
    if (!record) throw new Error(`${path} must be an object.`);
    return record;
  }

  private asRecord(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  }

  private arrayOfRecords(value: unknown, path: string): Array<Record<string, unknown>> {
    if (!Array.isArray(value)) throw new Error(`${path} must be an array.`);
    return value.map((item, index) => this.requiredRecord(item, `${path}[${index}]`));
  }

  private stringArray(value: unknown): string[] {
    return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()))] : [];
  }
}
