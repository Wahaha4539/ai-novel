import assert from 'node:assert/strict';
import type { BaseTool, ToolContext } from '../base-tool';
import { ToolRegistryService } from '../tool-registry.service';
import type { AgentPlanSpec } from '../../agent-runs/agent-planner.service';
import { PlanValidatorService } from '../../agent-runs/planner-graph/plan-validator.service';
import type { SelectedToolBundle } from '../../agent-runs/planner-graph/planner-graph.state';
import type { ToolBundleDefinition } from '../../agent-runs/planner-graph/tool-bundles';
import { outlineToolBundles } from '../../agent-runs/planner-graph/tool-bundles/outline.tool-bundle';
import { writingToolBundles } from '../../agent-runs/planner-graph/tool-bundles/writing.tool-bundle';
import type { PlotMechanismCandidate, PlotMechanismSummary } from '../../plot-mechanisms/plot-mechanisms.service';
import { SelectPlotMechanismsTool } from './select-plot-mechanisms.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function context(projectId = 'project-a'): ToolContext {
  return {
    agentRunId: 'run-select-plot-mechanisms',
    projectId,
    mode: 'plan',
    approved: false,
    outputs: {},
    policy: {},
  };
}

function candidate(overrides: Partial<PlotMechanismCandidate> = {}): PlotMechanismCandidate {
  return {
    id: 'plot_mystery:MYS001',
    patternType: 'plot_mystery',
    name: 'Fair clue reversal',
    applicableScenes: ['chapter-middle', 'clue'],
    structure: {
      premise: 'A visible clue changes meaning after pressure rises.',
      trigger: 'A witness statement contradicts the first reading.',
      payoff: 'The clue creates the next immediate pursuit.',
    },
    pacingAdvice: { intensity: 3, bestPosition: ['middle'] },
    emotionalAdvice: { targetMood: ['suspense'], tonalRisk: 'Do not hide required facts unfairly.' },
    conflictAdvice: { avoid: ['withheld clue'], pressureSource: 'conflicting testimony' },
    sourceTrace: { sourceType: 'built_in_seed', sourceId: 'plot_mystery:MYS001', scope: 'global' },
    ...overrides,
  };
}

function summary(overrides: Partial<PlotMechanismSummary> = {}): PlotMechanismSummary {
  return {
    id: 'plot_mystery:MYS001',
    patternType: 'plot_mystery',
    name: 'Fair clue reversal',
    applicableScenes: ['chapter-middle', 'clue'],
    overview: {
      premise: 'A visible clue changes meaning after pressure rises.',
      trigger: 'A witness statement contradicts the first reading.',
      payoff: 'The clue creates the next immediate pursuit.',
    },
    fitHints: {
      bestPosition: ['middle'],
      intensity: 3,
      targetMood: ['suspense'],
      avoid: ['withheld clue'],
    },
    sourceTrace: { sourceType: 'built_in_seed', sourceId: 'plot_mystery:MYS001', scope: 'global' },
    ...overrides,
  };
}

function createToolHarness(input: {
  summaries?: PlotMechanismSummary[];
  candidates?: PlotMechanismCandidate[];
  categoryResponse?: unknown;
  idResponse?: unknown;
  llmReject?: Error;
} = {}) {
  const llmCalls: Array<{ schemaName?: string; prompt: string }> = [];
  const summaryCalls: unknown[] = [];
  const detailCalls: unknown[] = [];
  const llm = {
    async chatJson(messages: Array<{ role: string; content: string }>, options: Record<string, any>) {
      llmCalls.push({ schemaName: options.jsonSchema?.name, prompt: messages[1]?.content ?? '' });
      if (input.llmReject) throw input.llmReject;
      if (options.jsonSchema?.name === 'plot_mechanism_category_selection') {
        return {
          data: input.categoryResponse ?? { requestedCategories: ['plot_mystery'], categoryRationale: ['The chapter asks for suspense.'] },
          result: { model: 'mock-category', usage: { total_tokens: 20 } },
        };
      }
      if (options.jsonSchema?.name === 'plot_mechanism_id_selection') {
        return {
          data: input.idResponse ?? { selectedIds: ['plot_mystery:MYS001'], selectionRationale: ['The clue reversal fits the chapter conflict.'], riskNotes: ['Avoid pasting the mechanism text.'] },
          result: { model: 'mock-id', usage: { total_tokens: 30 } },
        };
      }
      throw new Error(`Unexpected schema: ${options.jsonSchema?.name}`);
    },
  };
  const service = {
    async listActiveSummaries(args: unknown) {
      summaryCalls.push(args);
      const summaries = input.summaries ?? [summary()];
      return {
        summaries,
        diagnostics: { totalActive: summaries.length, returned: summaries.length, capped: false },
      };
    },
    async getActiveCandidatesByIds(args: { ids?: string[] }) {
      detailCalls.push(args);
      const candidates = input.candidates ?? [candidate()];
      const byId = new Map(candidates.map((item) => [item.id, item]));
      return {
        candidates: (args.ids ?? []).map((id) => byId.get(id)).filter(Boolean),
        diagnostics: { requested: args.ids?.length ?? 0, returned: args.ids?.length ?? 0 },
      };
    },
  };
  return {
    tool: new SelectPlotMechanismsTool(llm as never, service as never),
    llmCalls,
    summaryCalls,
    detailCalls,
  };
}

