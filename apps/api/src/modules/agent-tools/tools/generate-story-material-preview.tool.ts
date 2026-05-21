import { Injectable } from '@nestjs/common';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import { MarketResearchService } from '../../market-research/market-research.service';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';

export type StoryMaterialType =
  | 'setting_formula'
  | 'character_formula'
  | 'power_system_formula'
  | 'plot_unit'
  | 'pacing_pattern'
  | 'microbeat_tree';

export interface StoryMaterialSourceNoteInput {
  id: string;
  title: string;
  noteType: string;
  content: string;
  extractedSignals?: Record<string, unknown>;
  sourceTrace?: Record<string, unknown>;
}

export interface GenerateStoryMaterialPreviewInput {
  deconstructionNoteIds?: string[];
  deconstructionNotes?: StoryMaterialSourceNoteInput[];
  instruction?: string;
  targetCount?: number;
  materialTypes?: StoryMaterialType[];
  platformTarget?: string;
  genreTags?: string[];
}

export interface StoryMaterialPreviewSourceTrace {
  sourceType: 'story_material_preview';
  originTool: 'generate_story_material_preview';
  agentRunId: string;
  candidateIndex: number;
  sourceNoteIds: string[];
  sourceNotes: Array<{
    id: string;
    title: string;
    noteType: string;
  }>;
  inputDigest: {
    instruction?: string;
    materialTypes: StoryMaterialType[];
    targetCount: number;
  };
}

export interface StoryMaterialPreviewCandidate {
  candidateId: string;
  materialType: StoryMaterialType;
  title: string;
  platformTarget?: string;
  genreTags: string[];
  summary: string;
  structure: Record<string, unknown>;
  fitCriteria: Record<string, unknown>;
  risks: string[];
  sourceNoteIds: string[];
  sourceTrace: StoryMaterialPreviewSourceTrace;
  status: 'draft';
}

export interface GenerateStoryMaterialPreviewOutput {
  candidates: StoryMaterialPreviewCandidate[];
  diagnostics: {
    targetCount: number;
    returnedCount: number;
    sourceNoteCount: number;
    sourceNoteIds: string[];
  };
  writePlan: {
    mode: 'preview_only';
    target: 'StoryMaterial';
    requiresValidation: true;
    requiresApprovalBeforePersist: true;
  };
}

interface StoryMaterialLlmCandidate {
  materialType?: unknown;
  title?: unknown;
  platformTarget?: unknown;
  genreTags?: unknown;
  summary?: unknown;
  structure?: unknown;
  fitCriteria?: unknown;
  risks?: unknown;
  sourceNoteIds?: unknown;
}

interface StoryMaterialLlmOutput {
  candidates?: unknown;
}

const STORY_MATERIAL_PREVIEW_TIMEOUT_MS = Math.min(DEFAULT_LLM_TIMEOUT_MS, 240_000);
const STORY_MATERIAL_MAX_CANDIDATES = 8;
const STORY_MATERIAL_TYPES: StoryMaterialType[] = [
  'setting_formula',
  'character_formula',
  'power_system_formula',
  'plot_unit',
  'pacing_pattern',
  'microbeat_tree',
];

