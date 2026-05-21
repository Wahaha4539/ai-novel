import { Injectable } from '@nestjs/common';
import { MarketResearchService } from '../../market-research/market-research.service';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import type {
  DeconstructionNotePreviewCandidate,
  GenerateDeconstructionNotePreviewOutput,
} from './generate-deconstruction-note-preview.tool';
import type { ValidateDeconstructionNoteOutput } from './validate-deconstruction-note.tool';

export interface PersistDeconstructionNoteInput {
  preview?: GenerateDeconstructionNotePreviewOutput;
  candidate?: DeconstructionNotePreviewCandidate;
  candidates?: DeconstructionNotePreviewCandidate[];
  validation: ValidateDeconstructionNoteOutput;
  approvedCandidateIds?: string[];
}

export interface PersistedDeconstructionNoteSummary {
  id: string;
  title: string;
  noteType: string;
  status: string;
  sourceTrace: unknown;
}

export interface PersistDeconstructionNoteOutput {
  persistedNotes: PersistedDeconstructionNoteSummary[];
  diagnostics: {
    requestedCandidateIds: string[];
    persistedCount: number;
  };
}

@Injectable()
export class PersistDeconstructionNoteTool implements BaseTool<PersistDeconstructionNoteInput, PersistDeconstructionNoteOutput> {
  name = 'persist_deconstruction_note';
  description = 'Persist accepted DeconstructionNote candidates after explicit act-mode approval.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    required: ['validation'],
    properties: {
      preview: { type: 'object' as const },
      candidate: { type: 'object' as const },
      candidates: { type: 'array' as const, items: { type: 'object' as const } },
      validation: { type: 'object' as const },
      approvedCandidateIds: { type: 'array' as const, items: { type: 'string' as const } },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['persistedNotes', 'diagnostics'],
    properties: {
      persistedNotes: { type: 'array' as const, items: { type: 'object' as const } },
      diagnostics: { type: 'object' as const },
    },
  };
  allowedModes: Array<'act'> = ['act'];
  riskLevel: 'medium' = 'medium';
  requiresApproval = true;
  sideEffects = ['writes DeconstructionNote rows'];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Persist Deconstruction Note',
    description: 'Write accepted DeconstructionNote preview candidates to the project resource table. Requires act mode and explicit approval.',
    whenToUse: [
      'After validate_deconstruction_note returns accepted candidate ids and the user approves writing them.',
      'When the deconstruction notes should appear in the market/deconstruction notebook panel and feed StoryMaterial generation.',
    ],
    whenNotToUse: [
      'Do not use in plan mode.',
      'Do not use for rejected candidates or candidates without validation.',
      'Do not use to write StoryMaterial rows; persist_story_material handles that later.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      preview: { source: 'previous_step', resolverTool: 'generate_deconstruction_note_preview', description: 'Preview output containing the candidates to persist.' },
      candidate: { source: 'previous_step', description: 'Single accepted candidate to persist.' },
      candidates: { source: 'previous_step', description: 'Candidate array when preview wrapper is not used.' },
      validation: { source: 'previous_step', resolverTool: 'validate_deconstruction_note', description: 'Validation output with accepted/rejected candidate ids.' },
      approvedCandidateIds: { source: 'context', description: 'Optional subset explicitly approved by the user. Defaults to all accepted candidates from validation.' },
    },
    examples: [
      {
        user: '把通过校验的拆文记录写入。',
        plan: [
          { tool: 'persist_deconstruction_note', args: { preview: '{{steps.generate_deconstruction_note_preview.output}}', validation: '{{steps.validate_deconstruction_note.output}}' } },
        ],
      },
    ],
    failureHints: [
      { code: 'APPROVAL_REQUIRED', meaning: 'Tool was called outside act mode or without approval.', suggestedRepair: 'Ask for approval and rerun in act mode.' },
      { code: 'VALIDATION_REQUIRED', meaning: 'Requested candidate was not accepted by validate_deconstruction_note.', suggestedRepair: 'Regenerate or revalidate instead of forcing persistence.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'DeconstructionNote id', 'ComparableWork id'],
      allowedSources: ['projectId from ToolContext only', 'candidateId from preview output', 'comparableWorkId from candidate sourceTrace only'],
    },
  };

  constructor(private readonly marketResearchService: MarketResearchService) {}

