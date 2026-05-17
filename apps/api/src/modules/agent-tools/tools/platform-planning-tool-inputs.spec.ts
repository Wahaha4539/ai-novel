import assert from 'node:assert/strict';
import { GenerateChapterOutlinePreviewTool } from './chapter-outline-preview-tools.tool';
import { GenerateStoryUnitsPreviewTool } from './generate-story-units-preview.tool';
import { GenerateVolumeOutlinePreviewTool } from './generate-volume-outline-preview.tool';
import { getPlatformPlanningProfile } from './platform-planning-profiles';

type TestCase = { name: string; run: () => void };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function contextWithDefaultFanqie() {
  return {
    project: { title: '逆潮脊梁', genre: '悬疑', tone: '冷峻' },
    platformPlanningProfile: getPlatformPlanningProfile('fanqie_like'),
    volumes: [{
      volumeNo: 1,
      chapterCount: 4,
      narrativePlan: {
        characterPlan: {
          existingCharacterArcs: [],
          newCharacterCandidates: [],
          relationshipArcs: [],
          roleCoverage: {
            mainlineDrivers: [],
            antagonistPressure: [],
            emotionalCounterweights: [],
            expositionCarriers: [],
          },
        },
      },
    }],
    characters: [],
    relationships: [],
    characterStates: [],
    lorebookEntries: [],
  };
}

test('outline generation tools expose optional platformPlanningProfileKey input', () => {
  const tools = [
    new GenerateVolumeOutlinePreviewTool({} as never),
    new GenerateStoryUnitsPreviewTool({} as never),
    new GenerateChapterOutlinePreviewTool({} as never),
  ];

  for (const tool of tools) {
    const properties = tool.inputSchema.properties as Record<string, unknown>;
    const parameterHints = tool.manifest.parameterHints ?? {};
    assert.deepEqual(properties.platformPlanningProfileKey, { type: 'string' });
    assert.match(parameterHints.platformPlanningProfileKey?.description ?? '', /优先于项目创作档案/);
  }
});

test('volume outline prompt uses explicit platform key over inspect context profile', () => {
  const tool = new GenerateVolumeOutlinePreviewTool({} as never);
  const prompt = (tool as unknown as {
    buildUserPrompt(args: Record<string, unknown>, volumeNo: number, chapterCount: number): string;
  }).buildUserPrompt({
    context: contextWithDefaultFanqie(),
    platformPlanningProfileKey: 'qidian_like',
  }, 1, 4);

  assert.match(prompt, /平台节奏策略/);
  assert.match(prompt, /"key": "qidian_like"/);
  assert.doesNotMatch(prompt, /"key": "fanqie_like"/);
});

test('volume outline prompt injects distinct volume directives for major planning profiles', () => {
  const tool = new GenerateVolumeOutlinePreviewTool({} as never);
  const expectations: Array<[string, RegExp]> = [
    ['fanqie_like', /短周期回报/],
    ['qidian_like', /成长阶梯/],
    ['jinjiang_like', /核心关系/],
    ['feilu_like', /高概念卖点/],
    ['zhihu_story_like', /信息差/],
  ];

  for (const [key, expectedDirective] of expectations) {
    const prompt = (tool as unknown as {
      buildUserPrompt(args: Record<string, unknown>, volumeNo: number, chapterCount: number): string;
    }).buildUserPrompt({
      context: contextWithDefaultFanqie(),
      platformPlanningProfileKey: key,
    }, 1, 4);

    assert.match(prompt, /volumeDirectives/);
    assert.match(prompt, expectedDirective, `${key} should inject its volume strategy`);
    assert.match(prompt, /不得新增顶层字段/);
  }
});

test('story units prompt uses inspect context platform profile when explicit key is missing', () => {
  const tool = new GenerateStoryUnitsPreviewTool({} as never);
  const prompt = (tool as unknown as {
    buildUserPrompt(args: Record<string, unknown>, volumeNo: number, chapterCount: number, volumeOutline: Record<string, unknown>): string;
  }).buildUserPrompt({
    context: contextWithDefaultFanqie(),
  }, 1, 4, { volumeNo: 1, chapterCount: 4, narrativePlan: {} });

  assert.match(prompt, /平台节奏策略/);
  assert.match(prompt, /"key": "fanqie_like"/);
});

test('story units prompt injects distinct story unit directives for major planning profiles', () => {
  const tool = new GenerateStoryUnitsPreviewTool({} as never);
  const expectations: Array<[string, RegExp]> = [
    ['fanqie_like', /回报周期/],
    ['qidian_like', /成长台阶/],
    ['jinjiang_like', /关系推进/],
    ['feilu_like', /概念卖点/],
    ['zhihu_story_like', /误判加深/],
  ];

  for (const [key, expectedDirective] of expectations) {
    const prompt = (tool as unknown as {
      buildUserPrompt(args: Record<string, unknown>, volumeNo: number, chapterCount: number, volumeOutline: Record<string, unknown>): string;
    }).buildUserPrompt({
      context: contextWithDefaultFanqie(),
      platformPlanningProfileKey: key,
    }, 1, 4, { volumeNo: 1, chapterCount: 4, narrativePlan: {} });

    assert.match(prompt, /storyUnitDirectives/);
    assert.match(prompt, expectedDirective, `${key} should inject its story unit strategy`);
    assert.match(prompt, /planningPrinciple/);
    assert.match(prompt, /chapterAllocation/);
    assert.match(prompt, /不得新增顶层字段/);
  }
});

test('chapter outline prompt uses explicit platform key over inspect context profile', () => {
  const tool = new GenerateChapterOutlinePreviewTool({} as never);
  const prompt = (tool as unknown as {
    buildUserPrompt(args: Record<string, unknown>, volumeNo: number, chapterNo: number, chapterCount: number): string;
  }).buildUserPrompt({
    context: contextWithDefaultFanqie(),
    platformPlanningProfileKey: 'zhihu_story_like',
  }, 1, 1, 4);

  assert.match(prompt, /平台节奏策略/);
  assert.match(prompt, /"key": "zhihu_story_like"/);
  assert.doesNotMatch(prompt, /"key": "fanqie_like"/);
});

test('chapter outline prompt injects distinct chapter directives for major planning profiles', () => {
  const tool = new GenerateChapterOutlinePreviewTool({} as never);
  const expectations: Array<[string, RegExp]> = [
    ['fanqie_like', /章末追读/],
    ['qidian_like', /规则压力/],
    ['jinjiang_like', /情绪潜台词/],
    ['feilu_like', /主角优势/],
    ['zhihu_story_like', /信息差/],
  ];

  for (const [key, expectedDirective] of expectations) {
    const prompt = (tool as unknown as {
      buildUserPrompt(args: Record<string, unknown>, volumeNo: number, chapterNo: number, chapterCount: number): string;
    }).buildUserPrompt({
      context: contextWithDefaultFanqie(),
      platformPlanningProfileKey: key,
    }, 1, 1, 4);

    assert.match(prompt, /chapterDirectives/);
    assert.match(prompt, expectedDirective, `${key} should inject its chapter strategy`);
    assert.match(prompt, /craftBrief\.actionBeats/);
    assert.match(prompt, /platformScore/);
    assert.match(prompt, /platformTags/);
  }
});

for (const item of tests) {
  item.run();
  console.log(`ok - ${item.name}`);
}