function stubTool(name: string): BaseTool {
  return {
    name,
    description: `${name} stub`,
    allowedModes: ['plan', 'act'],
    riskLevel: 'low',
    requiresApproval: false,
    sideEffects: [],
    manifest: {
      name,
      displayName: name,
      description: `${name} stub`,
      whenToUse: [],
      whenNotToUse: [],
      allowedModes: ['plan', 'act'],
      riskLevel: 'low',
      requiresApproval: false,
      sideEffects: [],
    },
    async run() {
      return {};
    },
  };
}

function createRegistryWithSelectTool(): ToolRegistryService {
  const constructorToolNames = [
    'echo_report',
    'resolve_chapter',
    'resolve_character',
    'character_consistency_check',
    'plot_consistency_check',
    'collect_chapter_context',
    'collect_state_slice',
    'collect_task_context',
    'generate_continuity_preview',
    'validate_continuity_changes',
    'persist_continuity_changes',
    'generate_timeline_preview',
    'align_chapter_timeline_preview',
    'validate_timeline_preview',
    'persist_timeline_events',
    'write_chapter',
    'rewrite_chapter',
    'write_chapter_series',
    'postprocess_chapter',
    'polish_chapter',
    'fact_validation',
    'auto_repair_chapter',
    'ai_quality_review',
    'extract_chapter_facts',
    'rebuild_memory',
    'review_memory',
    'inspect_project_context',
    'generate_guided_step_preview',
    'validate_guided_step_preview',
    'persist_guided_step_result',
    'generate_volume_outline_preview',
    'generate_story_units_preview',
    'persist_story_units',
    'generate_outline_preview',
    'segment_chapter_outline_batches',
    'generate_chapter_outline_batch_preview',
    'merge_chapter_outline_batch_previews',
    'generate_chapter_outline_preview',
    'merge_chapter_outline_previews',
    'generate_worldbuilding_preview',
    'generate_story_bible_preview',
    'generate_power_system_preview',
    'generate_prop_system_preview',
    'validate_outline',
    'validate_worldbuilding',
    'validate_story_bible',
    'validate_power_system_preview',
    'validate_prop_system_preview',
    'persist_worldbuilding',
    'persist_story_bible',
    'persist_outline',
    'persist_volume_outline',
    'persist_volume_character_candidates',
    'select_plot_mechanisms',
    'select_story_materials',
    'generate_chapter_craft_brief_preview',
    'validate_chapter_craft_brief',
    'persist_chapter_craft_brief',
    'generate_chapter_microbeat_preview',
    'validate_chapter_microbeats',
    'persist_chapter_microbeats',
    'generate_character_enrichment_preview',
    'validate_character_enrichment_preview',
    'persist_character_enrichment',
    'revise_chapter_passage_preview',
    'apply_chapter_passage_revision',
    'list_scene_cards',
    'generate_scene_cards_preview',
    'validate_scene_cards',
    'persist_scene_cards',
    'update_scene_card',
    'score_chapter_craft_brief',
    'read_source_document',
    'analyze_source_text',
    'generate_deconstruction_note_preview',
    'validate_deconstruction_note',
    'persist_deconstruction_note',
    'generate_story_material_preview',
    'validate_story_material',
    'persist_story_material',
    'build_import_brief',
    'build_import_preview',
    'generate_import_project_profile_preview',
    'generate_import_characters_preview',
    'generate_import_worldbuilding_preview',
    'generate_import_writing_rules_preview',
    'merge_import_previews',
    'cross_target_consistency_check',
    'validate_imported_assets',
    'persist_project_assets',
    'generate_project_asset_update_preview',
    'validate_project_asset_update',
    'persist_project_asset_update',
    'report_result',
  ];
  const registry = new (ToolRegistryService as any)(...constructorToolNames.map(stubTool)) as ToolRegistryService;
  registry.onModuleInit();
  return registry;
}

function selectedBundle(definition: ToolBundleDefinition): SelectedToolBundle {
  return {
    bundleName: definition.name,
    strictToolNames: definition.strictToolNames,
    optionalToolNames: definition.optionalToolNames ?? [],
    deniedToolNames: definition.deniedToolNames,
    selectionReason: 'test bundle',
  };
}

