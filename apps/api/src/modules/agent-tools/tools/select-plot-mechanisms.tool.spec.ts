import assert from 'node:assert/strict';
import type { BaseTool, ToolContext } from '../base-tool';
import { ToolRegistryService } from '../tool-registry.service';
import type { AgentPlanSpec } from '../../agent-runs/agent-planner.service';
import { PlanValidatorService } from '../../agent-runs/planner-graph/plan-validator.service';
import type { SelectedToolBundle } from '../../agent-runs/planner-graph/planner-graph.state';
import type { ToolBundleDefinition } from '../../agent-runs/planner-graph/tool-bundles';
import { outlineToolBundles } from '../../agent-runs/planner-graph/tool-bundles/outline.tool-bundle';
import { writingToolBundles } from '../../agent-runs/planner-graph/tool-bundles/writing.tool-bundle';
import type { PlotMechanismCandidate } from '../../plot-mechanisms/plot-mechanisms.service';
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
    id: 'pattern-1',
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
    sourceTrace: { sourceType: 'chapter_pattern', sourceId: 'pattern-1', projectId: 'project-a' },
    ...overrides,
  };
}

function createToolHarness(input: { candidates?: PlotMechanismCandidate[]; reject?: Error } = {}) {
  const calls: unknown[] = [];
  const writes: unknown[] = [];
  const service = {
    async selectCandidates(args: unknown) {
      calls.push(args);
      if (input.reject) throw input.reject;
      const candidates = input.candidates ?? [candidate()];
      return {
        candidates,
        diagnostics: { totalActive: candidates.length, returned: candidates.length, capped: false },
      };
    },
    async importSeeds(args: unknown) {
      writes.push(args);
      throw new Error('select_plot_mechanisms must not write plot mechanism rows');
    },
  };
  return {
    tool: new SelectPlotMechanismsTool(service as never),
    calls,
    writes,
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
    'validate_outline',
    'validate_worldbuilding',
    'validate_story_bible',
    'persist_worldbuilding',
    'persist_story_bible',
    'persist_outline',
    'persist_volume_outline',
    'persist_volume_character_candidates',
    'select_plot_mechanisms',
    'generate_chapter_craft_brief_preview',
    'validate_chapter_craft_brief',
    'persist_chapter_craft_brief',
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
    'build_import_brief',
    'build_import_preview',
    'generate_import_project_profile_preview',
    'generate_import_outline_preview',
    'generate_import_characters_preview',
    'generate_import_worldbuilding_preview',
    'generate_import_writing_rules_preview',
    'merge_import_previews',
    'cross_target_consistency_check',
    'validate_imported_assets',
    'persist_project_assets',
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

test('select_plot_mechanisms returns candidates, rationale, risk notes, and sourceTrace', async () => {
  const harness = createToolHarness({ candidates: [candidate()] });

  const result = await harness.tool.run({ requestedCategories: ['plot_mystery'], limit: 20, chapterNo: 12 }, context());

  assert.deepEqual(harness.calls, [{ projectId: 'project-a', requestedCategories: ['plot_mystery'], limit: 20 }]);
  assert.equal(result.candidates.length, 1);
  assert.deepEqual(result.sourceTrace, [{ sourceType: 'chapter_pattern', sourceId: 'pattern-1', projectId: 'project-a' }]);
  assert.match(result.selectionRationale.join('\n'), /current project/);
  assert.match(result.selectionRationale.join('\n'), /Target chapter hint: 12/);
  assert.match(result.riskNotes.join('\n'), /not prose templates/);
  assert.equal(result.diagnostics.returned, 1);
});

test('select_plot_mechanisms is read-only and does not infer categories from mood hints', async () => {
  const harness = createToolHarness({ candidates: [candidate()] });

  await harness.tool.run({ targetMood: ['funny'], progressTypes: ['relationship_shift'], chapterObjective: 'make it funnier' }, context('project-b'));

  assert.deepEqual(harness.calls, [{ projectId: 'project-b', requestedCategories: undefined, limit: undefined }]);
  assert.deepEqual(harness.writes, []);
  assert.deepEqual(harness.tool.sideEffects, []);
  assert.equal(harness.tool.requiresApproval, false);
});

test('select_plot_mechanisms propagates service validation failures', async () => {
  const harness = createToolHarness({ reject: new Error('Project not found: missing-project') });

  await assert.rejects(
    () => harness.tool.run({ requestedCategories: ['plot_mystery'] }, context('missing-project')),
    /Project not found/,
  );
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
  assert.match(definition.plannerGuidance.join('\n'), /select_plot_mechanisms before generate_chapter_outline_preview/);

  const plan = basePlan([
    { stepNo: 1, name: 'Inspect context', tool: 'inspect_project_context', mode: 'act', requiresApproval: false, args: {} },
    { stepNo: 2, name: 'Select mechanisms', tool: 'select_plot_mechanisms', mode: 'act', requiresApproval: false, args: { chapterNo: 1, limit: 8 } },
    { stepNo: 3, name: 'Generate chapter outline', tool: 'generate_chapter_outline_preview', mode: 'act', requiresApproval: false, args: { chapterNo: 1, chapterCount: 1, volumeNo: 1, context: '{{steps.1.output}}', instruction: '{{context.userMessage}}' } },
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
    { stepNo: 3, name: 'Select mechanisms', tool: 'select_plot_mechanisms', mode: 'act', requiresApproval: false, args: { chapterNo: 3, limit: 6 } },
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
