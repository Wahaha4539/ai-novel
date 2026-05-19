import { Injectable } from '@nestjs/common';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { normalizeLorebookEntryType } from '../../lorebook/lorebook-entry-types';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import type { StoryBiblePreviewCandidate, StoryBiblePreviewOutput, StoryBibleSourceTrace } from './generate-story-bible-preview.tool';
import { normalizeWithLlmRepair } from './structured-output-repair';

export type PropSystemScope = 'book' | 'volume' | 'character' | 'chapter';
export type PropNarrativeLevel = 'book' | 'volume' | 'character' | 'chapter' | 'scene';

export interface GeneratePropSystemPreviewInput {
  context?: Record<string, unknown>;
  instruction?: string;
  scope?: PropSystemScope;
  volumeNo?: number;
  chapterNo?: number;
  characterName?: string;
  focus?: string[];
  targetTotalCount?: number;
  maxStoryBibleCandidates?: number;
}

export interface PropPlanItem {
  title: string;
  propCategory: string;
  secondaryRoles: string[];
  narrativeLevel: PropNarrativeLevel;
  summary: string;
  ownerOrFaction?: string;
  firstAppearanceSuggestion?: string;
  payoffPlan?: string;
  constraints: string[];
  riskNotes: string[];
  shouldPersistToStoryBible: boolean;
}

export interface PropGuideline {
  title: string;
  narrativeUse: string;
  recommendedScenes: string[];
  constraints: string[];
  riskNotes: string[];
}

export interface PropSystemPreviewOutput extends StoryBiblePreviewOutput {
  propSystem: {
    scope: PropSystemScope;
    allocationRationale: string;
    bookLevelProps: PropPlanItem[];
    volumeLevelProps: PropPlanItem[];
    characterBoundProps: PropPlanItem[];
    chapterPropGuidelines: PropGuideline[];
  };
  storyBiblePreview: StoryBiblePreviewOutput;
  sceneOnlyCandidates: PropPlanItem[];
}

interface PropSystemLlmOutput {
  propSystem?: unknown;
  storyBiblePreview?: unknown;
  candidates?: unknown;
  sceneOnlyCandidates?: unknown;
  assumptions?: unknown;
  risks?: unknown;
}

interface PropSystemMetadata {
  propCategory: string;
  secondaryRoles: string[];
  narrativeLevel: Exclude<PropNarrativeLevel, 'scene'>;
  ownerOrFaction: string;
  firstAppearanceSuggestion: string;
  payoffPlan: string;
  constraints: string[];
  riskNotes: string[];
}

interface QuantityPlan {
  scope: PropSystemScope;
  targetTotalCount: number;
  maxStoryBibleCandidates: number;
  minTotalCount: number;
  minStoryBibleCandidates: number;
}

const PROP_SYSTEM_PREVIEW_LLM_TIMEOUT_MS = Math.min(DEFAULT_LLM_TIMEOUT_MS, 240_000);
const PROP_SYSTEM_PREVIEW_LLM_RETRIES = 0;
const PROP_SYSTEM_PREVIEW_PHASE_TIMEOUT_MS = PROP_SYSTEM_PREVIEW_LLM_TIMEOUT_MS * (PROP_SYSTEM_PREVIEW_LLM_RETRIES + 1) + 5_000;
const PROP_SYSTEM_PROMPT_CONTEXT_MAX_CHARS = 8_000;
const PROP_SYSTEM_MAX_OUTPUT_TOKENS = 7_500;
const PROP_SYSTEM_BATCHED_THRESHOLD = 10;
const PROP_SYSTEM_CANDIDATE_BATCH_SIZE = 5;

const SCOPE_DEFAULTS: Record<PropSystemScope, { total: number; storyBible: number; minTotal: number; minStoryBible: number }> = {
  book: { total: 30, storyBible: 15, minTotal: 30, minStoryBible: 15 },
  volume: { total: 12, storyBible: 8, minTotal: 8, minStoryBible: 5 },
  character: { total: 4, storyBible: 3, minTotal: 2, minStoryBible: 1 },
  chapter: { total: 5, storyBible: 2, minTotal: 3, minStoryBible: 0 },
};

