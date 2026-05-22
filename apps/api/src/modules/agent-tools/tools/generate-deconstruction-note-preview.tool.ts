import { Injectable } from '@nestjs/common';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';

export type DeconstructionNoteType =
  | 'setting'
  | 'character'
  | 'power_system'
  | 'plot_unit'
  | 'pacing'
  | 'microbeat_observation';

export interface DeconstructionSourceDocumentInput {
  documentId?: string;
  title?: string;
  sourceText?: string;
  text?: string;
  excerpt?: string;
  diagnostics?: Record<string, unknown>;
  sourceTrace?: Record<string, unknown>;
}

export interface GenerateDeconstructionNotePreviewInput {
  sourceText?: string;
  sourceDocument?: DeconstructionSourceDocumentInput;
  analysis?: Record<string, unknown>;
  title?: string;
  noteTypeHint?: DeconstructionNoteType;
  comparableWorkId?: string;
  chapterRange?: Record<string, unknown>;
  targetCount?: number;
}

export interface DeconstructionNoteSourceTrace {
  sourceType: 'deconstruction_note_preview';
  originTool: 'generate_deconstruction_note_preview';
  agentRunId: string;
  candidateIndex: number;
  comparableWorkId?: string;
  sourceDocument?: {
    documentId?: string;
    title?: string;
    diagnostics?: Record<string, unknown>;
    sourceTrace?: Record<string, unknown>;
  };
  inputDigest: {
    title?: string;
    noteTypeHint?: DeconstructionNoteType;
    sourceTextLength: number;
    sourceTextUsedLength: number;
    sourceTextTruncated: boolean;
    analysisKeys: string[];
  };
}

export interface DeconstructionNotePreviewCandidate {
  candidateId: string;
  title: string;
  noteType: DeconstructionNoteType;
  chapterRange: Record<string, unknown>;
  content: string;
  extractedSignals: Record<string, unknown>;
  sourceTrace: DeconstructionNoteSourceTrace;
  status: 'draft';
}

export interface GenerateDeconstructionNotePreviewOutput {
  candidates: DeconstructionNotePreviewCandidate[];
  diagnostics: {
    targetCount: number;
    returnedCount: number;
    sourceTextLength: number;
    promptSourceTextLength: number;
    sourceTextTruncated: boolean;
  };
  writePlan: {
    mode: 'preview_only';
    target: 'DeconstructionNote';
    requiresValidation: true;
    requiresApprovalBeforePersist: true;
  };
}

interface DeconstructionNoteLlmCandidate {
  title?: unknown;
  noteType?: unknown;
  chapterRange?: unknown;
  content?: unknown;
  extractedSignals?: unknown;
}

interface DeconstructionNoteLlmOutput {
  candidates?: unknown;
}

const DECONSTRUCTION_NOTE_PREVIEW_TIMEOUT_MS = Math.min(DEFAULT_LLM_TIMEOUT_MS, 180_000);
const DECONSTRUCTION_NOTE_SOURCE_TEXT_MAX_CHARS = 12_000;
const DECONSTRUCTION_NOTE_MAX_CANDIDATES = 8;

const DECONSTRUCTION_NOTE_TYPES: DeconstructionNoteType[] = [
  'setting',
  'character',
  'power_system',
  'plot_unit',
  'pacing',
  'microbeat_observation',
];