function basePlan(steps: AgentPlanSpec['steps']): AgentPlanSpec {
  return {
    taskType: 'test',
    summary: 'test plan',
    assumptions: [],
    risks: [],
    requiredApprovals: [],
    steps,
  };
}

test('select_plot_mechanisms asks LLM for categories, then summaries, then selected detail ids', async () => {
  const harness = createToolHarness();

  const result = await harness.tool.run({ instruction: 'Make chapter 12 more suspenseful and less watery.', chapterNo: 12, limit: 3 }, context());

  assert.deepEqual(harness.llmCalls.map((call) => call.schemaName), ['plot_mechanism_category_selection', 'plot_mechanism_id_selection']);
  assert.deepEqual(harness.summaryCalls, [{
    projectId: 'project-a',
    requestedCategories: ['plot_mystery'],
    limitPerCategory: 50,
    maxTotal: 150,
  }]);
  assert.deepEqual(harness.detailCalls, [{ projectId: 'project-a', ids: ['plot_mystery:MYS001'], limit: 3 }]);
  assert.equal(result.candidates.length, 1);
  assert.deepEqual(result.selectedCategories, ['plot_mystery']);
  assert.equal(result.diagnostics.summaryCandidateCount, 1);
  assert.deepEqual(result.sourceTrace, [{ sourceType: 'built_in_seed', sourceId: 'plot_mystery:MYS001', scope: 'global' }]);
});

test('select_plot_mechanisms skips category LLM only when categories are explicit', async () => {
  const harness = createToolHarness();

  const result = await harness.tool.run({ requestedCategories: ['plot_burning'], chapterNo: 5, limit: 2 }, context('project-b'));

  assert.deepEqual(harness.llmCalls.map((call) => call.schemaName), ['plot_mechanism_id_selection']);
  assert.deepEqual(harness.summaryCalls, [{
    projectId: 'project-b',
    requestedCategories: ['plot_burning'],
    limitPerCategory: 50,
    maxTotal: 150,
  }]);
  assert.equal(result.diagnostics.categorySelectionSource, 'explicit');
  assert.deepEqual(harness.tool.sideEffects, []);
  assert.equal(harness.tool.requiresApproval, false);
});

test('select_plot_mechanisms rejects invalid LLM categories instead of falling back', async () => {
  const harness = createToolHarness({
    categoryResponse: { requestedCategories: ['plot_unknown'], categoryRationale: ['bad'] },
  });

  await assert.rejects(
    () => harness.tool.run({ instruction: 'Add suspense.' }, context()),
    /unsupported plot mechanism patternType: plot_unknown/,
  );
  assert.deepEqual(harness.summaryCalls, []);
  assert.deepEqual(harness.detailCalls, []);
});

test('select_plot_mechanisms rejects selected ids outside the built-in summaries', async () => {
  const harness = createToolHarness({
    summaries: [summary({ id: 'plot_mystery:MYS001' })],
    idResponse: { selectedIds: ['missing-id'], selectionRationale: ['bad'], riskNotes: [] },
  });

  await assert.rejects(
    () => harness.tool.run({ instruction: 'Add suspense.' }, context()),
    /outside the built-in summary list: missing-id/,
  );
  assert.deepEqual(harness.detailCalls, []);
});

test('select_plot_mechanisms propagates LLM failures and does not choose deterministic fallback ids', async () => {
  const harness = createToolHarness({ llmReject: new Error('LLM timeout') });

  await assert.rejects(
    () => harness.tool.run({ targetMood: ['suspense'], chapterObjective: 'make it tense' }, context()),
    /LLM timeout/,
  );
  assert.deepEqual(harness.summaryCalls, []);
  assert.deepEqual(harness.detailCalls, []);
});

test('select_plot_mechanisms returns empty candidates when LLM selects no fitting ids', async () => {
  const harness = createToolHarness({
    idResponse: { selectedIds: [], selectionRationale: ['No mechanism fits this quiet bridge chapter.'], riskNotes: ['Use no mechanism.'] },
  });

  const result = await harness.tool.run({ instruction: 'Keep this chapter quiet.' }, context());

  assert.equal(result.candidates.length, 0);
  assert.deepEqual(result.sourceTrace, []);
  assert.equal(result.diagnostics.returned, 0);
  assert.deepEqual(harness.detailCalls, []);
});

test('tool registry exposes the select_plot_mechanisms manifest', () => {
  const registry = createRegistryWithSelectTool();

  const tool = registry.get('select_plot_mechanisms');
  const manifest = registry.listManifestsForPlanner(['select_plot_mechanisms'])[0];

  assert.equal(tool?.name, 'select_plot_mechanisms');
  assert.equal(manifest.name, 'select_plot_mechanisms');
  assert.equal(manifest.requiresApproval, false);
  assert.deepEqual(manifest.sideEffects, []);
});

