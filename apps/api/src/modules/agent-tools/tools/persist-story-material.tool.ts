import { Injectable } from '@nestjs/common';
import { StoryMaterialsService } from '../../story-materials/story-materials.service';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import type { GenerateStoryMaterialPreviewOutput, StoryMaterialPreviewCandidate } from './generate-story-material-preview.tool';
import type { ValidateStoryMaterialOutput } from './validate-story-material.tool';

export interface PersistStoryMaterialInput {
  validation: ValidateStoryMaterialOutput;
  preview?: GenerateStoryMaterialPreviewOutput;
  candidate?: StoryMaterialPreviewCandidate;
  candidates?: StoryMaterialPreviewCandidate[];
  approvedCandidateIds?: string[];
}

export interface PersistedStoryMaterialSummary {
  id: string;
  materialType: string;
  title: string;
  status: string;
  sourceNoteIds: unknown;
  sourceTrace: unknown;
}

export interface PersistStoryMaterialOutput {
  persistedMaterials: PersistedStoryMaterialSummary[];
  diagnostics: {
    requestedCandidateIds: string[];
    persistedCount: number;
  };
}

@Injectable()
export class PersistStoryMaterialTool implements BaseTool<PersistStoryMaterialInput, PersistStoryMaterialOutput> {
  name = 'persist_story_material';
  description = 'Persist accepted StoryMaterial candidates after explicit act-mode approval.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    required: ['validation'],
    properties: {
      validation: { type: 'object' as const },
      preview: { type: 'object' as const },
      candidate: { type: 'object' as const },
      candidates: { type: 'array' as const, items: { type: 'object' as const } },
      approvedCandidateIds: { type: 'array' as const, items: { type: 'string' as const } },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['persistedMaterials', 'diagnostics'],
    properties: {
      persistedMaterials: { type: 'array' as const, items: { type: 'object' as const } },
      diagnostics: { type: 'object' as const },
    },
  };
  allowedModes: Array<'act'> = ['act'];
  riskLevel: 'medium' = 'medium';
  requiresApproval = true;
  sideEffects = ['writes StoryMaterial rows'];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Persist Story Material',
    description: 'Write accepted StoryMaterial candidates to the project material library. Requires act mode and explicit approval.',
    whenToUse: [
      'After validate_story_material returns accepted candidates and the user approves persistence.',
      'When StoryMaterial should become searchable, filterable, and available to planning tools.',
    ],
    whenNotToUse: [
      'Do not use in plan mode.',
      'Do not use for rejected or unvalidated candidates.',
      'Do not use to write chapter outlines, craftBrief, or prose.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      validation: { source: 'previous_step', resolverTool: 'validate_story_material', description: 'Validation output containing final accepted candidates. Use regenerated candidates from validation when present.' },
      preview: { source: 'previous_step', resolverTool: 'generate_story_material_preview', description: 'Original preview, only needed when validation output does not carry candidates.' },
      candidate: { source: 'previous_step', description: 'Single candidate to persist.' },
      candidates: { source: 'previous_step', description: 'Candidate array fallback.' },
      approvedCandidateIds: { source: 'context', description: 'Optional subset explicitly approved by the user. Defaults to all accepted candidates.' },
    },
    examples: [
      {
        user: '把通过审核的故事素材写入素材库。',
        plan: [
          { tool: 'persist_story_material', args: { validation: '{{steps.validate_story_material.output}}' } },
        ],
      },
    ],
    failureHints: [
      { code: 'APPROVAL_REQUIRED', meaning: 'Tool was called outside act mode or without approval.', suggestedRepair: 'Ask for approval and rerun in act mode.' },
      { code: 'VALIDATION_REQUIRED', meaning: 'Requested candidate was not accepted by validate_story_material.', suggestedRepair: 'Regenerate or revalidate before persistence.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'StoryMaterial id', 'sourceNoteIds'],
      allowedSources: ['projectId from ToolContext only', 'sourceNoteIds from accepted candidates and existing project DeconstructionNote rows', 'candidateId from validation output'],
    },
  };

  constructor(private readonly storyMaterialsService: StoryMaterialsService) {}

