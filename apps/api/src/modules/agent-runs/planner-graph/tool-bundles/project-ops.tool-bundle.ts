import type { ToolBundleDefinition } from './tool-bundle.types';

export const projectOpsToolBundles: ToolBundleDefinition[] = [
  {
    name: 'project_ops.character_enrichment',
    domain: 'project_ops',
    intents: ['character_enrichment', 'character_profile_enrichment', 'character_asset_enrichment'],
    strictToolNames: [
      'inspect_project_context',
      'collect_task_context',
      'generate_character_enrichment_preview',
      'validate_character_enrichment_preview',
      'persist_character_enrichment',
    ],
    optionalToolNames: ['resolve_character'],
    deniedToolNames: [
      'write_chapter',
      'write_chapter_series',
      'rewrite_chapter',
      'polish_chapter',
      'persist_outline',
      'persist_project_assets',
      'persist_volume_character_candidates',
    ],
    plannerGuidance: [
      'Use this bundle when the user wants to enrich existing official Character rows, especially thin profiles from guided setup or import.',
      'Do not create new characters from this bundle. Generate a preview, validate it, then persist only after explicit approval.',
      'The LLM writes all creative profile content. Backend validation only checks real IDs, allowed fields, reusable profile completeness, sourceTrace, and approval boundaries.',
      'Do not route character enrichment through import tools, outline persistence, or chapter prose tools.',
    ],
  },
];
