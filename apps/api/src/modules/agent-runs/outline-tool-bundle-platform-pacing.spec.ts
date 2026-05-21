import assert from 'node:assert/strict';
import { outlineToolBundles } from './planner-graph/tool-bundles/outline.tool-bundle';

const chapterBundle = outlineToolBundles.find((bundle) => bundle.name === 'outline.chapter');
assert.ok(chapterBundle, 'outline.chapter bundle exists');

const chapterGuidance = chapterBundle.plannerGuidance.join('\n');
const deniedToolNames = chapterBundle.deniedToolNames ?? [];
const optionalToolNames = chapterBundle.optionalToolNames ?? [];
assert.match(chapterGuidance, /platformPlanningProfileKey/);
assert.match(chapterGuidance, /every generate_chapter_outline_preview step/);
assert.match(chapterGuidance, /Never switch to segment_chapter_outline_batches/);
assert.ok(optionalToolNames.includes('select_story_materials'));
assert.match(chapterGuidance, /context\.session\.selectedStoryMaterialIds/);
assert.match(chapterGuidance, /selectedMaterials as storyMaterialCandidates/);
assert.match(chapterGuidance, /sourceTrace as storyMaterialSourceTrace/);
assert.match(deniedToolNames.join('\n'), /segment_chapter_outline_batches/);
assert.match(deniedToolNames.join('\n'), /generate_chapter_outline_batch_preview/);
assert.match(deniedToolNames.join('\n'), /merge_chapter_outline_batch_previews/);

console.log('outline tool bundle platform pacing: ok');