@Injectable()
export class GenerateDeconstructionNotePreviewTool implements BaseTool<GenerateDeconstructionNotePreviewInput, GenerateDeconstructionNotePreviewOutput> {
  name = 'generate_deconstruction_note_preview';
  description = 'Generate structured DeconstructionNote candidates from user-provided deconstruction notes without writing to the database.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      sourceText: { type: 'string' as const },
      sourceDocument: {
        type: 'object' as const,
        additionalProperties: true,
        properties: {
          documentId: { type: 'string' as const },
          title: { type: 'string' as const },
          sourceText: { type: 'string' as const },
          text: { type: 'string' as const },
          excerpt: { type: 'string' as const },
          diagnostics: { type: 'object' as const },
          sourceTrace: { type: 'object' as const },
        },
      },
      analysis: { type: 'object' as const },
      title: { type: 'string' as const },
      noteTypeHint: { type: 'string' as const, enum: DECONSTRUCTION_NOTE_TYPES },
      comparableWorkId: { type: 'string' as const },
      chapterRange: { type: 'object' as const },
      targetCount: { type: 'number' as const, minimum: 1, maximum: DECONSTRUCTION_NOTE_MAX_CANDIDATES, integer: true },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['candidates', 'diagnostics', 'writePlan'],
    properties: {
      candidates: {
        type: 'array' as const,
        minItems: 1,
        items: {
          type: 'object' as const,
          required: ['candidateId', 'title', 'noteType', 'chapterRange', 'content', 'extractedSignals', 'sourceTrace', 'status'],
          properties: {
            candidateId: { type: 'string' as const },
            title: { type: 'string' as const },
            noteType: { type: 'string' as const, enum: DECONSTRUCTION_NOTE_TYPES },
            chapterRange: { type: 'object' as const },
            content: { type: 'string' as const },
            extractedSignals: { type: 'object' as const },
            sourceTrace: { type: 'object' as const },
            status: { type: 'string' as const, enum: ['draft'] },
          },
        },
      },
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
    displayName: 'Generate Deconstruction Note Preview',
    description: 'Turn user-provided text, deconstruction notes, or read_source_document output into structured DeconstructionNote candidates. This tool only previews data and never persists rows.',
    whenToUse: [
      'The user provides pasted text, deconstruction notes, reading notes, summaries, or source-document analysis and asks to structure them.',
      'A later validate_deconstruction_note step must check abstraction quality and source-proximity concerns via LLM rubric before persistence.',
    ],
    whenNotToUse: [
      'The user asks to generate final chapter prose.',
      'The user asks to persist immediately; validate_deconstruction_note and approved persist_deconstruction_note must run later.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      sourceText: { source: 'user_message', description: 'User-owned reading/deconstruction note text. Long text is truncated for the prompt and marked in diagnostics.' },
      sourceDocument: { source: 'previous_step', resolverTool: 'read_source_document', description: 'Structured output from read_source_document; text or excerpt is used as the note input.' },
      analysis: { source: 'previous_step', resolverTool: 'analyze_source_text', description: 'Optional structural analysis from analyze_source_text.' },
      title: { source: 'literal', description: 'Optional user-provided note title. The LLM may refine it but must keep it abstract.' },
      noteTypeHint: { source: 'literal', description: 'Optional explicit note type hint. Do not infer this in code from natural-language keywords.' },
      comparableWorkId: { source: 'context', description: 'Existing ComparableWork id when the user selected one in UI or a previous step.' },
      chapterRange: { source: 'context', description: 'Optional structured chapter range supplied by UI or previous step.' },
      targetCount: { source: 'literal', description: 'Number of deconstruction-note candidates requested. Defaults to 1, maximum 8.' },
    },
    examples: [
      {
        user: '把我这段拆文笔记整理成可审阅的拆文记录。',
        plan: [
          { tool: 'generate_deconstruction_note_preview', args: { sourceText: '{{context.userMessage}}', targetCount: 1 } },
          { tool: 'validate_deconstruction_note', args: { preview: '{{steps.generate_deconstruction_note_preview.output}}' } },
        ],
      },
    ],
    failureHints: [
      { code: 'LLM_FAILED', meaning: 'The LLM call failed, timed out, or returned invalid JSON.', suggestedRepair: 'Retry with a shorter note or more structured user input.' },
      { code: 'INVALID_DECONSTRUCTION_NOTE_PREVIEW', meaning: 'The LLM output is missing required note fields or returned fewer candidates than requested.', suggestedRepair: 'Regenerate the preview instead of filling missing story content in code.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'comparableWorkId', 'persisted DeconstructionNote id'],
      allowedSources: ['projectId from ToolContext only', 'comparableWorkId only when supplied by UI or previous resolver', 'candidateId derived from preview content for temporary step references'],
    },
  };

  constructor(private readonly llm: LlmGatewayService) {}

  async run(args: GenerateDeconstructionNotePreviewInput, context: ToolContext): Promise<GenerateDeconstructionNotePreviewOutput> {
    const targetCount = this.targetCount(args.targetCount);
    const sourceText = this.resolveSourceText(args);
    const sourceDigest = this.truncateSourceText(sourceText);
    const analysis = this.record(args.analysis) ?? {};

    const { data } = await this.llm.chatJson<DeconstructionNoteLlmOutput>(
      [
        {
          role: 'system',
          content: [
            'You are the AI Novel market deconstruction assistant. Return JSON only, no Markdown.',
            'Transform user-provided deconstruction notes into abstract DeconstructionNote candidates for review.',
            'Return exactly this top-level shape: {"candidates":[...]}.',
            `Each candidate must include: title, noteType, chapterRange, content, extractedSignals.`,
            `noteType must be one of: ${DECONSTRUCTION_NOTE_TYPES.join(', ')}.`,
            'content must be the user note distilled into abstract deconstruction language. Do not output reusable prose, dialogue, or a copied plot passage.',
            'extractedSignals must be a non-empty object that captures structural signals such as functions, constraints, pacing observations, character-role observations, state changes, risks, and adaptation notes.',
            'Do not invent ComparableWork ids, Project ids, or persisted DeconstructionNote ids.',
            'Do not produce deterministic placeholders such as TBD, fill later, or template-only content.',
            'If the input is too thin to support the requested number of candidates, return fewer candidates; the backend will fail loudly rather than fill placeholders.',
            'Source-proximity and abstraction concerns are semantic review notes for validate_deconstruction_note. Do not encode them as backend-only keywords.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            title: this.optionalText(args.title),
            noteTypeHint: args.noteTypeHint,
            comparableWorkId: args.comparableWorkId,
            chapterRange: args.chapterRange ?? {},
            targetCount,
            sourceDocument: this.compactRecord({
              documentId: this.optionalText(args.sourceDocument?.documentId),
              title: this.optionalText(args.sourceDocument?.title),
              diagnostics: args.sourceDocument?.diagnostics,
            }),
            diagnostics: {
              sourceTextLength: sourceDigest.originalLength,
              promptSourceTextLength: sourceDigest.usedLength,
              sourceTextTruncated: sourceDigest.truncated,
            },
            sourceText: sourceDigest.text,
            analysis,
          }),
        },
      ],
      {
        appStep: 'generate_deconstruction_note_preview',
        temperature: 0.1,
        providerParams: { reasoning_effort: 'low', thinking: { type: 'disabled' } },
        maxTokens: Math.min(4_000, targetCount * 520 + 1_100),
        timeoutMs: DECONSTRUCTION_NOTE_PREVIEW_TIMEOUT_MS,
        retries: 0,
        jsonMode: true,
      },
    );

    const candidates = this.normalizeCandidates(data, args, context, targetCount, sourceDigest, Object.keys(analysis));
    return {
      candidates,
      diagnostics: {
        targetCount,
        returnedCount: candidates.length,
        sourceTextLength: sourceDigest.originalLength,
        promptSourceTextLength: sourceDigest.usedLength,
        sourceTextTruncated: sourceDigest.truncated,
      },
      writePlan: {
        mode: 'preview_only',
        target: 'DeconstructionNote',
        requiresValidation: true,
        requiresApprovalBeforePersist: true,
      },
    };
  }

