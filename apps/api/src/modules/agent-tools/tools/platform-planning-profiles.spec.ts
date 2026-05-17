import assert from 'node:assert/strict';
import {
  PLATFORM_PLANNING_PROFILE_KEYS,
  SCORING_PROFILE_BY_PLANNING_PROFILE,
  getPlatformPlanningProfile,
  isPlatformPlanningProfileKey,
  resolvePlatformPlanningProfile,
  resolveToolPlatformPlanningProfile,
  validateCreativeProfilePlatformPlanningConfig,
} from './platform-planning-profiles';
import { PLATFORM_PROFILE_KEYS, isPlatformProfileKey } from '../../scoring/scoring-contracts';

type TestCase = { name: string; run: () => void };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

test('all platform planning profile keys return complete profiles', () => {
  for (const key of PLATFORM_PLANNING_PROFILE_KEYS) {
    const profile = getPlatformPlanningProfile(key);

    assert.equal(profile.key, key);
    assert.ok(profile.name.trim(), `${key} name`);
    assert.ok(profile.version.trim(), `${key} version`);
    assert.ok(profile.disclaimer.includes('项目内部创作画像'), `${key} disclaimer`);
    assert.ok(profile.marketPositioning.trim(), `${key} marketPositioning`);
    assert.ok(profile.volumeDirectives.length > 0, `${key} volumeDirectives`);
    assert.ok(profile.storyUnitDirectives.length > 0, `${key} storyUnitDirectives`);
    assert.ok(profile.chapterDirectives.length > 0, `${key} chapterDirectives`);
    assert.ok(profile.qualityRubricAdditions.length > 0, `${key} qualityRubricAdditions`);
    assert.ok(Object.keys(profile.defaults).length > 0, `${key} defaults`);
  }
});

test('missing platform selection resolves to generic longform', () => {
  const profile = resolvePlatformPlanningProfile();

  assert.equal(profile.key, 'generic_longform');
});

test('explicit platform key overrides project platform target', () => {
  const profile = resolvePlatformPlanningProfile({
    explicitKey: 'qidian_like',
    projectPlatformTarget: 'fanqie_like',
  });

  assert.equal(profile.key, 'qidian_like');
  assert.match(profile.marketPositioning, /长线主线/);
});

test('unknown platform key fails instead of creating a fuzzy profile', () => {
  assert.throws(
    () => resolvePlatformPlanningProfile({ explicitKey: 'short_video_like' }),
    /platformPlanningProfileKey must be one of/,
  );
});

test('built-in profiles keep distinct planning emphases', () => {
  const fanqie = getPlatformPlanningProfile('fanqie_like');
  const qidian = getPlatformPlanningProfile('qidian_like');
  const jinjiang = getPlatformPlanningProfile('jinjiang_like');
  const feilu = getPlatformPlanningProfile('feilu_like');
  const zhihu = getPlatformPlanningProfile('zhihu_story_like');

  assert.match(fanqie.volumeDirectives.join('\n'), /短周期回报/);
  assert.match(qidian.volumeDirectives.join('\n'), /成长阶梯/);
  assert.match(jinjiang.chapterDirectives.join('\n'), /对话/);
  assert.match(feilu.storyUnitDirectives.join('\n'), /概念卖点/);
  assert.match(zhihu.qualityRubricAdditions.join('\n'), /信息差/);
});

test('custom platform profile merges allowed project directives', () => {
  const profile = resolvePlatformPlanningProfile({
    projectPlatformTarget: 'custom',
    projectGenerationDefaults: {
      platformPlanningProfile: {
        marketPositioning: '项目内自定义：轻悬疑、慢情绪、单章必须有证据状态变化。',
        volumeDirectives: ['卷纲必须围绕证据链和情绪后坐力推进。'],
        defaults: {
          chapterWordCountRange: [2000, 3000],
          hookCadence: '每章结尾递交一个证据状态变化。',
        },
      },
    },
  });

  assert.equal(profile.key, 'custom');
  assert.match(profile.marketPositioning, /轻悬疑/);
  assert.deepEqual(profile.volumeDirectives, ['卷纲必须围绕证据链和情绪后坐力推进。']);
  assert.equal(profile.defaults.chapterWordCountRange?.[0], 2000);
  assert.equal(profile.defaults.hookCadence, '每章结尾递交一个证据状态变化。');
  assert.ok(profile.chapterDirectives.length > 0);
});

