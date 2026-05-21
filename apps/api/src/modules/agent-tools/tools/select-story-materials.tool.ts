import { Injectable } from '@nestjs/common';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import { StoryMaterialsService } from '../../story-materials/story-materials.service';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import type { StoryMaterialType } from './generate-story-material-preview.tool';

export interface SelectStoryMaterialsInput {
  instruction?: string;
  context?: Record<string, unknown>;
  volumeNo?: number;
  chapterNo?: number;
  materialTypes?: StoryMaterialType[];
  limit?: number;
}

export interface SelectedStoryMaterial {
  id: string;
  materialType: string;
  title: string;
  summary: string;
  structure: unknown;
  fitCriteria: unknown;
  risks: unknown;
  sourceNoteIds: unknown;
  sourceTrace: unknown;
  usage: string;
  reason: string;
}

export interface SelectStoryMaterialsOutput {
  selectedMaterials: SelectedStoryMaterial[];
  reasons: Array<{ storyMaterialId: string; reason: string; usage: string }>;
  risks: string[];
  sourceTrace: Array<{ sourceType: 'story_material'; sourceId: string; materialType: string }>;
  diagnostics: {
    candidateCount: number;
    selectedCount: number;
    limit: number;
    emptyCandidatePool: boolean;
    requestedMaterialTypes: StoryMaterialType[];
  };
}

interface StoryMaterialSelectionLlmOutput {
  selectedIds?: unknown;
  reasons?: unknown;
  risks?: unknown;
}

interface SelectionReason {
  storyMaterialId: string;
  reason: string;
  usage: string;
}

const SELECT_STORY_MATERIALS_TIMEOUT_MS = Math.min(DEFAULT_LLM_TIMEOUT_MS, 180_000);
const SELECT_STORY_MATERIALS_MAX_LIMIT = 5;
const STORY_MATERIAL_TYPES: StoryMaterialType[] = [
  'setting_formula',
  'character_formula',
  'power_system_formula',
  'plot_unit',
  'pacing_pattern',
  'microbeat_tree',
];