  async run(args: PersistStoryMaterialInput, context: ToolContext): Promise<PersistStoryMaterialOutput> {
    if (context.mode !== 'act') throw new Error('persist_story_material requires act mode.');
    if (!context.approved) throw new Error('persist_story_material requires approved=true.');
    const validation = this.validateValidation(args.validation);
    const candidates = this.extractCandidates(args, validation);
    const byId = new Map(candidates.map((candidate) => [candidate.candidateId, candidate]));
    const requestedCandidateIds = this.requestedCandidateIds(args.approvedCandidateIds, validation);

    const rows: PersistedStoryMaterialSummary[] = [];
    for (const candidateId of requestedCandidateIds) {
      const candidate = byId.get(candidateId);
      if (!candidate) throw new Error(`persist_story_material candidate not found in validation/preview: ${candidateId}`);
      const row = await this.storyMaterialsService.create(context.projectId, {
        materialType: candidate.materialType,
        title: candidate.title,
        platformTarget: candidate.platformTarget,
        genreTags: candidate.genreTags,
        summary: candidate.summary,
        structure: candidate.structure,
        fitCriteria: candidate.fitCriteria,
        risks: candidate.risks,
        sourceNoteIds: candidate.sourceNoteIds,
        sourceTrace: this.sourceTrace(candidate, validation, context),
        status: 'active',
      });
      rows.push({
        id: row.id,
        materialType: row.materialType,
        title: row.title,
        status: row.status,
        sourceNoteIds: row.sourceNoteIds,
        sourceTrace: row.sourceTrace,
      });
    }

    return {
      persistedMaterials: rows,
      diagnostics: {
        requestedCandidateIds,
        persistedCount: rows.length,
      },
    };
  }

  private validateValidation(validation: ValidateStoryMaterialOutput): ValidateStoryMaterialOutput {
    const record = this.requiredRecord(validation, 'validation') as unknown as ValidateStoryMaterialOutput;
    if (record.valid !== true) throw new Error('validation.valid must be true before persist_story_material.');
    if (!Array.isArray(record.acceptedCandidateIds)) throw new Error('validation.acceptedCandidateIds must be an array.');
    if (!Array.isArray(record.rejectedCandidateIds)) throw new Error('validation.rejectedCandidateIds must be an array.');
    if (!Array.isArray(record.candidates)) throw new Error('validation.candidates must be an array.');
    if (!record.writeGate?.requiresApprovalBeforePersist) throw new Error('validation.writeGate.requiresApprovalBeforePersist must be true.');
    if (!record.acceptedCandidateIds.length) throw new Error('persist_story_material requires at least one accepted candidate.');
    if (record.rejectedCandidateIds.length) throw new Error(`persist_story_material cannot run while validation has rejected candidates: ${record.rejectedCandidateIds.join(', ')}`);
    return record;
  }

  private extractCandidates(args: PersistStoryMaterialInput, validation: ValidateStoryMaterialOutput): StoryMaterialPreviewCandidate[] {
    if (Array.isArray(validation.candidates) && validation.candidates.length) return validation.candidates;
    if (args.preview) {
      const preview = this.requiredRecord(args.preview, 'preview') as unknown as GenerateStoryMaterialPreviewOutput;
      if (!Array.isArray(preview.candidates)) throw new Error('preview.candidates must be an array.');
      return preview.candidates;
    }
    if (args.candidate) return [args.candidate];
    if (args.candidates) {
      if (!Array.isArray(args.candidates)) throw new Error('candidates must be an array.');
      return args.candidates;
    }
    throw new Error('persist_story_material requires validation.candidates, preview, candidate, or candidates.');
  }

  private requestedCandidateIds(value: unknown, validation: ValidateStoryMaterialOutput): string[] {
    if (value === undefined || value === null) return [...validation.acceptedCandidateIds];
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item.trim())) {
      throw new Error('approvedCandidateIds must be an array of strings.');
    }
    const ids = [...new Set(value.map((item) => item.trim()))];
    if (!ids.length) throw new Error('approvedCandidateIds must contain at least one id.');
    const accepted = new Set(validation.acceptedCandidateIds);
    const notAccepted = ids.filter((id) => !accepted.has(id));
    if (notAccepted.length) {
      throw new Error(`persist_story_material approvedCandidateIds were not accepted by validation: ${notAccepted.join(', ')}`);
    }
    return ids;
  }

  private sourceTrace(candidate: StoryMaterialPreviewCandidate, validation: ValidateStoryMaterialOutput, context: ToolContext): Record<string, unknown> {
    return {
      ...this.requiredRecord(candidate.sourceTrace, 'candidate.sourceTrace'),
      persistedByTool: 'persist_story_material',
      persistAgentRunId: context.agentRunId,
      validation: {
        regenerated: validation.regenerated,
        attempts: validation.attempts,
        acceptedCandidateIds: validation.acceptedCandidateIds,
        issues: validation.results.find((result) => result.candidateId === candidate.candidateId)?.issues ?? [],
        risks: validation.results.find((result) => result.candidateId === candidate.candidateId)?.risks ?? [],
      },
    };
  }

  private requiredRecord(value: unknown, path: string): Record<string, unknown> {
    const record = this.record(value);
    if (!record) throw new Error(`${path} must be an object.`);
    return record;
  }

  private record(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  }
}