@Injectable()
export class GenerateStoryMaterialPreviewTool implements BaseTool<GenerateStoryMaterialPreviewInput, GenerateStoryMaterialPreviewOutput> {
  name = 'generate_story_material_preview';
  description = 'Generate abstract StoryMaterial candidates from existing DeconstructionNote records without writing to the database.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      deconstructionNoteIds: { type: 'array' as const, items: { type: 'string' as const }, minItems: 1 },
      deconstructionNotes: {
        type: 'array' as const,
        minItems: 1,
        items: {
          type: 'object' as const,
          required: ['id', 'title', 'noteType', 'content'],
          properties: {
            id: { type: 'string' as const, minLength: 1 },
            title: { type: 'string' as const, minLength: 1 },
            noteType: { type: 'string' as const, minLength: 1 },
            content: { type: 'string' as const, minLength: 20 },
            extractedSignals: { type: 'object' as const },
            sourceTrace: { type: 'object' as const },
          },
        },
      },
      instruction: { type: 'string' as const },
      targetCount: { type: 'number' as const, minimum: 1, maximum: STORY_MATERIAL_MAX_CANDIDATES, integer: true },
      materialTypes: { type: 'array' as const, items: { type: 'string' as const, enum: STORY_MATERIAL_TYPES } },
      platformTarget: { type: 'string' as const },
      genreTags: { type: 'array' as const, items: { type: 'string' as const } },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['candidates', 'diagnostics', 'writePlan'],
    properties: {
      candidates: { type: 'array' as const, items: { type: 'object' as const }, minItems: 1 },
      diagnostics: { type: 'object' as const },
      writePlan: { type: 'object' as const },
    },
  };
  allowedModes: Array<'plan' | 'act'> = ['plan', 'act'];
  riskLevel: 'low' = 'low';
  requiresApproval = false;
  sideEffects: string[] = [];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Generate Story Material Preview',
    description: 'Create abstract StoryMaterial candidates from project-scoped DeconstructionNote records. This tool only previews data and never persists rows.',
    whenToUse: [
      'After one or more DeconstructionNote records have been created and should become reusable abstract story assets.',
      'When the user asks to produce setting formulas, character formulas, power-system formulas, plot units, pacing patterns, or microbeat-tree material from deconstruction notes.',
    ],
    whenNotToUse: [
      'Do not use for final chapter prose.',
      'Do not use before deconstruction notes are available.',
      'Do not persist from this tool; validate_story_material and approved persist_story_material must run later.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      deconstructionNoteIds: { source: 'previous_step', resolverTool: 'persist_deconstruction_note', description: 'Persisted DeconstructionNote ids. The tool reads them scoped by ToolContext.projectId.' },
      deconstructionNotes: { source: 'previous_step', description: 'Already loaded DeconstructionNote-like records. Each must include id/title/noteType/content.' },
      instruction: { source: 'user_message', description: 'User goal for what material to abstract.' },
      targetCount: { source: 'literal', description: 'Number of StoryMaterial candidates requested. Defaults to 1, maximum 8.' },
      materialTypes: { source: 'literal', description: 'Allowed target material types. Do not infer from natural-language keywords in backend code.' },
      platformTarget: { source: 'context', description: 'Optional platform target from project profile or market snapshot.' },
      genreTags: { source: 'context', description: 'Optional genre tags to pass through to generated material candidates.' },
    },
    examples: [
      {
        user: '根据刚保存的拆文记录生成剧情单元素材。',
        plan: [
          { tool: 'generate_story_material_preview', args: { deconstructionNoteIds: ['{{steps.persist_deconstruction_note.output.persistedNotes.0.id}}'], materialTypes: ['plot_unit'], targetCount: 1 } },
          { tool: 'validate_story_material', args: { preview: '{{steps.generate_story_material_preview.output}}' } },
        ],
      },
    ],
    failureHints: [
      { code: 'LLM_FAILED', meaning: 'The LLM call failed, timed out, or returned invalid JSON.', suggestedRepair: 'Retry with fewer notes or a narrower material type.' },
      { code: 'INVALID_STORY_MATERIAL_PREVIEW', meaning: 'The LLM output is missing required fields, sourceNoteIds, or material-specific structure.', suggestedRepair: 'Regenerate instead of filling missing plot or microbeat fields in code.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'StoryMaterial id', 'DeconstructionNote id'],
      allowedSources: ['projectId from ToolContext only', 'context.session.selectedDeconstructionNoteId', 'deconstructionNoteIds from previous persisted notes', 'candidateId derived from preview content for temporary step references'],
    },
  };

  constructor(
    private readonly llm: LlmGatewayService,
    private readonly marketResearchService: MarketResearchService,
  ) {}

  async run(args: GenerateStoryMaterialPreviewInput, context: ToolContext): Promise<GenerateStoryMaterialPreviewOutput> {
    const targetCount = this.targetCount(args.targetCount);
    const materialTypes = this.materialTypes(args.materialTypes);
    const sourceNotes = await this.sourceNotes(args, context);
    const sourceNoteIds = sourceNotes.map((note) => note.id);

    const { data } = await this.llm.chatJson<StoryMaterialLlmOutput>(
      [
        {
          role: 'system',
          content: [
            'You are the AI Novel story-material abstraction assistant. Return JSON only, no Markdown.',
            'Generate abstract StoryMaterial candidates from DeconstructionNote records. Do not generate chapter prose or reusable copied passages.',
            'Return exactly this top-level shape: {"candidates":[...]}.',
            'Each candidate must include materialType, title, summary, structure, fitCriteria, risks, sourceNoteIds, and optional platformTarget/genreTags.',
            `materialType must be one of: ${STORY_MATERIAL_TYPES.join(', ')}.`,
            'sourceNoteIds must contain only ids supplied in the input source notes.',
            'plot_unit.structure must include entryState, localGoal, obstacles, escalationBeats, turningPoint, payoff, and stateDelta.',
            'plot_unit.structure.stateDelta must be a JSON object, never a string. Use fields such as character, relationship, resource, risk, information, and nextPressure; each field should describe concrete state changes as strings or string arrays.',
            'microbeat_tree.structure must include beats[]. Each beat must include beatNo, participants, visibleAction, obstacle, immediateResult, and stateDelta.',
            'microbeat_tree.structure.beats[].stateDelta must be a JSON object, never a string, with concrete character/relationship/resource/risk/information changes caused by that beat.',
            'Keep all output abstract and portable to the current project. Do not keep identifiable character names, dialogue, unique place names, or scene prose from comparable works.',
            'If the source notes cannot support the requested target count or material type, return fewer candidates; the backend will fail loudly rather than fill placeholders.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            instruction: this.optionalText(args.instruction),
            targetCount,
            materialTypes,
            platformTarget: this.optionalText(args.platformTarget),
            genreTags: this.stringArray(args.genreTags),
            sourceNotes: sourceNotes.map((note) => ({
              id: note.id,
              title: note.title,
              noteType: note.noteType,
              content: note.content,
              extractedSignals: note.extractedSignals ?? {},
              sourceTrace: note.sourceTrace ?? {},
            })),
          }),
        },
      ],
      {
        appStep: 'generate_story_material_preview',
        temperature: 0.1,
        providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
        maxTokens: Math.min(5_500, targetCount * 720 + 1_200),
        timeoutMs: STORY_MATERIAL_PREVIEW_TIMEOUT_MS,
        retries: 0,
        jsonMode: true,
      },
    );

    const candidates = this.normalizeCandidates(data, args, context, sourceNotes, targetCount, materialTypes);
    return {
      candidates,
      diagnostics: {
        targetCount,
        returnedCount: candidates.length,
        sourceNoteCount: sourceNotes.length,
        sourceNoteIds,
      },
      writePlan: {
        mode: 'preview_only',
        target: 'StoryMaterial',
        requiresValidation: true,
        requiresApprovalBeforePersist: true,
      },
    };
  }

  private async sourceNotes(args: GenerateStoryMaterialPreviewInput, context: ToolContext): Promise<StoryMaterialSourceNoteInput[]> {
    const inlineNotes = this.normalizeInlineNotes(args.deconstructionNotes);
    const noteIds = this.stringArray(args.deconstructionNoteIds);
    if (!inlineNotes.length && !noteIds.length) {
      throw new Error('generate_story_material_preview requires deconstructionNoteIds or deconstructionNotes.');
    }
    const loadedNotes: StoryMaterialSourceNoteInput[] = [];
    for (const noteId of noteIds) {
      const row = await this.marketResearchService.getDeconstructionNote(context.projectId, noteId);
      loadedNotes.push({
        id: row.id,
        title: row.title,
        noteType: row.noteType,
        content: row.content,
        extractedSignals: this.record(row.extractedSignals) ?? {},
        sourceTrace: this.record(row.sourceTrace) ?? {},
      });
    }
    const byId = new Map<string, StoryMaterialSourceNoteInput>();
    [...loadedNotes, ...inlineNotes].forEach((note) => byId.set(note.id, note));
    return [...byId.values()];
  }

  private normalizeInlineNotes(value: unknown): StoryMaterialSourceNoteInput[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new Error('deconstructionNotes must be an array.');
    return value.map((raw, index) => {
      const record = this.requiredRecord(raw, `deconstructionNotes[${index}]`);
      return {
        id: this.requiredText(record.id, `deconstructionNotes[${index}].id`),
        title: this.requiredText(record.title, `deconstructionNotes[${index}].title`),
        noteType: this.requiredText(record.noteType, `deconstructionNotes[${index}].noteType`),
        content: this.requiredText(record.content, `deconstructionNotes[${index}].content`, 20),
        extractedSignals: this.record(record.extractedSignals) ?? {},
        sourceTrace: this.record(record.sourceTrace) ?? {},
      };
    });
  }

  private normalizeCandidates(
    data: StoryMaterialLlmOutput,
    args: GenerateStoryMaterialPreviewInput,
    context: ToolContext,
    sourceNotes: StoryMaterialSourceNoteInput[],
    targetCount: number,
    allowedMaterialTypes: StoryMaterialType[],
  ): StoryMaterialPreviewCandidate[] {
    if (!Array.isArray(data?.candidates)) {
      throw new Error('generate_story_material_preview output must include candidates array.');
    }
    if (data.candidates.length < targetCount) {
      throw new Error(`generate_story_material_preview returned ${data.candidates.length} candidates, fewer than requested ${targetCount}.`);
    }
    const noteById = new Map(sourceNotes.map((note) => [note.id, note]));
    const allowedNoteIds = new Set(noteById.keys());
    const materialTypeSet = new Set(allowedMaterialTypes);
    return data.candidates.slice(0, targetCount).map((raw, index) => {
      const record = this.requiredRecord(raw, `candidates[${index}]`) as StoryMaterialLlmCandidate;
      const materialType = this.materialType(record.materialType, `candidates[${index}].materialType`);
      if (!materialTypeSet.has(materialType)) {
        throw new Error(`candidates[${index}].materialType is outside requested materialTypes: ${materialType}`);
      }
      const title = this.requiredText(record.title, `candidates[${index}].title`, 2);
      const summary = this.requiredText(record.summary, `candidates[${index}].summary`, 20);
      const structure = this.nonEmptyRecord(record.structure, `candidates[${index}].structure`);
      this.validateMaterialStructure(materialType, structure, `candidates[${index}].structure`);
      const sourceNoteIds = this.stringArray(record.sourceNoteIds);
      if (!sourceNoteIds.length) throw new Error(`candidates[${index}].sourceNoteIds must contain at least one id.`);
      const missingNoteIds = sourceNoteIds.filter((id) => !allowedNoteIds.has(id));
      if (missingNoteIds.length) {
        throw new Error(`candidates[${index}].sourceNoteIds include ids outside the input notes: ${missingNoteIds.join(', ')}`);
      }
      const genreTags = this.stringArray(record.genreTags).length
        ? this.stringArray(record.genreTags)
        : this.stringArray(args.genreTags);
      return {
        candidateId: this.buildCandidateId(title, materialType, index),
        materialType,
        title,
        platformTarget: this.optionalText(record.platformTarget) ?? this.optionalText(args.platformTarget),
        genreTags,
        summary,
        structure,
        fitCriteria: this.record(record.fitCriteria) ?? {},
        risks: this.stringArray(record.risks),
        sourceNoteIds,
        sourceTrace: {
          sourceType: 'story_material_preview',
          originTool: 'generate_story_material_preview',
          agentRunId: context.agentRunId,
          candidateIndex: index,
          sourceNoteIds,
          sourceNotes: sourceNoteIds.map((id) => {
            const note = noteById.get(id);
            return { id, title: note?.title ?? id, noteType: note?.noteType ?? 'unknown' };
          }),
          inputDigest: {
            instruction: this.optionalText(args.instruction),
            materialTypes: allowedMaterialTypes,
            targetCount,
          },
        },
        status: 'draft',
      };
    });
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

  private targetCount(value: unknown): number {
    if (value === undefined || value === null || value === '') return 1;
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric < 1 || numeric > STORY_MATERIAL_MAX_CANDIDATES) {
      throw new Error(`targetCount must be an integer between 1 and ${STORY_MATERIAL_MAX_CANDIDATES}.`);
    }
    return numeric;
  }

  private materialTypes(value: unknown): StoryMaterialType[] {
    if (value === undefined || value === null) return [...STORY_MATERIAL_TYPES];
    if (!Array.isArray(value)) throw new Error('materialTypes must be an array.');
    const values = value.map((item, index) => this.materialType(item, `materialTypes[${index}]`));
    return [...new Set(values)];
  }

  private materialType(value: unknown, path: string): StoryMaterialType {
    const text = this.requiredText(value, path);
    if ((STORY_MATERIAL_TYPES as string[]).includes(text)) return text as StoryMaterialType;
    throw new Error(`${path} must be one of ${STORY_MATERIAL_TYPES.join(', ')}.`);
  }

  private buildCandidateId(title: string, materialType: StoryMaterialType, index: number): string {
    const seed = `${index}:${materialType}:${title}`;
    let hash = 2166136261;
    for (let i = 0; i < seed.length; i += 1) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `story_material_${index + 1}_${(hash >>> 0).toString(36)}`;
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
