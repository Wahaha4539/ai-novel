import assert from 'node:assert/strict';
import { BUILTIN_SKILLS } from '../agent-skills/builtin-skills';
import type { BaseTool } from '../agent-tools/base-tool';
import { ToolRegistryService } from '../agent-tools/tool-registry.service';
import { ToolBundleRegistry } from './planner-graph/tool-bundles';
import { projectOpsToolBundles } from './planner-graph/tool-bundles/project-ops.tool-bundle';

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

const toolNames = [
  'inspect_project_context',
  'collect_task_context',
  'generate_character_enrichment_preview',
  'validate_character_enrichment_preview',
  'persist_character_enrichment',
  'resolve_character',
];

const bundle = projectOpsToolBundles.find((item) => item.name === 'project_ops.character_enrichment');
assert.ok(bundle, 'project_ops.character_enrichment bundle exists');
assert.deepEqual(bundle.strictToolNames, [
  'inspect_project_context',
  'collect_task_context',
  'generate_character_enrichment_preview',
  'validate_character_enrichment_preview',
  'persist_character_enrichment',
]);
assert.ok(bundle.optionalToolNames?.includes('resolve_character'));
assert.ok(bundle.deniedToolNames?.includes('write_chapter'));
assert.ok(bundle.deniedToolNames?.includes('persist_project_assets'));
assert.ok(bundle.deniedToolNames?.includes('persist_volume_character_candidates'));
assert.match(bundle.plannerGuidance.join('\n'), /existing official Character rows/);

const bundleRegistry = new ToolBundleRegistry({
  list: () => toolNames.map(stubTool),
  listManifestsForPlanner: (names?: string[]) => (names ?? toolNames).map(stubTool).map((tool) => tool.manifest!),
} as unknown as ToolRegistryService);
const selected = bundleRegistry.resolveBundle('project_ops.character_enrichment');
assert.deepEqual(selected.strictToolNames, bundle.strictToolNames);

const routeSelected = bundleRegistry.resolveForRoute({ domain: 'project_ops', intent: 'character_enrichment' });
assert.equal(routeSelected.bundleName, 'project_ops.character_enrichment');

const builtinSkill = BUILTIN_SKILLS.find((skill) => skill.name === 'creative-agent-mvp');
assert.ok(builtinSkill?.taskTypes.includes('character_enrichment'));
assert.ok(builtinSkill?.defaultTools.includes('generate_character_enrichment_preview'));
assert.ok(builtinSkill?.defaultTools.includes('validate_character_enrichment_preview'));
assert.ok(builtinSkill?.defaultTools.includes('persist_character_enrichment'));

console.log('character enrichment tool bundle: ok');
