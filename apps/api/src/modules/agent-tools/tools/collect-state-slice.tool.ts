import { Injectable } from '@nestjs/common';
import { StateSliceService, type StateSliceOutput } from '../../generation/state-slice.service';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';

export interface CollectStateSliceToolInput {
  chapterId?: string;
  chapterNo?: number;
  participants?: unknown;
  locations?: unknown;
  items?: unknown;
  rules?: unknown;
  foreshadowIds?: unknown;
}

@Injectable()
export class CollectStateSliceTool implements BaseTool<CollectStateSliceToolInput, StateSliceOutput> {
  name = 'collect_state_slice';
  description = 'Read a minimal, project-scoped state slice for one chapter from structured participants, locations, items, rules, and foreshadow ids.';
  inputSchema = {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      chapterId: { type: 'string' as const },
      chapterNo: { type: 'number' as const, minimum: 1, integer: true },
      participants: { type: 'array' as const, items: { type: 'string' as const } },
      locations: { type: 'array' as const, items: { type: 'string' as const } },
      items: { type: 'array' as const, items: { type: 'string' as const } },
      rules: { type: 'array' as const, items: { type: 'string' as const } },
      foreshadowIds: { type: 'array' as const, items: { type: 'string' as const } },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['target', 'selectors', 'verified', 'planned', 'diagnostics', 'sourceTrace'],
    properties: {
      target: { type: 'object' as const },
      selectors: { type: 'object' as const },
      verified: { type: 'object' as const },
      planned: { type: 'object' as const },
      diagnostics: { type: 'object' as const },
      sourceTrace: { type: 'object' as const },
    },
  };
  allowedModes: Array<'plan' | 'act'> = ['plan', 'act'];
  riskLevel: 'low' = 'low';
  requiresApproval = false;
  sideEffects: string[] = [];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: 'Collect State Slice',
    description: 'Read-only retrieval of the smallest relevant state package for a chapter. It never guesses important characters from prose and never writes.',
    whenToUse: [
      'Before write_chapter when structured participants, locations, items, rules, or foreshadow ids are available from craftBrief, microBeats, or SceneCards.',
      'When a prompt needs verified state separated from current-chapter planned events.',
    ],
    whenNotToUse: [
      'Do not use to infer participants from a natural-language user request.',
      'Do not use without a real chapterId or structured chapterNo.',
      'Do not use as a persistence tool; it only reads current-project data.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      chapterId: { source: 'resolver', description: 'Real Chapter.id from resolve_chapter or current runtime context.' },
      chapterNo: { source: 'resolver', description: 'Structured chapter number when chapterId is unavailable.' },
      participants: { source: 'previous_step', description: 'Structured participant names from craftBrief.sceneBeats, craftBrief.microBeats, or SceneCard.participants.' },
      locations: { source: 'previous_step', description: 'Structured location names from craftBrief.sceneBeats, microBeats, or SceneCards.' },
      items: { source: 'previous_step', description: 'Structured item/object names from craftBrief concrete clues or microBeat targetObject fields.' },
      rules: { source: 'previous_step', description: 'Structured world rule names when provided by upstream planning assets.' },
      foreshadowIds: { source: 'previous_step', description: 'Real ForeshadowTrack ids from SceneCards or chapter planning.' },
    },
    examples: [
      {
        user: '写第 3 章。',
        plan: [
          { tool: 'resolve_chapter', args: { chapterNo: 3 } },
          {
            tool: 'collect_state_slice',
            args: {
              chapterId: '{{steps.resolve_chapter.output.chapter.id}}',
              participants: '{{steps.resolve_chapter.output.chapter.craftBrief.sceneBeats.participants}}',
              locations: '{{steps.resolve_chapter.output.chapter.craftBrief.sceneBeats.location}}',
            },
          },
        ],
      },
    ],
    preconditions: ['context.projectId is supplied by runtime', 'chapterId or chapterNo resolves to a Chapter in the current project'],
    postconditions: ['Returns verified and planned state separately', 'Does not return future chapter facts', 'Does not write or invalidate caches'],
    failureHints: [
      { code: 'MISSING_CHAPTER_TARGET', meaning: 'Neither chapterId nor chapterNo resolves to a current-project chapter.', suggestedRepair: 'Run resolve_chapter or provide structured chapterNo.' },
      { code: 'EMPTY_STRUCTURED_SELECTORS', meaning: 'No structured participants/locations/items/rules were supplied.', suggestedRepair: 'Use craftBrief.sceneBeats, microBeats, or SceneCards rather than natural-language guessing.' },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
    idPolicy: {
      forbiddenToInvent: ['projectId', 'chapterId', 'foreshadowId'],
      allowedSources: ['projectId from ToolContext only', 'chapterId from resolve_chapter/current chapter', 'chapterNo from structured input', 'participants/locations/items/rules from structured planning fields', 'foreshadowIds from current-project SceneCards or planning assets'],
    },
  };

  constructor(private readonly stateSlice: StateSliceService) {}

  async run(args: CollectStateSliceToolInput, context: ToolContext): Promise<StateSliceOutput> {
    if (!args.chapterId && (args.chapterNo === undefined || args.chapterNo === null)) {
      throw new Error('collect_state_slice requires chapterId or structured chapterNo.');
    }
    return this.stateSlice.collect({
      projectId: context.projectId,
      agentRunId: context.agentRunId,
      chapterId: args.chapterId,
      chapterNo: args.chapterNo,
      participants: args.participants,
      locations: args.locations,
      items: args.items,
      rules: args.rules,
      foreshadowIds: args.foreshadowIds,
    }, 'collect_state_slice');
  }
}