@Injectable()
export class GeneratePropSystemPreviewTool implements BaseTool<GeneratePropSystemPreviewInput, PropSystemPreviewOutput> {
  name = 'generate_prop_system_preview';
  description = 'Generate a layered prop system preview and item Story Bible candidates without writing to the database.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      context: { type: 'object' as const },
      instruction: { type: 'string' as const },
      scope: { type: 'string' as const, enum: ['book', 'volume', 'character', 'chapter'] },
      volumeNo: { type: 'number' as const, minimum: 1, integer: true },
      chapterNo: { type: 'number' as const, minimum: 1, integer: true },
      characterName: { type: 'string' as const },
      focus: { type: 'array' as const, items: { type: 'string' as const } },
      targetTotalCount: { type: 'number' as const, minimum: 0, maximum: 120, integer: true },
      maxStoryBibleCandidates: { type: 'number' as const, minimum: 0, maximum: 50, integer: true },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['propSystem', 'storyBiblePreview', 'sceneOnlyCandidates', 'assumptions', 'risks', 'writePlan'],
    properties: {
      propSystem: { type: 'object' as const },
      storyBiblePreview: { type: 'object' as const },
      candidates: { type: 'array' as const },
      sceneOnlyCandidates: { type: 'array' as const },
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
    displayName: 'Generate Prop System Preview',
    description: 'Create a layered prop system for the requested scope plus entryType=item Story Bible candidates. This tool only previews data and never persists LorebookEntry rows.',
    whenToUse: [
      'The user asks for book props, prop system design, key props, clue items, evidence objects, tokens, equipment, magical tools, or relics.',
      'The result must distinguish long-term Story Bible items from scene-only props.',
      'A later validate_prop_system_preview step must check structure and creative rubric before validate_story_bible.',
    ],
    whenNotToUse: [
      'The user asks to write or polish chapter prose.',
      'The user wants to persist immediately; validate_prop_system_preview, validate_story_bible, and approved persist_story_bible must run later.',
      'The request only needs a single chapter draft mention of an existing prop.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      context: { source: 'previous_step', description: 'Project and task context from inspect_project_context or collect_task_context.' },
      instruction: { source: 'user_message', description: 'The user request and constraints for the prop system.' },
      scope: { source: 'literal', description: 'book by default; volume, character, or chapter when the user narrows the target.' },
      volumeNo: { source: 'resolver', description: 'Only pass when scope=volume or chapter context clearly identifies a volume number.' },
      chapterNo: { source: 'resolver', description: 'Only pass when scope=chapter.' },
      characterName: { source: 'resolver', description: 'Only pass when scope=character or the user names a target character.' },
      focus: { source: 'literal', description: 'Optional focus areas such as clue_props, evidence, emotional_anchors, power_tools, locked_world_facts.' },
      targetTotalCount: { source: 'literal', description: 'Total prop slots to plan. Defaults by scope: book 30, volume 12, character 4, chapter 5.' },
      maxStoryBibleCandidates: { source: 'literal', description: 'Maximum long-term item candidates to put in storyBiblePreview. Defaults by scope: book 15, volume 8, character 3, chapter 2.' },
    },
    examples: [
      {
        user: '帮我生成本书的道具体系，要能支撑全书，不要只给几个道具。',
        plan: [
          { tool: 'inspect_project_context', args: {} },
          { tool: 'collect_task_context', args: { taskType: 'prop_system_design', focus: ['outline', 'lorebook', 'locked_world_facts', 'characters'] } },
          { tool: 'generate_prop_system_preview', args: { context: '{{steps.collect_task_context.output}}', instruction: '{{context.userMessage}}', scope: 'book', focus: ['prop_system', 'story_bible_items'] } },
          { tool: 'validate_prop_system_preview', args: { preview: '{{steps.generate_prop_system_preview.output}}', taskContext: '{{steps.collect_task_context.output}}' } },
          { tool: 'validate_story_bible', args: { preview: '{{steps.generate_prop_system_preview.output.storyBiblePreview}}', taskContext: '{{steps.collect_task_context.output}}' } },
        ],
      },
    ],
    failureHints: [
      { code: 'LLM_FAILED', meaning: 'The LLM call failed, timed out, or returned invalid JSON.', suggestedRepair: 'Retry with narrower context or clearer constraints.' },
      { code: 'INVALID_PROP_SYSTEM_PREVIEW', meaning: 'The LLM output is missing prop layers, item candidates, constraints, payoff plans, or approval-before-persist metadata.', suggestedRepair: 'Regenerate the preview instead of filling prop placeholders in code.' },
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

  async run(args: GeneratePropSystemPreviewInput, context: ToolContext): Promise<PropSystemPreviewOutput> {
    const quantity = this.quantityPlan(args);
    const focus = this.stringArray(args.focus);
    const instruction = this.requiredText(args.instruction, 'instruction');
    const promptContext = this.promptContext(args.context);
    const maxOutputTokens = this.maxOutputTokens(quantity);
    if (this.shouldUseBatchedGeneration(quantity)) {
      return this.runBatchedGeneration(args, context, quantity, focus, instruction, promptContext);
    }

    await context.updateProgress?.({
      phase: 'calling_llm',
      phaseMessage: 'Generating layered prop system preview',
      progressCurrent: 0,
      progressTotal: quantity.targetTotalCount,
      timeoutMs: PROP_SYSTEM_PREVIEW_PHASE_TIMEOUT_MS,
    });

    const { data } = await this.llm.chatJson<PropSystemLlmOutput>(
      [
        {
          role: 'system',
          content: [
            'You are the AI Novel prop system planning agent. Return JSON only, no Markdown.',
            'Generate a layered prop system, not a small list of isolated prop names.',
            'Return exactly this top-level shape: {"propSystem":{...},"storyBiblePreview":{"candidates":[...]},"sceneOnlyCandidates":[...],"assumptions":[...],"risks":[...]}.',
            'propSystem must include scope, allocationRationale, bookLevelProps, volumeLevelProps, characterBoundProps, and chapterPropGuidelines. allocationRationale must be a string.',
            'Each propSystem prop item must use title, propCategory, secondaryRoles, narrativeLevel, summary, ownerOrFaction, firstAppearanceSuggestion, payoffPlan, constraints, riskNotes, and shouldPersistToStoryBible.',
            'Each chapterPropGuidelines item must use title, narrativeUse, recommendedScenes, constraints, and riskNotes.',
            'For book scope, bookLevelProps, volumeLevelProps, characterBoundProps, and chapterPropGuidelines must all be non-empty.',
            'Story Bible candidates are only for long-term props that need future recall. Scene-only props must stay in sceneOnlyCandidates and must not be added to storyBiblePreview by default.',
            'Every Story Bible candidate returned by this tool must be entryType="item". Do not return rules, powers, factions, locations, or settings as candidates.',
            'Every Story Bible candidate must include non-empty title, summary, content, impactAnalysis, lockedFactHandling, tags, triggerKeywords, relatedEntityIds, priority, relatedExistingFacts, and metadata.',
            'relatedEntityIds must contain only real UUIDs supplied by context/resolvers. If you only know a natural-language name, keep the name in prose/tags and set relatedEntityIds to [].',
            'Every candidate metadata.propSystem must include propCategory, secondaryRoles, narrativeLevel, ownerOrFaction, firstAppearanceSuggestion, payoffPlan, constraints, and riskNotes.',
            'metadata.propSystem.narrativeLevel for Story Bible candidates must be book, volume, character, or chapter; scene-only props are not Story Bible candidates.',
            'Do not claim planned props already appeared in chapter text unless the supplied context says they appeared. Do not overwrite locked facts.',
            'Do not use template placeholders such as Prop 1, Mysterious Item, TBD, or fill-in-later prose.',
            'Keep every field concise and specific: one sentence for summaries, payoffPlan, and each constraints/riskNotes array item is enough.',
            'When the request provides a candidate range rather than an exact count, return the minimum valid number of Story Bible candidates and distribute the remaining prop slots as concise propSystem or scene-only entries.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: `Instruction: ${instruction}
Scope: ${quantity.scope}
Volume No: ${args.volumeNo ?? 'not specified'}
Chapter No: ${args.chapterNo ?? 'not specified'}
Character Name: ${this.text(args.characterName, 'not specified')}
Focus: ${focus.join(', ') || 'prop_system'}
Target total prop slots: ${quantity.targetTotalCount}
Max Story Bible item candidates: ${quantity.maxStoryBibleCandidates}
Minimum Story Bible item candidates for this request: ${quantity.minStoryBibleCandidates}
Project context summary:
${JSON.stringify(promptContext, null, 2).slice(0, PROP_SYSTEM_PROMPT_CONTEXT_MAX_CHARS)}`,
        },
      ],
      {
        appStep: 'generate_prop_system_preview',
        temperature: 0.1,
        providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
        maxTokens: maxOutputTokens,
        timeoutMs: PROP_SYSTEM_PREVIEW_LLM_TIMEOUT_MS,
        retries: PROP_SYSTEM_PREVIEW_LLM_RETRIES,
        jsonMode: true,
      },
    );

    await context.updateProgress?.({ phase: 'validating', phaseMessage: 'Validating prop system preview structure', progressCurrent: quantity.targetTotalCount, progressTotal: quantity.targetTotalCount });
    return normalizeWithLlmRepair({
      toolName: this.name,
      loggerEventPrefix: 'prop_system_preview',
      llm: this.llm,
      context,
      data,
      normalize: (candidate) => this.normalize(candidate as PropSystemLlmOutput, args, context, quantity),
      shouldRepair: ({ error, data: invalidOutput }) => this.shouldRepairPropSystemOutput(invalidOutput, error),
      buildRepairMessages: ({ invalidOutput, validationError }) =>
        this.buildRepairMessages(invalidOutput, validationError, args, quantity, instruction, focus),
      progress: {
        phaseMessage: 'Repairing prop system preview structure',
        timeoutMs: PROP_SYSTEM_PREVIEW_LLM_TIMEOUT_MS,
      },
      llmOptions: {
        appStep: 'generate_prop_system_preview_repair',
        timeoutMs: PROP_SYSTEM_PREVIEW_LLM_TIMEOUT_MS,
        temperature: 0.1,
        providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
        maxTokens: maxOutputTokens,
      },
      maxRepairAttempts: 1,
    });
  }

  private shouldUseBatchedGeneration(quantity: QuantityPlan): boolean {
    return quantity.scope === 'book' && quantity.maxStoryBibleCandidates >= PROP_SYSTEM_BATCHED_THRESHOLD;
  }

  private async runBatchedGeneration(
    args: GeneratePropSystemPreviewInput,
    context: ToolContext,
    quantity: QuantityPlan,
    focus: string[],
    instruction: string,
    promptContext: Record<string, unknown>,
  ): Promise<PropSystemPreviewOutput> {
    await context.updateProgress?.({
      phase: 'calling_llm',
      phaseMessage: 'Generating layered prop system structure',
      progressCurrent: 0,
      progressTotal: quantity.targetTotalCount,
      timeoutMs: PROP_SYSTEM_PREVIEW_PHASE_TIMEOUT_MS,
    });

    const { data: structureData } = await this.llm.chatJson<PropSystemLlmOutput>(
      this.buildStructureMessages(args, quantity, instruction, focus, promptContext),
      {
        appStep: 'generate_prop_system_preview',
        temperature: 0.1,
        providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
        maxTokens: this.structureMaxOutputTokens(quantity),
        timeoutMs: PROP_SYSTEM_PREVIEW_LLM_TIMEOUT_MS,
        retries: PROP_SYSTEM_PREVIEW_LLM_RETRIES,
        jsonMode: true,
      },
    );

    const repairedStructure = await this.normalizeBatchedStructureWithRepair(structureData, args, context, quantity, instruction, focus);
    const { propSystem, sceneOnlyCandidates } = repairedStructure;
    const totalPlanned = this.totalPlannedCount(propSystem, sceneOnlyCandidates);
    if (totalPlanned < quantity.minTotalCount) {
      throw new Error(`generate_prop_system_preview planned ${totalPlanned} prop slots, fewer than required ${quantity.minTotalCount} for ${quantity.scope} scope.`);
    }

    const persistablePlanItems = this.persistablePlanItems(propSystem);
    if (persistablePlanItems.length < quantity.minStoryBibleCandidates) {
      throw new Error(`generate_prop_system_preview structure marked ${persistablePlanItems.length} Story Bible item candidates, fewer than required ${quantity.minStoryBibleCandidates} for ${quantity.scope} scope.`);
    }

    const selectedPlanItems = persistablePlanItems.slice(0, quantity.maxStoryBibleCandidates);
    const rawCandidates: unknown[] = [];
    for (let index = 0; index < selectedPlanItems.length; index += PROP_SYSTEM_CANDIDATE_BATCH_SIZE) {
      const batch = selectedPlanItems.slice(index, index + PROP_SYSTEM_CANDIDATE_BATCH_SIZE);
      await context.updateProgress?.({
        phase: 'calling_llm',
        phaseMessage: `Generating Story Bible item candidates ${index + 1}-${index + batch.length}`,
        progressCurrent: Math.min(index, quantity.targetTotalCount),
        progressTotal: quantity.targetTotalCount,
        timeoutMs: PROP_SYSTEM_PREVIEW_PHASE_TIMEOUT_MS,
      });
      const { data: candidateData } = await this.llm.chatJson<PropSystemLlmOutput>(
        this.buildCandidateBatchMessages(batch, args, quantity, instruction, focus, promptContext),
        {
          appStep: 'generate_prop_system_preview_candidates',
          temperature: 0.1,
          providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
          maxTokens: this.candidateBatchMaxOutputTokens(batch.length),
          timeoutMs: PROP_SYSTEM_PREVIEW_LLM_TIMEOUT_MS,
          retries: PROP_SYSTEM_PREVIEW_LLM_RETRIES,
          jsonMode: true,
        },
      );
      const storyBiblePreview = this.asRecord(candidateData.storyBiblePreview) ?? {};
      const batchCandidates = Array.isArray(storyBiblePreview.candidates)
        ? storyBiblePreview.candidates
        : Array.isArray(candidateData.candidates)
          ? candidateData.candidates
          : [];
      if (batchCandidates.length !== batch.length) {
        throw new Error(`generate_prop_system_preview candidate batch expected ${batch.length} candidates, got ${batchCandidates.length}.`);
      }
      rawCandidates.push(...batchCandidates);
    }

    await context.updateProgress?.({ phase: 'validating', phaseMessage: 'Validating prop system preview structure', progressCurrent: quantity.targetTotalCount, progressTotal: quantity.targetTotalCount });
    return this.normalize({
      propSystem,
      storyBiblePreview: { candidates: rawCandidates },
      sceneOnlyCandidates,
      assumptions: repairedStructure.assumptions,
      risks: repairedStructure.risks,
    }, args, context, quantity);
  }

  private async normalizeBatchedStructureWithRepair(
    data: PropSystemLlmOutput,
    args: GeneratePropSystemPreviewInput,
    context: ToolContext,
    quantity: QuantityPlan,
    instruction: string,
    focus: string[],
  ): Promise<{
    propSystem: PropSystemPreviewOutput['propSystem'];
    sceneOnlyCandidates: PropPlanItem[];
    assumptions: string[];
    risks: string[];
  }> {
    return normalizeWithLlmRepair({
      toolName: this.name,
      loggerEventPrefix: 'prop_system_preview.structure',
      llm: this.llm,
      context,
      data,
      normalize: (candidate) => {
        const output = this.asRecord(candidate) as PropSystemLlmOutput | null;
        if (!output) throw new Error('generate_prop_system_preview structure output must be an object.');
        return {
          propSystem: this.normalizePropSystem(output.propSystem, quantity),
          sceneOnlyCandidates: this.normalizeSceneOnlyCandidates(output.sceneOnlyCandidates),
          assumptions: this.stringArray(output.assumptions),
          risks: this.stringArray(output.risks),
        };
      },
      shouldRepair: ({ error, data: invalidOutput }) => this.shouldRepairPropSystemStructureOutput(invalidOutput, error),
      buildRepairMessages: ({ invalidOutput, validationError }) =>
        this.buildStructureRepairMessages(invalidOutput, validationError, args, quantity, instruction, focus),
      progress: {
        phaseMessage: 'Repairing prop system structure',
        timeoutMs: PROP_SYSTEM_PREVIEW_LLM_TIMEOUT_MS,
      },
      llmOptions: {
        appStep: 'generate_prop_system_preview_repair',
        timeoutMs: PROP_SYSTEM_PREVIEW_LLM_TIMEOUT_MS,
        temperature: 0.1,
        providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
        maxTokens: this.structureRepairMaxOutputTokens(quantity),
      },
      maxRepairAttempts: 1,
    });
  }

  private buildStructureMessages(
    args: GeneratePropSystemPreviewInput,
    quantity: QuantityPlan,
    instruction: string,
    focus: string[],
    promptContext: Record<string, unknown>,
  ): Array<{ role: 'system' | 'user'; content: string }> {
    return [
      {
        role: 'system',
        content: [
          'You are the AI Novel prop system structure planner. Return JSON only, no Markdown.',
          'Return exactly: {"propSystem":{...},"sceneOnlyCandidates":[...],"assumptions":[...],"risks":[...]}. Do not return Story Bible candidate prose in this step.',
          'propSystem must include scope, allocationRationale, bookLevelProps, volumeLevelProps, characterBoundProps, and chapterPropGuidelines.',
          'Each propSystem prop item must use title, propCategory, secondaryRoles, narrativeLevel, summary, ownerOrFaction, firstAppearanceSuggestion, payoffPlan, constraints, riskNotes, and shouldPersistToStoryBible.',
          `Mark at least ${quantity.minStoryBibleCandidates} non-scene prop items with shouldPersistToStoryBible=true so later batches can expand them into item Story Bible candidates.`,
          'sceneOnlyCandidates must contain only scene or chapter level temporary props with shouldPersistToStoryBible=false.',
          'Do not use template placeholders or claim planned props already appeared unless the supplied context says so.',
          'Keep every item concise and specific.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: `Instruction: ${instruction}
Scope: ${quantity.scope}
Volume No: ${args.volumeNo ?? 'not specified'}
Chapter No: ${args.chapterNo ?? 'not specified'}
Character Name: ${this.text(args.characterName, 'not specified')}
Focus: ${focus.join(', ') || 'prop_system'}
Target total prop slots: ${quantity.targetTotalCount}
Minimum Story Bible item candidates to mark: ${quantity.minStoryBibleCandidates}
Project context summary:
${JSON.stringify(promptContext, null, 2).slice(0, PROP_SYSTEM_PROMPT_CONTEXT_MAX_CHARS)}`,
      },
    ];
  }

  private buildCandidateBatchMessages(
    batch: PropPlanItem[],
    args: GeneratePropSystemPreviewInput,
    quantity: QuantityPlan,
    instruction: string,
    focus: string[],
    promptContext: Record<string, unknown>,
  ): Array<{ role: 'system' | 'user'; content: string }> {
    return [
      {
        role: 'system',
        content: [
          'You are the AI Novel Story Bible item candidate writer for a planned prop system. Return JSON only, no Markdown.',
          'Return exactly {"candidates":[...]} with one candidate for each supplied propPlanItem, in the same order.',
          'Every candidate must have entryType="item" and non-empty title, summary, content, impactAnalysis, lockedFactHandling, tags, triggerKeywords, relatedEntityIds, priority, relatedExistingFacts, and metadata.',
          'relatedEntityIds must contain only real UUIDs supplied by context/resolvers. If only a natural-language name is known, keep it in prose/tags and use relatedEntityIds=[].',
          'metadata.propSystem must include propCategory, secondaryRoles, narrativeLevel, ownerOrFaction, firstAppearanceSuggestion, payoffPlan, constraints, and riskNotes derived from the supplied propPlanItem.',
          'Do not create rules, factions, locations, powers, or settings as candidates. Do not add scene-only props.',
          'Keep candidate prose concise but complete; no placeholders and no deterministic templates.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify({
          instruction,
          scope: quantity.scope,
          volumeNo: args.volumeNo ?? null,
          chapterNo: args.chapterNo ?? null,
          characterName: args.characterName ?? null,
          focus,
          projectDigest: this.asRecord(promptContext.projectDigest) ?? {},
          propPlanItems: batch.map((item) => this.candidateBatchInput(item)),
        }),
      },
    ];
  }

  private shouldRepairPropSystemOutput(data: unknown, error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    if (!/propSystem\.(scope|allocationRationale|chapterPropGuidelines)/.test(message)) return false;
    const output = this.asRecord(data) ?? {};
    const propSystem = this.asRecord(output.propSystem) ?? {};
    if (!Object.keys(propSystem).length) return false;
    const hasPropLayer = ['bookLevelProps', 'volumeLevelProps', 'characterBoundProps', 'chapterPropGuidelines']
      .some((key) => Array.isArray(propSystem[key]));
    const storyBiblePreview = this.asRecord(output.storyBiblePreview) ?? {};
    const hasCandidates = Array.isArray(storyBiblePreview.candidates) || Array.isArray(output.candidates);
    return hasPropLayer && hasCandidates;
  }

  private shouldRepairPropSystemStructureOutput(data: unknown, error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    if (!/propSystem\.(scope|allocationRationale|chapterPropGuidelines)/.test(message)) return false;
    const output = this.asRecord(data) ?? {};
    const propSystem = this.asRecord(output.propSystem) ?? {};
    if (!Object.keys(propSystem).length) return false;
    return ['bookLevelProps', 'volumeLevelProps', 'characterBoundProps', 'chapterPropGuidelines']
      .some((key) => Array.isArray(propSystem[key]) || this.asRecord(propSystem[key]));
  }

  private buildRepairMessages(
    invalidOutput: unknown,
    validationError: string,
    args: GeneratePropSystemPreviewInput,
    quantity: QuantityPlan,
    instruction: string,
    focus: string[],
  ): Array<{ role: 'system' | 'user'; content: string }> {
    return [
      {
        role: 'system',
        content: [
          'You are a JSON structure repair agent for an AI Novel prop-system preview. Return JSON only, no Markdown.',
          'Repair only local structural omissions named by the validation error. Preserve the existing prop items, Story Bible candidate prose, constraints, payoff plans, risks, and scene-only items.',
          'Do not invent new prop content, do not add placeholder props, and do not turn scene-only props into Story Bible candidates.',
          'If the invalid output does not contain enough existing prop content to repair safely, return it unchanged so validation still fails.',
          'The repaired output must keep this top-level shape: {"propSystem":{...},"storyBiblePreview":{"candidates":[...]},"sceneOnlyCandidates":[...],"assumptions":[...],"risks":[...]}.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify({
          validationError,
          requestedScope: quantity.scope,
          volumeNo: args.volumeNo ?? null,
          chapterNo: args.chapterNo ?? null,
          characterName: args.characterName ?? null,
          instruction,
          focus,
          invalidOutput,
          requiredLocalFix: [
            'If propSystem.scope is missing, set it exactly to requestedScope while preserving all existing creative content.',
            'If propSystem.allocationRationale is missing or too short, write one concise rationale from the existing prop layers only; do not add props, candidates, plot facts, constraints, payoff plans, or scene-only items.',
            'If propSystem.chapterPropGuidelines is an object/map, convert its existing key/value guidance into an array of guideline objects with title, narrativeUse, recommendedScenes, constraints, and riskNotes; do not add prop items or Story Bible candidates.',
          ].join(' '),
        }),
      },
    ];
  }

  private buildStructureRepairMessages(
    invalidOutput: unknown,
    validationError: string,
    args: GeneratePropSystemPreviewInput,
    quantity: QuantityPlan,
    instruction: string,
    focus: string[],
  ): Array<{ role: 'system' | 'user'; content: string }> {
    return [
      {
        role: 'system',
        content: [
          'You are a JSON structure repair agent for an AI Novel prop-system structure preview. Return JSON only, no Markdown.',
          'Repair only local structural omissions named by the validation error. Preserve existing prop items, scene-only items, assumptions, risks, constraints, payoff plans, and risk notes.',
          'Do not invent new prop items, do not add Story Bible candidates, and do not turn scene-only props into persistent props.',
          'If chapterPropGuidelines is an object/map, convert the existing keys and values into an array. Use each key as title and the existing value as narrativeUse, then express recommendedScenes, constraints, and riskNotes as concise structure derived from that existing guidance.',
          'If the invalid output does not contain enough existing guideline content to repair safely, return it unchanged so validation still fails.',
          'The repaired output must keep this top-level shape: {"propSystem":{...},"sceneOnlyCandidates":[...],"assumptions":[...],"risks":[...]}.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify({
          validationError,
          requestedScope: quantity.scope,
          volumeNo: args.volumeNo ?? null,
          chapterNo: args.chapterNo ?? null,
          characterName: args.characterName ?? null,
          instruction,
          focus,
          invalidOutput,
          requiredLocalFix: [
            'If propSystem.scope is missing, set it exactly to requestedScope while preserving all existing creative content.',
            'If propSystem.allocationRationale is missing or too short, write one concise rationale from the existing prop layers only; do not add props, candidates, plot facts, constraints, payoff plans, or scene-only items.',
            'If propSystem.chapterPropGuidelines is an object/map, convert its existing entries into array items with title, narrativeUse, recommendedScenes, constraints, and riskNotes.',
          ].join(' '),
        }),
      },
    ];
  }

  private normalize(data: PropSystemLlmOutput, args: GeneratePropSystemPreviewInput, context: ToolContext, quantity: QuantityPlan): PropSystemPreviewOutput {
    const propSystem = this.normalizePropSystem(data.propSystem, quantity);
    const storyBiblePreviewRecord = this.requiredRecord(data.storyBiblePreview, 'storyBiblePreview');
    const rawCandidates = Array.isArray(storyBiblePreviewRecord.candidates)
      ? storyBiblePreviewRecord.candidates
      : Array.isArray(data.candidates)
        ? data.candidates
        : [];
    if (rawCandidates.length < quantity.minStoryBibleCandidates) {
      throw new Error(`generate_prop_system_preview requires at least ${quantity.minStoryBibleCandidates} item Story Bible candidates for ${quantity.scope} scope.`);
    }
    if (rawCandidates.length > quantity.maxStoryBibleCandidates) {
      throw new Error(`generate_prop_system_preview returned ${rawCandidates.length} Story Bible candidates, exceeding maxStoryBibleCandidates=${quantity.maxStoryBibleCandidates}.`);
    }

    const focus = this.stringArray(args.focus);
    const instruction = this.requiredText(args.instruction, 'instruction');
    const contextSources = this.extractContextSources(args.context).slice(0, 16);
    const candidates = rawCandidates.map((raw, index) => this.normalizeCandidate(raw, index, instruction, focus, contextSources, context));
    const sceneOnlyCandidates = this.normalizeSceneOnlyCandidates(data.sceneOnlyCandidates);
    const totalPlanned = this.totalPlannedCount(propSystem, sceneOnlyCandidates);
    if (totalPlanned < quantity.minTotalCount) {
      throw new Error(`generate_prop_system_preview planned ${totalPlanned} prop slots, fewer than required ${quantity.minTotalCount} for ${quantity.scope} scope.`);
    }

    const assumptions = this.stringArray(data.assumptions);
    const risks = this.stringArray(data.risks);
    const storyBiblePreview: StoryBiblePreviewOutput = {
      candidates,
      assumptions,
      risks,
      writePlan: this.writePlan(),
    };

    return {
      propSystem,
      storyBiblePreview,
      sceneOnlyCandidates,
      candidates,
      assumptions,
      risks,
      writePlan: this.writePlan(),
    };
  }

  private normalizeSceneOnlyCandidates(value: unknown): PropPlanItem[] {
    const sceneOnlyCandidates = this.propItems(value, 'sceneOnlyCandidates', { allowEmpty: true, defaultNarrativeLevel: 'scene' });
    sceneOnlyCandidates.forEach((item, index) => {
      if (item.shouldPersistToStoryBible) {
        throw new Error(`sceneOnlyCandidates[${index}].shouldPersistToStoryBible must be false.`);
      }
      if (item.narrativeLevel !== 'scene' && item.narrativeLevel !== 'chapter') {
        throw new Error(`sceneOnlyCandidates[${index}].narrativeLevel must be scene or chapter.`);
      }
    });
    return sceneOnlyCandidates;
  }

  private totalPlannedCount(propSystem: PropSystemPreviewOutput['propSystem'], sceneOnlyCandidates: PropPlanItem[]): number {
    return propSystem.bookLevelProps.length
      + propSystem.volumeLevelProps.length
      + propSystem.characterBoundProps.length
      + propSystem.chapterPropGuidelines.length
      + sceneOnlyCandidates.length;
  }

  private persistablePlanItems(propSystem: PropSystemPreviewOutput['propSystem']): PropPlanItem[] {
    return [
      ...propSystem.bookLevelProps,
      ...propSystem.volumeLevelProps,
      ...propSystem.characterBoundProps,
    ].filter((item) => item.shouldPersistToStoryBible && item.narrativeLevel !== 'scene');
  }

  private candidateBatchInput(item: PropPlanItem): Record<string, unknown> {
    return {
      title: item.title,
      summary: item.summary,
      propCategory: item.propCategory,
      secondaryRoles: item.secondaryRoles,
      narrativeLevel: item.narrativeLevel,
      ownerOrFaction: item.ownerOrFaction ?? '',
      firstAppearanceSuggestion: item.firstAppearanceSuggestion ?? '',
      payoffPlan: item.payoffPlan ?? '',
      constraints: item.constraints,
      riskNotes: item.riskNotes,
    };
  }

  private normalizePropSystem(value: unknown, quantity: QuantityPlan): PropSystemPreviewOutput['propSystem'] {
    const record = this.requiredRecord(value, 'propSystem');
    const scope = this.normalizeScope(record.scope, 'propSystem.scope');
    if (scope !== quantity.scope) {
      throw new Error(`propSystem.scope must match requested scope ${quantity.scope}.`);
    }
    const propSystem = {
      scope,
      allocationRationale: this.normalizeAllocationRationale(record.allocationRationale),
      bookLevelProps: this.propItems(record.bookLevelProps, 'propSystem.bookLevelProps', { allowEmpty: scope !== 'book' }),
      volumeLevelProps: this.propItems(record.volumeLevelProps, 'propSystem.volumeLevelProps', { allowEmpty: scope !== 'book' && scope !== 'volume' }),
      characterBoundProps: this.propItems(record.characterBoundProps, 'propSystem.characterBoundProps', { allowEmpty: scope !== 'book' && scope !== 'character' }),
      chapterPropGuidelines: this.propGuidelines(record.chapterPropGuidelines, 'propSystem.chapterPropGuidelines', { allowEmpty: scope !== 'book' && scope !== 'chapter' }),
    };
    if (scope === 'book' && (!propSystem.bookLevelProps.length || !propSystem.volumeLevelProps.length || !propSystem.characterBoundProps.length || !propSystem.chapterPropGuidelines.length)) {
      throw new Error('book scope propSystem must include book, volume, character, and chapter prop layers.');
    }
    return propSystem;
  }

  private normalizeCandidate(raw: unknown, index: number, instruction: string, focus: string[], contextSources: StoryBibleSourceTrace['contextSources'], context: ToolContext): StoryBiblePreviewCandidate {
    const record = this.requiredRecord(raw, `storyBiblePreview.candidates[${index}]`);
    const title = this.requiredText(record.title, `storyBiblePreview.candidates[${index}].title`);
    const entryType = this.normalizeEntryType(record.entryType, `storyBiblePreview.candidates[${index}].entryType`);
    if (entryType !== 'item') throw new Error(`generate_prop_system_preview candidates[${index}].entryType must be item.`);
    const summary = this.requiredText(record.summary, `storyBiblePreview.candidates[${index}].summary`, 8);
    const content = this.requiredText(record.content, `storyBiblePreview.candidates[${index}].content`, 20);
    const tags = this.stringArray(record.tags);
    const explicitTriggerKeywords = this.stringArray(record.triggerKeywords);
    const triggerKeywords = explicitTriggerKeywords.length
      ? explicitTriggerKeywords
      : [...new Set([title, ...tags].filter(Boolean))];
    if (!triggerKeywords.length) throw new Error(`storyBiblePreview.candidates[${index}].triggerKeywords must contain at least one keyword.`);
    const relatedEntityIds = this.uuidArray(record.relatedEntityIds);
    const priority = Math.min(100, Math.max(0, Number(record.priority) || 50));
    const candidateId = this.text(record.candidateId, '') || this.buildCandidateId(title, entryType, index);
    const propSystem = this.candidatePropSystemMetadata(record, index);
    const sourceTrace: StoryBibleSourceTrace = {
      sourceKind: 'planned_story_bible_asset',
      originTool: 'generate_prop_system_preview',
      agentRunId: context.agentRunId,
      candidateIndex: index,
      instruction: this.compactText(instruction, 500),
      focus,
      contextSources,
    };
    const metadata = {
      ...this.requiredRecord(record.metadata, `storyBiblePreview.candidates[${index}].metadata`),
      sourceKind: 'planned_story_bible_asset' as const,
      lifecycle: 'planned',
      sourceTool: 'generate_prop_system_preview',
      sourceTrace,
      propSystem,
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
      impactAnalysis: this.requiredText(record.impactAnalysis, `storyBiblePreview.candidates[${index}].impactAnalysis`, 8),
      relatedExistingFacts: this.stringArray(record.relatedExistingFacts),
      lockedFactHandling: this.requiredText(record.lockedFactHandling, `storyBiblePreview.candidates[${index}].lockedFactHandling`, 8),
      sourceTrace,
      metadata,
      diffKey: { title, entryType },
      proposedFields: { title, entryType, summary, content, tags, triggerKeywords, relatedEntityIds, priority },
    };
  }

  private candidatePropSystemMetadata(record: Record<string, unknown>, candidateIndex: number): PropSystemMetadata {
    const metadata = this.requiredRecord(record.metadata, `storyBiblePreview.candidates[${candidateIndex}].metadata`);
    const propSystem = this.requiredRecord(metadata.propSystem, `storyBiblePreview.candidates[${candidateIndex}].metadata.propSystem`);
    const narrativeLevel = this.normalizeNarrativeLevel(propSystem.narrativeLevel, `storyBiblePreview.candidates[${candidateIndex}].metadata.propSystem.narrativeLevel`);
    if (narrativeLevel === 'scene') {
      throw new Error(`storyBiblePreview.candidates[${candidateIndex}].metadata.propSystem.narrativeLevel cannot be scene.`);
    }
    const constraints = this.constraintsFromAliases(propSystem, `storyBiblePreview.candidates[${candidateIndex}].metadata.propSystem.constraints`);
    return {
      propCategory: this.requiredTextAlias(propSystem, ['propCategory', 'category'], `storyBiblePreview.candidates[${candidateIndex}].metadata.propSystem.propCategory`),
      secondaryRoles: this.stringArray(propSystem.secondaryRoles),
      narrativeLevel,
      ownerOrFaction: this.requiredTextAlias(propSystem, ['ownerOrFaction', 'owner'], `storyBiblePreview.candidates[${candidateIndex}].metadata.propSystem.ownerOrFaction`),
      firstAppearanceSuggestion: this.requiredTextAlias(propSystem, ['firstAppearanceSuggestion', 'firstAppearance'], `storyBiblePreview.candidates[${candidateIndex}].metadata.propSystem.firstAppearanceSuggestion`),
      payoffPlan: this.requiredTextAlias(propSystem, ['payoffPlan', 'payoff'], `storyBiblePreview.candidates[${candidateIndex}].metadata.propSystem.payoffPlan`),
      constraints,
      riskNotes: this.nonEmptyStringArray(propSystem.riskNotes, `storyBiblePreview.candidates[${candidateIndex}].metadata.propSystem.riskNotes`),
    };
  }

  private normalizeAllocationRationale(value: unknown): string {
    const text = this.text(value, '');
    if (text.length >= 20) return text;
    const record = this.asRecord(value);
    if (record) {
      const joined = ['designPrinciple', 'storyBiblePolicy', 'rationale', 'summary']
        .map((key) => this.text(record[key], ''))
        .filter(Boolean)
        .join(' ');
      if (joined.length >= 20) return joined;
    }
    throw new Error('propSystem.allocationRationale must be a non-empty string of at least 20 characters.');
  }

  private requiredTextAlias(record: Record<string, unknown>, keys: string[], path: string, minLength = 1): string {
    for (const key of keys) {
      const text = this.text(record[key], '');
      if (text.length >= minLength) return text;
    }
    throw new Error(`${path} must be a non-empty string${minLength > 1 ? ` of at least ${minLength} characters` : ''}.`);
  }

  private constraintsFromAliases(record: Record<string, unknown>, path: string): string[] {
    const direct = this.stringArray(record.constraints);
    if (direct.length) return direct;
    for (const key of ['limitsAndCost', 'limits', 'constraintsText']) {
      const text = this.text(record[key], '');
      if (text) return [text];
    }
    throw new Error(`${path} must be a non-empty string array.`);
  }

  private propItems(value: unknown, path: string, options: { allowEmpty: boolean; defaultNarrativeLevel?: PropNarrativeLevel }): PropPlanItem[] {
    if (!Array.isArray(value)) throw new Error(`${path} must be an array.`);
    if (!options.allowEmpty && !value.length) throw new Error(`${path} must contain at least one item.`);
    return value.map((item, index) => {
      const record = this.requiredRecord(item, `${path}[${index}]`);
      return {
        title: this.requiredText(record.title, `${path}[${index}].title`),
        propCategory: this.requiredTextAlias(record, ['propCategory', 'category'], `${path}[${index}].propCategory`),
        secondaryRoles: this.stringArray(record.secondaryRoles),
        narrativeLevel: record.narrativeLevel === undefined && options.defaultNarrativeLevel
          ? options.defaultNarrativeLevel
          : this.normalizeNarrativeLevel(record.narrativeLevel, `${path}[${index}].narrativeLevel`),
        summary: this.requiredTextAlias(record, ['summary', 'narrativeFunction', 'function', 'narrativeUse'], `${path}[${index}].summary`, 8),
        ownerOrFaction: this.text(record.ownerOrFaction, '') || this.text(record.owner, '') || undefined,
        firstAppearanceSuggestion: this.text(record.firstAppearanceSuggestion, '') || this.text(record.firstAppearance, '') || undefined,
        payoffPlan: this.text(record.payoffPlan, '') || this.text(record.payoff, '') || undefined,
        constraints: this.constraintsFromAliases(record, `${path}[${index}].constraints`),
        riskNotes: this.stringArray(record.riskNotes),
        shouldPersistToStoryBible: record.shouldPersistToStoryBible === true,
      };
    });
  }

  private propGuidelines(value: unknown, path: string, options: { allowEmpty: boolean }): PropGuideline[] {
    if (!Array.isArray(value)) throw new Error(`${path} must be an array.`);
    if (!options.allowEmpty && !value.length) throw new Error(`${path} must contain at least one item.`);
    return value.map((item, index) => {
      const record = this.requiredRecord(item, `${path}[${index}]`);
      return {
        title: this.requiredText(record.title, `${path}[${index}].title`),
        narrativeUse: this.requiredText(record.narrativeUse, `${path}[${index}].narrativeUse`, 12),
        recommendedScenes: this.stringArray(record.recommendedScenes),
        constraints: this.nonEmptyStringArray(record.constraints, `${path}[${index}].constraints`),
        riskNotes: this.stringArray(record.riskNotes),
      };
    });
  }

  private quantityPlan(args: GeneratePropSystemPreviewInput): QuantityPlan {
    const scope = this.normalizeScope(args.scope ?? 'book', 'scope');
    const defaults = SCOPE_DEFAULTS[scope];
    const targetTotalCount = this.boundedInt(args.targetTotalCount, defaults.total, 0, 120, 'targetTotalCount');
    const maxStoryBibleCandidates = this.boundedInt(args.maxStoryBibleCandidates, defaults.storyBible, 0, 50, 'maxStoryBibleCandidates');
    if (scope !== 'chapter' && maxStoryBibleCandidates < 1) {
      throw new Error('maxStoryBibleCandidates must be at least 1 for book, volume, and character prop-system scopes.');
    }
    return {
      scope,
      targetTotalCount,
      maxStoryBibleCandidates,
      minTotalCount: Math.min(targetTotalCount, defaults.minTotal),
      minStoryBibleCandidates: Math.min(maxStoryBibleCandidates, defaults.minStoryBible),
    };
  }

  private writePlan(): StoryBiblePreviewOutput['writePlan'] {
    return {
      mode: 'preview_only',
      target: 'LorebookEntry',
      sourceKind: 'planned_story_bible_asset',
      requiresValidation: true,
      requiresApprovalBeforePersist: true,
    };
  }

  private normalizeScope(value: unknown, path: string): PropSystemScope {
    const text = this.requiredText(value, path);
    if (text === 'book' || text === 'volume' || text === 'character' || text === 'chapter') return text;
    throw new Error(`${path} must be one of book, volume, character, chapter.`);
  }

  private normalizeNarrativeLevel(value: unknown, path: string): PropNarrativeLevel {
    const text = this.requiredText(value, path);
    if (text === 'book' || text === 'volume' || text === 'character' || text === 'chapter' || text === 'scene') return text;
    throw new Error(`${path} must be one of book, volume, character, chapter, scene.`);
  }

  private normalizeEntryType(value: unknown, path: string): string {
    return normalizeLorebookEntryType(this.requiredText(value, path));
  }

  private boundedInt(value: unknown, fallback: number, min: number, max: number, path: string): number {
    if (value === undefined || value === null || value === '') return fallback;
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric < min || numeric > max) {
      throw new Error(`${path} must be an integer between ${min} and ${max}.`);
    }
    return numeric;
  }

  private buildCandidateId(title: string, entryType: string, index: number): string {
    const seed = `${index}:${entryType}:${title}`;
    let hash = 2166136261;
    for (let i = 0; i < seed.length; i += 1) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `prop_${index + 1}_${(hash >>> 0).toString(36)}`;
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

  private promptContext(value: unknown): Record<string, unknown> {
    const root = this.asRecord(value) ?? {};
    const taskContext = this.asRecord(root.taskContext) ?? root;
    const projectContext = this.asRecord(root.projectContext) ?? {};
    const projectDigest = this.compactRecord({
      ...this.projectDigest(this.asRecord(projectContext.project)),
      ...this.projectDigest(this.asRecord(projectContext.projectDigest)),
      ...this.projectDigest(this.asRecord(root.projectDigest)),
      ...this.projectDigest(this.asRecord(taskContext.projectDigest)),
    });
    return this.compactRecord({
      projectDigest,
      volumes: this.compactArray(taskContext.volumes ?? projectContext.volumes, 8, (item) => this.compactRecord({
        volumeNo: item.volumeNo,
        title: this.shortText(item.title, 80),
        chapterCount: item.chapterCount,
        objective: this.shortText(item.objective, 260),
        synopsis: this.shortText(item.synopsis, 420),
      })),
      chapters: this.compactArray(taskContext.chapters, 8, (item) => this.compactRecord({
        chapterNo: item.chapterNo,
        title: this.shortText(item.title, 80),
        objective: this.shortText(item.objective, 220),
        conflict: this.shortText(item.conflict, 220),
        outline: this.shortText(item.outline, 360),
      })),
      characters: this.compactArray(taskContext.characters ?? projectContext.characters, 12, (item) => this.compactRecord({
        name: this.shortText(item.name, 80),
        roleType: this.shortText(item.roleType, 120),
        motivation: this.shortText(item.motivation, 180),
        personalityCore: this.shortText(item.personalityCore, 160),
      })),
      plotEvents: this.compactArray(taskContext.plotEvents, 12, (item) => this.compactRecord({
        title: this.shortText(item.title, 100),
        chapterNo: item.chapterNo,
        eventType: this.shortText(item.eventType, 80),
        description: this.shortText(item.description, 220),
        participants: this.stringArray(item.participants).slice(0, 6),
      })),
      worldFacts: this.compactArray(taskContext.worldFacts ?? taskContext.lorebookEntries ?? projectContext.lorebookEntries, 20, (item) => this.compactRecord({
        title: this.shortText(item.title, 100),
        entryType: this.shortText(item.entryType, 40),
        locked: item.locked === true,
        summary: this.shortText(item.summary, 220) || this.shortText(item.content, 220),
      })),
      memoryChunks: this.compactArray(taskContext.memoryChunks, 10, (item) => this.compactRecord({
        memoryType: this.shortText(item.memoryType, 80),
        sourceType: this.shortText(item.sourceType, 80),
        summary: this.shortText(item.summary, 220) || this.shortText(item.content, 220),
      })),
      relationshipGraph: this.compactArray(taskContext.relationshipGraph, 8, (item) => this.compactRecord({
        source: this.shortText(item.source, 80),
        target: this.shortText(item.target, 80),
        relationType: this.shortText(item.relationType, 80),
        evidence: this.shortText(item.evidence, 180),
      })),
      constraints: this.stringArray(taskContext.constraints).slice(0, 8),
      diagnostics: this.compactRecord({
        focus: this.stringArray(this.asRecord(taskContext.diagnostics)?.focus).slice(0, 12),
        missingContext: this.stringArray(this.asRecord(taskContext.diagnostics)?.missingContext).slice(0, 8),
      }),
    });
  }

  private projectDigest(value?: Record<string, unknown>): Record<string, unknown> {
    if (!value) return {};
    return this.compactRecord({
      title: this.shortText(value.title, 120),
      genre: this.shortText(value.genre, 180),
      theme: this.shortText(value.theme, 320),
      tone: this.shortText(value.tone, 220),
      synopsis: this.shortText(value.synopsis, 700),
      outline: this.shortText(value.outline, 900),
    });
  }

  private compactArray(
    value: unknown,
    limit: number,
    mapItem: (item: Record<string, unknown>) => Record<string, unknown>,
  ): Record<string, unknown>[] {
    if (!Array.isArray(value)) return [];
    return value
      .slice(0, limit)
      .map((item) => this.asRecord(item))
      .filter((item): item is Record<string, unknown> => Boolean(item))
      .map(mapItem)
      .filter((item) => Object.keys(item).length > 0);
  }

  private compactRecord(value: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(value).filter(([, item]) => {
        if (item === undefined || item === null || item === '') return false;
        if (Array.isArray(item)) return item.length > 0;
        if (this.asRecord(item)) return Object.keys(item as Record<string, unknown>).length > 0;
        return true;
      }),
    );
  }

  private shortText(value: unknown, maxLength: number): string | undefined {
    const text = this.text(value, '');
    return text ? this.compactText(text, maxLength) : undefined;
  }

  private maxOutputTokens(quantity: QuantityPlan): number {
    return Math.min(PROP_SYSTEM_MAX_OUTPUT_TOKENS, quantity.maxStoryBibleCandidates * 280 + quantity.targetTotalCount * 80 + 1200);
  }

  private structureMaxOutputTokens(quantity: QuantityPlan): number {
    return Math.min(4_800, quantity.targetTotalCount * 95 + 1_200);
  }

  private structureRepairMaxOutputTokens(quantity: QuantityPlan): number {
    return Math.min(5_200, quantity.targetTotalCount * 110 + 1_300);
  }

  private candidateBatchMaxOutputTokens(batchSize: number): number {
    return Math.min(3_200, batchSize * 420 + 900);
  }

  private compactText(value: string, maxLength: number): string {
    const text = value.replace(/\s+/g, ' ').trim();
    return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
  }

  private requiredText(value: unknown, path: string, minLength = 1): string {
    const text = this.text(value, '');
    if (!text || text.length < minLength) throw new Error(`${path} must be a non-empty string${minLength > 1 ? ` of at least ${minLength} characters` : ''}.`);
    return text;
  }

  private text(value: unknown, fallback: string): string {
    if (typeof value === 'string') return value.trim() || fallback;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return fallback;
  }

  private requiredRecord(value: unknown, path: string): Record<string, unknown> {
    const record = this.asRecord(value);
    if (!record) throw new Error(`${path} must be an object.`);
    return record;
  }

  private asRecord(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  }

  private stringArray(value: unknown): string[] {
    if (typeof value === 'string' && value.trim().length > 0) return [value.trim()];
    return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()))] : [];
  }

  private uuidArray(value: unknown): string[] {
    return this.stringArray(value).filter((item) => this.looksLikeUuid(item));
  }

  private looksLikeUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
  }

  private nonEmptyStringArray(value: unknown, path: string): string[] {
    const values = this.stringArray(value);
    if (!values.length) throw new Error(`${path} must be a non-empty string array.`);
    return values;
  }
}
