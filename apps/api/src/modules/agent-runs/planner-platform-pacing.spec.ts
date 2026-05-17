import assert from 'node:assert/strict';
import { PLATFORM_PLANNING_PROFILE_PLANNER_GUIDANCE } from './planner-graph/supervisors/outline-supervisor';
import { PLATFORM_PLANNING_PROFILE_KEYS } from '../agent-tools/tools/platform-planning-profiles';

const guidanceText = PLATFORM_PLANNING_PROFILE_PLANNER_GUIDANCE.join('\n');

assert.match(guidanceText, /platformPlanningProfileKey/);
for (const key of PLATFORM_PLANNING_PROFILE_KEYS) {
  assert.match(guidanceText, new RegExp(key));
}
assert.match(guidanceText, /fanqie_like/);
assert.match(guidanceText, /qidian_like/);
assert.match(guidanceText, /jinjiang_like/);
assert.match(guidanceText, /zhihu_story_like/);
assert.match(guidanceText, /Do not invent backend keyword parsing/);

console.log('planner platform pacing guidance: ok');
