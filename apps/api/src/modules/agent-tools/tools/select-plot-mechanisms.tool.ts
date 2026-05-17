import { Injectable } from '@nestjs/common';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import { PlotMechanismsService, type PlotMechanismCandidate } from '../../plot-mechanisms/plot-mechanisms.service';

interface SelectPlotMechanismsInput {
  requestedCategories?: string[] | string;
  limit?: number;
  volumeNo?: number;
  chapterNo?: number;
  chapterObjective?: string;
  chapterConflict?: string;
  targetMood?: string[];
  progressTypes?: string[];
}

interface SelectPlotMechanismsOutput {
  candidates: PlotMechanismCandidate[];
  selectionRationale: string[];
  riskNotes: string[];
  sourceTrace: PlotMechanismCandidate['sourceTrace'][];
  diagnostics: {
    totalActive: number;
    returned: number;
    capped: boolean;
  };
}

@Injectable()
export class SelectPlotMechanismsTool implements BaseTool<SelectPlotMechanismsInput, SelectPlotMechanismsOutput> {
  name = 'select_plot_mechanisms';
  description = 'Read-only selection of active plot mechanism candidates for chapter outline or Chapter.craftBrief planning. It does not write database records or prose.';
  inputSchema = {
    type: 'object' as const,
    properties: {
      requestedCategories: {
        type: ['array', 'string'] as const,
        items: { type: 'string' as const },
      },
      limit: { type: 'number' as const },
      volumeNo: { type: 'number' as const },
      chapterNo: { type: 'number' as const },
      chapterObjective: { type: 'string' as const },
      chapterConflict: { type: 'string' as const },
      targetMood: { type: 'array' as const, items: { type: 'string' as const } },
      progressTypes: { type: 'array' as const, items: { type: 'string' as const } },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['candidates', 'selectionRationale', 'riskNotes', 'sourceTrace', 'diagnostics'],
    properties: {
      candidates: { type: 'array' as const, items: { type: 'object' as const } },
      selectionRationale: { type: 'array' as const, items: { type: 'string' as const } },
      riskNotes: { type: 'array' as const, items: { type: 'string' as const } },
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
    displayName: 'Select plot mechanisms',
    description: 'Read active ChapterPattern plot mechanism candidates for the current project and return candidates, structured rationale, risk notes, and sourceTrace. Semantic fit belongs to downstream LLM generation or quality review.',
    whenToUse: [
      'Use before chapter outline or Chapter.craftBrief generation when the user asks for less watery plotting, comedy, suspense, burning points, satisfying beats, or plot-library bridges.',
      'Use when the planner needs read-only plot mechanism candidates before generating or rewriting planning assets.',
    ],
    whenNotToUse: [
      'Use write_chapter or write_chapter_series when the user asks to write prose.',
      'Use the SceneCard tool chain when the user asks to split or edit scene cards.',
      'Do not use this tool to persist plot mechanisms, create ChapterPattern rows, or import seeds.',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      requestedCategories: { source: 'user_message', description: 'Optional explicit plot mechanism patternTypes such as plot_mystery or plot_burning. Do not guess complex creative semantics by keywords.' },
      limit: { source: 'user_message', description: 'Optional return count. The service caps it at 12.' },
      chapterNo: { source: 'user_message', description: 'Optional target chapter number, used only as output context for later steps.' },
      chapterObjective: { source: 'previous_step', description: 'Optional chapter objective context. This read-only tool does not perform semantic gatekeeping.' },
    },
    examples: [
      {
        user: 'Help chapter 12 add suspense and burning points; make the plot less watery.',
        plan: [
          { tool: 'inspect_project_context', args: { focus: ['outline', 'volumes', 'chapters', 'characters'] } },
          { tool: 'select_plot_mechanisms', args: { chapterNo: 12, requestedCategories: ['plot_mystery', 'plot_burning'], limit: 8 } },
          { tool: 'generate_chapter_outline_preview', args: { context: '{{steps.1.output}}', chapterNo: 12, instruction: '{{context.userMessage}}' } },
        ],
      },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
  };

  constructor(private readonly plotMechanismsService: PlotMechanismsService) {}

  async run(args: SelectPlotMechanismsInput, context: ToolContext): Promise<SelectPlotMechanismsOutput> {
    const result = await this.plotMechanismsService.selectCandidates({
      projectId: context.projectId,
      requestedCategories: args.requestedCategories,
      limit: args.limit,
    });

    return {
      candidates: result.candidates,
      selectionRationale: [
        'Returned active plot mechanism candidates scoped to the current project.',
        'Filtering is structural: projectId, status, whitelisted patternType, and limit. Semantic fit must be decided by the downstream LLM rubric.',
        ...(args.chapterNo ? [`Target chapter hint: ${args.chapterNo}.`] : []),
      ],
      riskNotes: [
        'Plot mechanisms are planning assets, not prose templates.',
        'Use at most 1-3 mechanisms in a chapter; if none fit, leave them unused and explain the risk in the generated outline.',
        'Do not use this tool as deterministic plot fallback after LLM failure.',
      ],
      sourceTrace: result.candidates.map((candidate) => candidate.sourceTrace),
      diagnostics: result.diagnostics,
    };
  }
}
