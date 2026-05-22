import type { ToolBundleDefinition } from './tool-bundle.types';

export const mdsmToolBundles: ToolBundleDefinition[] = [
  {
    name: 'mdsm.story_material',
    domain: 'story_material',
    intents: ['story_material_development', 'deconstruction_note', 'story_material_preview'],
    strictToolNames: [
      'generate_deconstruction_note_preview',
      'validate_deconstruction_note',
      'persist_deconstruction_note',
      'generate_story_material_preview',
      'validate_story_material',
      'persist_story_material',
    ],
    optionalToolNames: ['read_source_document', 'analyze_source_text', 'inspect_project_context'],
    deniedToolNames: ['write_chapter', 'rewrite_chapter', 'write_chapter_series', 'persist_outline', 'persist_volume_outline'],
    plannerGuidance: [
      'Use this bundle when the user wants to turn pasted text, deconstruction notes, or reading notes into reusable abstract StoryMaterial assets.',
      'If context.session.selectedDeconstructionNoteId exists, generate StoryMaterial from deconstructionNoteIds=["{{context.session.selectedDeconstructionNoteId}}"].',
      'If context.attachments.0 exists, first read_source_document with attachment="{{context.attachments.0}", then pass sourceDocument="{{steps.read_source_document.output}}" to generate_deconstruction_note_preview.',
      'If only selectedText is available, first generate_deconstruction_note_preview with sourceText="{{context.session.selectedText}}". In both raw-input cases, run validate_deconstruction_note and approval-gated persist_deconstruction_note; then pass deconstructionNoteIds=["{{steps.persist_deconstruction_note.output.persistedNotes.0.id}}"] into generate_story_material_preview.',
      'Do not use inline deconstructionNotes for a persistable StoryMaterial chain; persisted StoryMaterial.sourceNoteIds must point to existing project DeconstructionNote rows.',
      'StoryMaterial generation must be followed by validate_story_material and approval-gated persist_story_material when the user wants it saved.',
      'Keep persisted StoryMaterial abstract and reusable. Semantic abstraction/proximity concerns stay in LLM rubric outputs; backend validation only checks structure, references, counts, and approval.',
    ],
  },
  {
    name: 'mdsm.chapter_microbeats',
    domain: 'story_material',
    intents: ['chapter_microbeats', 'microbeat_tree'],
    strictToolNames: [
      'resolve_chapter',
      'collect_chapter_context',
      'generate_chapter_microbeat_preview',
      'validate_chapter_microbeats',
      'persist_chapter_microbeats',
    ],
    optionalToolNames: ['select_story_materials', 'collect_state_slice'],
    deniedToolNames: ['write_chapter', 'rewrite_chapter', 'write_chapter_series', 'persist_outline', 'generate_deconstruction_note_preview', 'persist_story_material'],
    plannerGuidance: [
      'Use this bundle when the user wants to refine an existing Chapter.craftBrief into microBeats or save microBeats after approval.',
      'Resolve the target chapter unless context.session.currentChapterId is already explicit, then collect chapter context focused on craftBrief, sceneCards, and story materials.',
      'generate_chapter_microbeat_preview must receive a real craftBrief from collect_chapter_context.output.chapter.craftBrief or another structured previous step; do not invent missing craftBrief content.',
      'When selected StoryMaterial ids are present, use select_story_materials first and pass selectedMaterials into generate_chapter_microbeat_preview.storyMaterialCandidates so the preview can return materialRefs.',
      'validate_chapter_microbeats must run before approval-gated persist_chapter_microbeats.',
      'This bundle plans execution beats only. It must not write chapter prose.',
    ],
  },
];