  private normalizeCandidates(
    data: DeconstructionNoteLlmOutput,
    args: GenerateDeconstructionNotePreviewInput,
    context: ToolContext,
    targetCount: number,
    sourceDigest: { text: string; originalLength: number; usedLength: number; truncated: boolean },
    analysisKeys: string[],
  ): DeconstructionNotePreviewCandidate[] {
    if (!Array.isArray(data?.candidates)) {
      throw new Error('generate_deconstruction_note_preview output must include candidates array.');
    }
    if (data.candidates.length < targetCount) {
      throw new Error(`generate_deconstruction_note_preview returned ${data.candidates.length} candidates, fewer than requested ${targetCount}.`);
    }
    return data.candidates.slice(0, targetCount).map((raw, index) => {
      const record = this.requiredRecord(raw, `candidates[${index}]`) as DeconstructionNoteLlmCandidate;
      const title = this.requiredText(record.title, `candidates[${index}].title`, 2);
      const noteType = this.noteType(record.noteType, `candidates[${index}].noteType`);
      const content = this.requiredText(record.content, `candidates[${index}].content`, 20);
      const extractedSignals = this.nonEmptyRecord(record.extractedSignals, `candidates[${index}].extractedSignals`);
      const chapterRange = this.record(record.chapterRange) ?? args.chapterRange ?? {};
      return {
        candidateId: this.buildCandidateId(title, noteType, index),
        title,
        noteType,
        chapterRange,
        content,
        extractedSignals,
        sourceTrace: {
          sourceType: 'deconstruction_note_preview',
          originTool: 'generate_deconstruction_note_preview',
          agentRunId: context.agentRunId,
          candidateIndex: index,
          ...(args.comparableWorkId ? { comparableWorkId: args.comparableWorkId } : {}),
          ...(args.sourceDocument ? {
            sourceDocument: this.compactRecord({
              documentId: this.optionalText(args.sourceDocument.documentId),
              title: this.optionalText(args.sourceDocument.title),
              diagnostics: args.sourceDocument.diagnostics,
              sourceTrace: args.sourceDocument.sourceTrace,
            }),
          } : {}),
          inputDigest: {
            title: this.optionalText(args.title),
            noteTypeHint: args.noteTypeHint,
            sourceTextLength: sourceDigest.originalLength,
            sourceTextUsedLength: sourceDigest.usedLength,
            sourceTextTruncated: sourceDigest.truncated,
            analysisKeys,
          },
        },
        status: 'draft',
      };
    });
  }