test('custom platform profile rejects unsupported structural override fields', () => {
  assert.throws(
    () => resolvePlatformPlanningProfile({
      explicitKey: 'custom',
      customProfile: {
        marketPositioning: '错误示例',
        disableCraftBriefValidation: true,
      },
    }),
    /unsupported fields: disableCraftBriefValidation/,
  );
});

test('custom platform profile requires explicit custom content when selected', () => {
  assert.throws(
    () => resolvePlatformPlanningProfile({ explicitKey: 'custom' }),
    /requires project generationDefaults\.platformPlanningProfile/,
  );
});

test('creative profile platform config accepts custom generation defaults', () => {
  assert.doesNotThrow(() => validateCreativeProfilePlatformPlanningConfig({
    platformTarget: 'custom',
    generationDefaults: {
      platformPlanningProfile: {
        marketPositioning: '项目内自定义画像：章节慢热但每章必须有状态变化。',
        chapterDirectives: ['单章必须把关系压力落到动作和场景结果里。'],
      },
    },
  }));
});

test('creative profile platform config rejects custom target without custom profile', () => {
  assert.throws(
    () => validateCreativeProfilePlatformPlanningConfig({
      platformTarget: 'custom',
      generationDefaults: {},
    }),
    /requires project generationDefaults\.platformPlanningProfile/,
  );
});

test('creative profile platform config rejects custom profile attempts to disable hard constraints', () => {
  assert.throws(
    () => validateCreativeProfilePlatformPlanningConfig({
      platformTarget: 'custom',
      generationDefaults: {
        platformPlanningProfile: {
          marketPositioning: '错误示例',
          disableChapterNoContinuity: true,
        },
      },
    }),
    /unsupported fields: disableChapterNoContinuity/,
  );
});

test('key type guard accepts only planning profile keys', () => {
  assert.equal(isPlatformPlanningProfileKey('zhihu_story_like'), true);
  assert.equal(isPlatformPlanningProfileKey('unknown'), false);
});

test('planning profiles map only shared keys to existing scoring profiles', () => {
  for (const [planningKey, scoringKey] of Object.entries(SCORING_PROFILE_BY_PLANNING_PROFILE)) {
    assert.equal(isPlatformPlanningProfileKey(planningKey), true, `${planningKey} is a planning key`);
    assert.equal(isPlatformProfileKey(scoringKey), true, `${scoringKey} is a scoring key`);
  }

  for (const scoringKey of PLATFORM_PROFILE_KEYS) {
    assert.ok(
      Object.values(SCORING_PROFILE_BY_PLANNING_PROFILE).includes(scoringKey),
      `${scoringKey} remains reachable from a planning profile`,
    );
  }

  assert.equal(SCORING_PROFILE_BY_PLANNING_PROFILE.qimao_like, undefined);
  assert.equal(SCORING_PROFILE_BY_PLANNING_PROFILE.feilu_like, undefined);
  assert.equal(SCORING_PROFILE_BY_PLANNING_PROFILE.zhihu_story_like, undefined);
});

test('tool platform resolver prefers explicit key over inspect context profile', () => {
  const contextProfile = getPlatformPlanningProfile('fanqie_like');
  const profile = resolveToolPlatformPlanningProfile({
    explicitKey: 'qidian_like',
    context: { platformPlanningProfile: contextProfile },
  });

  assert.equal(profile.key, 'qidian_like');
});

test('tool platform resolver uses inspect context platform profile when explicit key is missing', () => {
  const contextProfile = getPlatformPlanningProfile('zhihu_story_like');
  const profile = resolveToolPlatformPlanningProfile({
    context: { platformPlanningProfile: contextProfile },
  });

  assert.equal(profile.key, 'zhihu_story_like');
  assert.match(profile.marketPositioning, /短篇悬念/);
});

for (const item of tests) {
  item.run();
  console.log(`ok - ${item.name}`);
}
