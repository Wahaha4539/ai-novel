import assert from 'node:assert/strict';
import type { BaseTool } from './base-tool';
import { ToolRegistryService } from './tool-registry.service';

function stubTool(name: string): BaseTool {
  const requiresApproval = name === 'persist_deconstruction_note' || name === 'persist_story_material' || name === 'persist_chapter_microbeats';
  return {
    name,
    description: `${name} stub`,
    allowedModes: ['plan', 'act'],
    riskLevel: 'low',
    requiresApproval,
    sideEffects: [],
    manifest: {
      name,
      displayName: name,
      description: `${name} stub`,
      whenToUse: [`Use ${name} in tests.`],
      whenNotToUse: [],
      allowedModes: ['plan', 'act'],
      riskLevel: 'low',
      requiresApproval,
      sideEffects: [],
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

const registry = new (ToolRegistryService as any)(...constructorToolNames.map(stubTool)) as ToolRegistryService;
registry.onModuleInit();

assert.equal(registry.get('generate_power_system_preview')?.name, 'generate_power_system_preview');
assert.equal(registry.get('validate_power_system_preview')?.name, 'validate_power_system_preview');
assert.equal(registry.get('generate_prop_system_preview')?.name, 'generate_prop_system_preview');
assert.equal(registry.get('validate_prop_system_preview')?.name, 'validate_prop_system_preview');
assert.equal(registry.get('generate_deconstruction_note_preview')?.name, 'generate_deconstruction_note_preview');
assert.equal(registry.get('validate_deconstruction_note')?.name, 'validate_deconstruction_note');
assert.equal(registry.get('persist_deconstruction_note')?.name, 'persist_deconstruction_note');
assert.equal(registry.get('generate_story_material_preview')?.name, 'generate_story_material_preview');
assert.equal(registry.get('validate_story_material')?.name, 'validate_story_material');
assert.equal(registry.get('persist_story_material')?.name, 'persist_story_material');
assert.equal(registry.get('select_story_materials')?.name, 'select_story_materials');
assert.equal(registry.get('generate_chapter_microbeat_preview')?.name, 'generate_chapter_microbeat_preview');
assert.equal(registry.get('validate_chapter_microbeats')?.name, 'validate_chapter_microbeats');
assert.equal(registry.get('persist_chapter_microbeats')?.name, 'persist_chapter_microbeats');
assert.equal(registry.get('collect_state_slice')?.name, 'collect_state_slice');

const manifests = registry.listManifestsForPlanner(['generate_power_system_preview', 'validate_power_system_preview', 'generate_prop_system_preview', 'validate_prop_system_preview', 'generate_deconstruction_note_preview', 'validate_deconstruction_note', 'persist_deconstruction_note', 'generate_story_material_preview', 'validate_story_material', 'persist_story_material', 'select_story_materials', 'generate_chapter_microbeat_preview', 'validate_chapter_microbeats', 'persist_chapter_microbeats', 'collect_state_slice']);
assert.deepEqual(manifests.map((manifest) => manifest.name), ['generate_power_system_preview', 'validate_power_system_preview', 'generate_prop_system_preview', 'validate_prop_system_preview', 'generate_deconstruction_note_preview', 'validate_deconstruction_note', 'persist_deconstruction_note', 'generate_story_material_preview', 'validate_story_material', 'persist_story_material', 'select_story_materials', 'generate_chapter_microbeat_preview', 'validate_chapter_microbeats', 'persist_chapter_microbeats', 'collect_state_slice']);
assert.equal(manifests[0].requiresApproval, false);
assert.equal(manifests[1].requiresApproval, false);
assert.equal(manifests[2].requiresApproval, false);
assert.equal(manifests[3].requiresApproval, false);
assert.equal(manifests[4].requiresApproval, false);
assert.equal(manifests[5].requiresApproval, false);
assert.equal(manifests[6].requiresApproval, true);
assert.equal(manifests[7].requiresApproval, false);
assert.equal(manifests[8].requiresApproval, false);
assert.equal(manifests[9].requiresApproval, true);
assert.equal(manifests[10].requiresApproval, false);
assert.equal(manifests[11].requiresApproval, false);
assert.equal(manifests[12].requiresApproval, false);
assert.equal(manifests[13].requiresApproval, true);
assert.equal(manifests[14].requiresApproval, false);

console.log('power system tool registry: ok');