test('outline bundle can plan select_plot_mechanisms before chapter outline preview', () => {
  const definition = outlineToolBundles.find((bundle) => bundle.name === 'outline.chapter');
  assert.ok(definition);
  assert.ok(definition.optionalToolNames?.includes('select_plot_mechanisms'));
  assert.match(definition.plannerGuidance.join('\n'), /plotMechanismCandidates="\{\{steps\.<select>\.output\.candidates\}\}"/);

  const plan = basePlan([
    { stepNo: 1, name: 'Inspect context', tool: 'inspect_project_context', mode: 'act', requiresApproval: false, args: {} },
    { stepNo: 2, name: 'Select mechanisms', tool: 'select_plot_mechanisms', mode: 'act', requiresApproval: false, args: { chapterNo: 1, instruction: '{{context.userMessage}}', limit: 3 } },
    { stepNo: 3, name: 'Generate chapter outline', tool: 'generate_chapter_outline_preview', mode: 'act', requiresApproval: false, args: { chapterNo: 1, chapterCount: 1, volumeNo: 1, context: '{{steps.1.output}}', instruction: '{{context.userMessage}}', plotMechanismCandidates: '{{steps.2.output.candidates}}' } },
    { stepNo: 4, name: 'Merge outlines', tool: 'merge_chapter_outline_previews', mode: 'act', requiresApproval: false, args: { chapterCount: 1, previews: ['{{steps.3.output}}'] } },
    { stepNo: 5, name: 'Persist outline', tool: 'persist_outline', mode: 'act', requiresApproval: true, args: { preview: '{{steps.4.output}}' } },
  ]);

  assert.doesNotThrow(() => new PlanValidatorService().validate({ plan, selectedBundle: selectedBundle(definition) }));
});

test('craftBrief bundle can plan select_plot_mechanisms before craftBrief preview', () => {
  const definition = outlineToolBundles.find((bundle) => bundle.name === 'outline.craft_brief');
  assert.ok(definition);
  assert.ok(definition.optionalToolNames?.includes('select_plot_mechanisms'));
  assert.match(definition.plannerGuidance.join('\n'), /select_plot_mechanisms before generate_chapter_craft_brief_preview/);

  const plan = basePlan([
    { stepNo: 1, name: 'Resolve chapter', tool: 'resolve_chapter', mode: 'act', requiresApproval: false, args: { chapterNo: 3 } },
    { stepNo: 2, name: 'Collect chapter context', tool: 'collect_chapter_context', mode: 'act', requiresApproval: false, args: { chapter: '{{steps.1.output}}' } },
    { stepNo: 3, name: 'Select mechanisms', tool: 'select_plot_mechanisms', mode: 'act', requiresApproval: false, args: { chapterNo: 3, instruction: '{{context.userMessage}}', limit: 3 } },
    { stepNo: 4, name: 'Generate craft brief', tool: 'generate_chapter_craft_brief_preview', mode: 'act', requiresApproval: false, args: { context: '{{steps.2.output}}', instruction: '{{context.userMessage}}' } },
    { stepNo: 5, name: 'Validate craft brief', tool: 'validate_chapter_craft_brief', mode: 'act', requiresApproval: false, args: { preview: '{{steps.4.output}}' } },
    { stepNo: 6, name: 'Persist craft brief', tool: 'persist_chapter_craft_brief', mode: 'act', requiresApproval: true, args: { preview: '{{steps.4.output}}' } },
  ]);

  assert.doesNotThrow(() => new PlanValidatorService().validate({ plan, selectedBundle: selectedBundle(definition) }));
});

test('writing bundle rejects select_plot_mechanisms for prose writing tasks', () => {
  const definition = writingToolBundles.find((bundle) => bundle.name === 'writing.chapter');
  assert.ok(definition);
  assert.ok(definition.deniedToolNames?.includes('select_plot_mechanisms'));

  const plan = basePlan([
    { stepNo: 1, name: 'Resolve chapter', tool: 'resolve_chapter', mode: 'act', requiresApproval: false, args: { chapterNo: 3 } },
    { stepNo: 2, name: 'Select mechanisms', tool: 'select_plot_mechanisms', mode: 'act', requiresApproval: false, args: { chapterNo: 3 } },
    { stepNo: 3, name: 'Write chapter', tool: 'write_chapter', mode: 'act', requiresApproval: true, args: { chapter: '{{steps.1.output}}' } },
  ]);

  assert.throws(
    () => new PlanValidatorService().validate({ plan, selectedBundle: selectedBundle(definition) }),
    /bundle-outside tools/,
  );
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
