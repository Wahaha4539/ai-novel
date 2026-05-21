import assert from 'node:assert/strict';
import { BUILTIN_SKILLS } from '../agent-skills/builtin-skills';
import type { BaseTool } from '../agent-tools/base-tool';
import { ToolRegistryService } from '../agent-tools/tool-registry.service';
import { ToolBundleRegistry } from './planner-graph/tool-bundles';
import { worldbuildingToolBundles } from './planner-graph/tool-bundles/worldbuilding.tool-bundle';

function stubTool(name: string): BaseTool {
  return {
    name,
    description: `${name} stub`,
    allowedModes: ['plan', 'act'],
    riskLevel: 'low',
    requiresApproval: name.startsWith('persist_'),
    sideEffects: name.startsWith('persist_') ? ['write'] : [],
    manifest: {
      name,
      displayName: name,
      description: `${name} stub`,
      whenToUse: [],
      whenNotToUse: [],
      allowedModes: ['plan', 'act'],
      riskLevel: 'low',
      requiresApproval: name.startsWith('persist_'),
      sideEffects: name.startsWith('persist_') ? ['write'] : [],
    },
    async run() {
      return {};
    },
  };
}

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

const bundle = worldbuildingToolBundles.find((item) => item.name === 'worldbuilding.prop_system');
assert.ok(bundle, 'worldbuilding.prop_system bundle exists');
assert.deepEqual(bundle.strictToolNames, [
  'inspect_project_context',
  'collect_task_context',
  'generate_prop_system_preview',
  'validate_prop_system_preview',
  'validate_story_bible',
  'persist_story_bible',
]);
assert.ok(bundle.deniedToolNames?.includes('write_chapter'));
assert.ok(bundle.deniedToolNames?.includes('write_chapter_series'));
assert.ok(bundle.deniedToolNames?.includes('rewrite_chapter'));
assert.ok(bundle.deniedToolNames?.includes('polish_chapter'));
assert.ok(bundle.deniedToolNames?.includes('persist_outline'));
assert.ok(bundle.deniedToolNames?.includes('persist_volume_outline'));
assert.match(bundle.plannerGuidance.join('\n'), /validate_prop_system_preview before validate_story_bible/);
assert.match(bundle.plannerGuidance.join('\n'), /persist_story_bible.*approval/);
assert.match(bundle.plannerGuidance.join('\n'), /30 total prop slots and 15 Story Bible item candidates/);

const bundleRegistry = new ToolBundleRegistry({
  list: () => constructorToolNames.map(stubTool),
} as unknown as ToolRegistryService);
const selected = bundleRegistry.resolveBundle('worldbuilding.prop_system');
assert.deepEqual(selected.strictToolNames, bundle.strictToolNames);

const routeSelected = bundleRegistry.resolveForRoute({ domain: 'worldbuilding', intent: 'prop_system_design' });
assert.equal(routeSelected.bundleName, 'worldbuilding.prop_system');

const builtinSkill = BUILTIN_SKILLS.find((skill) => skill.name === 'creative-agent-mvp');
assert.ok(builtinSkill?.taskTypes.includes('prop_system_design'));
assert.ok(builtinSkill?.defaultTools.includes('generate_prop_system_preview'));
assert.ok(builtinSkill?.defaultTools.includes('validate_prop_system_preview'));

console.log('prop system tool bundle: ok');
