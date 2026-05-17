import assert from 'node:assert/strict';
import {
  buildChapterOutlineQualityReviewMessages,
  buildChapterOutlineQualityRubric,
} from './chapter-outline-quality-review';
import {
  PLATFORM_PLANNING_PROFILE_KEYS,
  getPlatformPlanningProfile,
} from './platform-planning-profiles';

type TestCase = { name: string; run: () => void };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

test('chapter outline quality rubric appends every built-in platform profile rubric', () => {
  for (const key of PLATFORM_PLANNING_PROFILE_KEYS) {
    const profile = getPlatformPlanningProfile(key);
    const rubric = buildChapterOutlineQualityRubric({ platformPlanningProfile: profile }).join('\n');

    assert.match(rubric, /Platform pacing/);
    assert.match(rubric, new RegExp(profile.key));
    for (const addition of profile.qualityRubricAdditions) {
      assert.ok(rubric.includes(addition), `${key} rubric should include: ${addition}`);
    }
  }
});

test('chapter outline quality messages include platform profile and no-keyword semantic instruction', () => {
  const profile = getPlatformPlanningProfile('feilu_like');
  const messages = buildChapterOutlineQualityReviewMessages({
    task: 'review',
    target: { volumeNo: 1, chapterNo: 1, chapterCount: 4 },
    output: { chapter: { chapterNo: 1 } },
    volumeSummary: { title: '第一卷' },
    storyUnitSlice: {},
    characterSourceWhitelist: {},
    platformPlanningProfile: profile,
    progressMessage: 'review',
    progressCurrent: 1,
    progressTotal: 1,
    usageStep: 'test',
  });

  const system = messages[0].content;
  const user = messages[1].content;

  assert.match(system, /Do not use keyword matching/);
  assert.match(user, /feilu_like/);
  assert.match(user, /高概念承诺/);
  assert.match(user, /Platform rubric/);
});

for (const item of tests) {
  item.run();
  console.log(`ok - ${item.name}`);
}