  async run(args: PersistDeconstructionNoteInput, context: ToolContext): Promise<PersistDeconstructionNoteOutput> {
    if (context.mode !== 'act') throw new Error('persist_deconstruction_note requires act mode.');
    if (!context.approved) throw new Error('persist_deconstruction_note requires approved=true.');
    const validation = this.validateValidation(args.validation);
    const candidates = this.extractCandidates(args);
    const byId = new Map(candidates.map((candidate) => [candidate.candidateId, candidate]));
    const requestedCandidateIds = this.requestedCandidateIds(args.approvedCandidateIds, validation);
    const rejected = requestedCandidateIds.filter((id) => validation.rejectedCandidateIds.includes(id));
    if (rejected.length) {
      throw new Error(`persist_deconstruction_note cannot persist rejected candidates: ${rejected.join(', ')}`);
    }

    const rows: PersistedDeconstructionNoteSummary[] = [];
    for (const candidateId of requestedCandidateIds) {
      const candidate = byId.get(candidateId);
      if (!candidate) throw new Error(`persist_deconstruction_note candidate not found in preview: ${candidateId}`);
      const row = await this.marketResearchService.createDeconstructionNote(context.projectId, {
        comparableWorkId: this.comparableWorkId(candidate),
        title: candidate.title,
        noteType: candidate.noteType,
        chapterRange: candidate.chapterRange,
        content: candidate.content,
        extractedSignals: candidate.extractedSignals,
        sourceTrace: this.sourceTrace(candidate, validation, context),
        status: 'draft',
      });
      rows.push({
        id: row.id,
        title: row.title,
        noteType: row.noteType,
        status: row.status,
        sourceTrace: row.sourceTrace,
      });
    }

    return {
      persistedNotes: rows,
      diagnostics: {
        requestedCandidateIds,
        persistedCount: rows.length,
      },
    };
  }

  private extractCandidates(args: PersistDeconstructionNoteInput): DeconstructionNotePreviewCandidate[] {
    if (args.preview) {
      const preview = this.requiredRecord(args.preview, 'preview') as unknown as GenerateDeconstructionNotePreviewOutput;
      if (!Array.isArray(preview.candidates)) throw new Error('preview.candidates must be an array.');
      return preview.candidates;
    }
    if (args.candidate) return [args.candidate];
    if (args.candidates) {
      if (!Array.isArray(args.candidates)) throw new Error('candidates must be an array.');
      return args.candidates;
    }
    throw new Error('persist_deconstruction_note requires preview, candidate, or candidates.');
  }

  private validateValidation(validation: ValidateDeconstructionNoteOutput): ValidateDeconstructionNoteOutput {
    const record = this.requiredRecord(validation, 'validation') as unknown as ValidateDeconstructionNoteOutput;
    if (!Array.isArray(record.acceptedCandidateIds)) throw new Error('validation.acceptedCandidateIds must be an array.');
    if (!Array.isArray(record.rejectedCandidateIds)) throw new Error('validation.rejectedCandidateIds must be an array.');
    if (!record.writeGate?.requiresApprovalBeforePersist) throw new Error('validation.writeGate.requiresApprovalBeforePersist must be true.');
    if (!record.acceptedCandidateIds.length) throw new Error('persist_deconstruction_note requires at least one accepted candidate.');
    return record;
  }

  private requestedCandidateIds(value: unknown, validation: ValidateDeconstructionNoteOutput): string[] {
    if (value === undefined || value === null) return [...validation.acceptedCandidateIds];
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item.trim())) {
      throw new Error('approvedCandidateIds must be an array of strings.');
    }
    const ids = [...new Set(value.map((item) => item.trim()))];
    if (!ids.length) throw new Error('approvedCandidateIds must contain at least one id.');
    const accepted = new Set(validation.acceptedCandidateIds);
    const notAccepted = ids.filter((id) => !accepted.has(id));
    if (notAccepted.length) {
      throw new Error(`persist_deconstruction_note approvedCandidateIds were not accepted by validation: ${notAccepted.join(', ')}`);
    }
    return ids;
  }

  private comparableWorkId(candidate: DeconstructionNotePreviewCandidate): string | undefined {
    const trace = this.record(candidate.sourceTrace);
    const value = trace?.comparableWorkId;
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private sourceTrace(candidate: DeconstructionNotePreviewCandidate, validation: ValidateDeconstructionNoteOutput, context: ToolContext): Record<string, unknown> {
    return {
      ...this.requiredRecord(candidate.sourceTrace, 'candidate.sourceTrace'),
      persistedByTool: 'persist_deconstruction_note',
      persistAgentRunId: context.agentRunId,
      validation: {
        acceptedCandidateIds: validation.acceptedCandidateIds,
        rejectedCandidateIds: validation.rejectedCandidateIds,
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