@Injectable()
export class SelectStoryMaterialsTool implements BaseTool<SelectStoryMaterialsInput, SelectStoryMaterialsOutput> {
  name = 'select_story_materials';
  description = 'Select a small set of active StoryMaterial records for a project, volume, or chapter planning step.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      instruction: { type: 'string' as const },
      context: { type: 'object' as const },
      volumeNo: { type: 'number' as const, minimum: 1, integer: true },
      chapterNo: { type: 'number' as const, minimum: 1, integer: true },
      materialTypes: { type: 'array' as const, items: { type: 'string' as const, enum: STORY_MATERIAL_TYPES } },
      limit: { type: 'number' as const, minimum: 1, maximum: SELECT_STORY_MATERIALS_MAX_LIMIT, integer: true },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['selectedMaterials', 'reasons', 'risks', 'sourceTrace', 'diagnostics'],
    properties: {
      selectedMaterials: { type: 'array' as const, items: { type: 'object' as const } },
      reasons: { type: 'array' as const, items: { type: 'object' as const } },
      risks: { type: 'array' as const, items: { type: 'string' as const } },
      sourceTrace: { type: 'array' as const, items: { type: 'object' as const } },
      diagnostics: { type: 'object' as const },
    },
  };
  allowedModes: Array<'plan' | 'act'> = ['plan', 'act'];
  riskLevel: 'low' = 'low';
  requiresApproval = false;
  sideEffects: string[] = [];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Select Story Materials',
    description: 'Read active StoryMaterial summaries for the current project and ask the LLM to select a small, relevant set for volume/chapter planning. This tool never writes data.',
    whenToUse: [
      'Before generate_volume_outline_preview or generate_chapter_outline_preview when the user wants to use the material library.',
      'When a planning step needs a limited set of material candidates with reasons and risks.',
    ],
    whenNotToUse: [
      'Do not use for ordinary chapter prose writing unless an upstream planner explicitly requests material-library planning.',
      'Do not use to persist or modify StoryMaterial rows.',
      'Do not use as backend keyword routing; the LLM selects from explicit candidate summaries.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      instruction: { source: 'user_message', description: 'User goal for selecting materials.' },
      context: { source: 'previous_step', description: 'Project, volume, or chapter context to help the LLM choose.' },
      volumeNo: { source: 'resolver', description: 'Structured target volume number when available.' },
      chapterNo: { source: 'resolver', description: 'Structured target chapter number when available.' },
      materialTypes: { source: 'literal', description: 'Optional structured material type filter. Do not infer this in backend code from natural-language keywords.' },
      limit: { source: 'literal', description: 'Selection limit. Defaults to 5 and cannot exceed 5.' },
    },
    examples: [
      {
        user: '从素材库里选几个适合第一卷重排的剧情单元。',
        plan: [
          { tool: 'select_story_materials', args: { volumeNo: 1, materialTypes: ['plot_unit'], limit: 5, instruction: '{{context.userMessage}}' } },
          { tool: 'generate_volume_outline_preview', args: { storyMaterialCandidates: '{{steps.select_story_materials.output.selectedMaterials}}' } },
        ],
      },
    ],
    failureHints: [
      { code: 'NO_CANDIDATES', meaning: 'No active materials match the structured filters.', suggestedRepair: 'Generate or activate StoryMaterial records before selecting.' },
      { code: 'LLM_SELECTION_FAILED', meaning: 'The LLM failed or selected ids outside the candidate pool.', suggestedRepair: 'Retry with fewer candidates or clearer context.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'StoryMaterial id'],
      allowedSources: ['projectId from ToolContext only', 'StoryMaterial ids returned by StoryMaterialsService.list'],
    },
  };

  constructor(
    private readonly llm: LlmGatewayService,
    private readonly storyMaterialsService: StoryMaterialsService,
  ) {}

  async run(args: SelectStoryMaterialsInput, context: ToolContext): Promise<SelectStoryMaterialsOutput> {
    const limit = this.limit(args.limit);
    const materialTypes = this.materialTypes(args.materialTypes);
    const candidates = await this.loadCandidates(context.projectId, materialTypes);
    if (!candidates.length) {
      return {
        selectedMaterials: [],
        reasons: [],
        risks: ['No active StoryMaterial candidates matched the structured filters.'],
        sourceTrace: [],
        diagnostics: {
          candidateCount: 0,
          selectedCount: 0,
          limit,
          emptyCandidatePool: true,
          requestedMaterialTypes: materialTypes,
        },
      };
    }

    const { data } = await this.llm.chatJson<StoryMaterialSelectionLlmOutput>(
      [
        {
          role: 'system',
          content: [
            'You are the AI Novel story-material selection assistant. Return JSON only, no Markdown.',
            'Choose a small set of StoryMaterial ids from the supplied candidates for the planning target.',
            'Return exactly this top-level shape: {"selectedIds":[...],"reasons":[...],"risks":[...]}.',
            'Each reasons item must include storyMaterialId, reason, and usage.',
            'Select no more than the limit. It is valid to select zero materials if none fit.',
            'Do not invent ids. Do not copy material text into new prose. Explain how each selected material should be adapted and what risk it carries.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            instruction: this.optionalText(args.instruction),
            volumeNo: args.volumeNo,
            chapterNo: args.chapterNo,
            limit,
            context: args.context ?? {},
            candidates: candidates.map((candidate) => this.summary(candidate)),
          }),
        },
      ],
      {
        appStep: 'select_story_materials',
        temperature: 0.1,
        providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
        maxTokens: Math.min(3_500, candidates.length * 180 + 800),
        timeoutMs: SELECT_STORY_MATERIALS_TIMEOUT_MS,
        retries: 0,
        jsonMode: true,
      },
    );

    return this.normalizeSelection(data, candidates, limit, materialTypes);
  }

  private async loadCandidates(projectId: string, materialTypes: StoryMaterialType[]): Promise<any[]> {
    const rows: any[] = [];
    if (materialTypes.length) {
      for (const materialType of materialTypes) {
        rows.push(...await this.storyMaterialsService.list(projectId, { materialType, status: 'active' }));
      }
    } else {
      rows.push(...await this.storyMaterialsService.list(projectId, { status: 'active' }));
    }
    const byId = new Map<string, any>();
    rows.forEach((row) => {
      if (row.status === 'active') byId.set(row.id, row);
    });
    return [...byId.values()];
  }

  private normalizeSelection(
    data: StoryMaterialSelectionLlmOutput,
    candidates: any[],
    limit: number,
    materialTypes: StoryMaterialType[],
  ): SelectStoryMaterialsOutput {
    const selectedIds = this.stringArray(data?.selectedIds);
    if (selectedIds.length > limit) {
      throw new Error(`select_story_materials selected ${selectedIds.length} ids, above limit ${limit}.`);
    }
    const byId = new Map(candidates.map((candidate) => [String(candidate.id), candidate]));
    const outside = selectedIds.filter((id) => !byId.has(id));
    if (outside.length) throw new Error(`select_story_materials selected ids outside the candidate pool: ${outside.join(', ')}`);
    const reasons = this.selectionReasons(data?.reasons, selectedIds);
    const reasonById = new Map(reasons.map((reason) => [reason.storyMaterialId, reason]));
    const selectedMaterials = selectedIds.map((id) => {
      const row = byId.get(id);
      const reason = reasonById.get(id);
      if (!reason) throw new Error(`select_story_materials missing reason for selected id: ${id}`);
      return {
        id: row.id,
        materialType: row.materialType,
        title: row.title,
        summary: row.summary,
        structure: row.structure,
        fitCriteria: row.fitCriteria,
        risks: row.risks,
        sourceNoteIds: row.sourceNoteIds,
        sourceTrace: row.sourceTrace,
        usage: reason.usage,
        reason: reason.reason,
      };
    });
    return {
      selectedMaterials,
      reasons,
      risks: this.stringArray(data?.risks),
      sourceTrace: selectedMaterials.map((material) => ({
        sourceType: 'story_material',
        sourceId: material.id,
        materialType: material.materialType,
      })),
      diagnostics: {
        candidateCount: candidates.length,
        selectedCount: selectedMaterials.length,
        limit,
        emptyCandidatePool: false,
        requestedMaterialTypes: materialTypes,
      },
    };
  }

  private selectionReasons(value: unknown, selectedIds: string[]): SelectionReason[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new Error('select_story_materials reasons must be an array.');
    const selected = new Set(selectedIds);
    return value.map((raw, index) => {
      const record = this.requiredRecord(raw, `reasons[${index}]`);
      const storyMaterialId = this.requiredText(record.storyMaterialId, `reasons[${index}].storyMaterialId`);
      if (!selected.has(storyMaterialId)) throw new Error(`reasons[${index}].storyMaterialId was not selected: ${storyMaterialId}`);
      return {
        storyMaterialId,
        reason: this.requiredText(record.reason, `reasons[${index}].reason`),
        usage: this.requiredText(record.usage, `reasons[${index}].usage`),
      };
    });
  }

  private summary(row: any): Record<string, unknown> {
    return {
      id: row.id,
      materialType: row.materialType,
      title: row.title,
      platformTarget: row.platformTarget,
      genreTags: row.genreTags,
      summary: row.summary,
      structure: row.structure,
      fitCriteria: row.fitCriteria,
      risks: row.risks,
      sourceNoteIds: row.sourceNoteIds,
      sourceTrace: row.sourceTrace,
    };
  }

  private limit(value: unknown): number {
    if (value === undefined || value === null || value === '') return SELECT_STORY_MATERIALS_MAX_LIMIT;
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric < 1 || numeric > SELECT_STORY_MATERIALS_MAX_LIMIT) {
      throw new Error(`limit must be an integer between 1 and ${SELECT_STORY_MATERIALS_MAX_LIMIT}.`);
    }
    return numeric;
  }

  private materialTypes(value: unknown): StoryMaterialType[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new Error('materialTypes must be an array.');
    return [...new Set(value.map((item, index) => this.materialType(item, `materialTypes[${index}]`)))];
  }

  private materialType(value: unknown, path: string): StoryMaterialType {
    const text = this.requiredText(value, path);
    if ((STORY_MATERIAL_TYPES as string[]).includes(text)) return text as StoryMaterialType;
    throw new Error(`${path} must be one of ${STORY_MATERIAL_TYPES.join(', ')}.`);
  }

  private requiredText(value: unknown, path: string): string {
    const text = this.optionalText(value);
    if (!text) throw new Error(`${path} must be a non-empty string.`);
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

  private requiredRecord(value: unknown, path: string): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${path} must be an object.`);
    return value as Record<string, unknown>;
  }

  private stringArray(value: unknown): string[] {
    if (typeof value === 'string' && value.trim()) return [value.trim()];
    return Array.isArray(value)
      ? [...new Set(value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()))]
      : [];
  }
}