  private targetCount(value: unknown): number {
    if (value === undefined || value === null || value === '') return 1;
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric < 1 || numeric > DECONSTRUCTION_NOTE_MAX_CANDIDATES) {
      throw new Error(`targetCount must be an integer between 1 and ${DECONSTRUCTION_NOTE_MAX_CANDIDATES}.`);
    }
    return numeric;
  }

  private resolveSourceText(args: GenerateDeconstructionNotePreviewInput): string {
    const text = this.optionalText(args.sourceText)
      ?? this.optionalText(args.sourceDocument?.text)
      ?? this.optionalText(args.sourceDocument?.sourceText)
      ?? this.optionalText(args.sourceDocument?.excerpt);
    if (text) return text;
    if (args.analysis && Object.keys(args.analysis).length > 0) return JSON.stringify(args.analysis);
    throw new Error('generate_deconstruction_note_preview requires sourceText, sourceDocument.sourceText, sourceDocument.text, sourceDocument.excerpt, or analysis.');
  }

  private truncateSourceText(text: string): { text: string; originalLength: number; usedLength: number; truncated: boolean } {
    const compacted = text.replace(/\s+/g, ' ').trim();
    if (compacted.length <= DECONSTRUCTION_NOTE_SOURCE_TEXT_MAX_CHARS) {
      return { text: compacted, originalLength: compacted.length, usedLength: compacted.length, truncated: false };
    }
    const truncated = compacted.slice(0, DECONSTRUCTION_NOTE_SOURCE_TEXT_MAX_CHARS);
    return {
      text: truncated,
      originalLength: compacted.length,
      usedLength: truncated.length,
      truncated: true,
    };
  }

  private noteType(value: unknown, path: string): DeconstructionNoteType {
    const text = this.requiredText(value, path);
    if ((DECONSTRUCTION_NOTE_TYPES as string[]).includes(text)) return text as DeconstructionNoteType;
    throw new Error(`${path} must be one of ${DECONSTRUCTION_NOTE_TYPES.join(', ')}.`);
  }

  private buildCandidateId(title: string, noteType: DeconstructionNoteType, index: number): string {
    const seed = `${index}:${noteType}:${title}`;
    let hash = 2166136261;
    for (let i = 0; i < seed.length; i += 1) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `deconstruction_note_${index + 1}_${(hash >>> 0).toString(36)}`;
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

  private requiredRecord(value: unknown, path: string): Record<string, unknown> {
    const record = this.record(value);
    if (!record) throw new Error(`${path} must be an object.`);
    return record;
  }

  private nonEmptyRecord(value: unknown, path: string): Record<string, unknown> {
    const record = this.requiredRecord(value, path);
    if (!Object.keys(record).length) throw new Error(`${path} must be a non-empty object.`);
    return record;
  }

  private record(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  }

  private compactRecord(value: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(value).filter(([, item]) => {
        if (item === undefined || item === null || item === '') return false;
        if (Array.isArray(item)) return item.length > 0;
        if (this.record(item)) return Object.keys(item as Record<string, unknown>).length > 0;
        return true;
      }),
    );
  }
}
