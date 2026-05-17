import assert from 'node:assert/strict';
import { InspectProjectContextTool } from './inspect-project-context.tool';
import type { ToolContext } from '../base-tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function context(): ToolContext {
  return {
    agentRunId: 'run-inspect-platform',
    projectId: 'project-a',
    mode: 'plan',
    approved: false,
    outputs: {},
    policy: {},
  };
}

function prismaWithCreativeProfile(creativeProfile: Record<string, unknown> | null) {
  return {
    project: {
      async findUnique() {
        return {
          id: 'project-a',
          title: '逆潮脊梁',
          genre: '悬疑',
          theme: '旧案',
          tone: '冷峻',
          synopsis: '追查旧闸棚账册缺页。',
          outline: '主角从账册缺页追到东闸名单。',
        };
      },
    },
    projectCreativeProfile: {
      async findUnique() {
        return creativeProfile;
      },
    },
    volume: { async findMany() { return []; } },
    chapter: { async findMany() { return []; } },
    character: { async findMany() { return []; } },
    relationshipEdge: { async findMany() { return []; } },
    characterStateSnapshot: { async findMany() { return []; } },
    lorebookEntry: { async findMany() { return []; } },
  };
}

test('inspect_project_context returns creative profile and resolved project platform profile', async () => {
  const tool = new InspectProjectContextTool(prismaWithCreativeProfile({
    audienceType: '长篇悬疑读者',
    platformTarget: 'fanqie_like',
    sellingPoints: ['旧案', '反转'],
    pacingPreference: '短周期回报',
    targetWordCount: 600000,
    chapterWordCount: 2600,
    contentRating: 'PG-13',
    centralConflict: { core: '旧案被制度掩盖' },
    generationDefaults: { temperature: 0.7 },
    validationDefaults: { strict: true },
  }) as never);

  const result = await tool.run({}, context());

  assert.equal(result.creativeProfile.platformTarget, 'fanqie_like');
  assert.equal(result.creativeProfile.pacingPreference, '短周期回报');
  assert.equal(result.creativeProfile.chapterWordCount, 2600);
  assert.deepEqual(result.creativeProfile.sellingPoints, ['旧案', '反转']);
  assert.equal(result.platformPlanningProfile.key, 'fanqie_like');
  assert.match(result.platformPlanningProfile.marketPositioning, /短周期回报/);
});

test('inspect_project_context falls back to generic planning profile without creative profile', async () => {
  const tool = new InspectProjectContextTool(prismaWithCreativeProfile(null) as never);

  const result = await tool.run({}, context());

  assert.equal(result.creativeProfile.platformTarget, null);
  assert.deepEqual(result.creativeProfile.generationDefaults, {});
  assert.equal(result.platformPlanningProfile.key, 'generic_longform');
});

test('inspect_project_context resolves custom platform profile from generation defaults', async () => {
  const tool = new InspectProjectContextTool(prismaWithCreativeProfile({
    audienceType: null,
    platformTarget: 'custom',
    sellingPoints: [],
    pacingPreference: null,
    targetWordCount: null,
    chapterWordCount: null,
    contentRating: null,
    centralConflict: {},
    generationDefaults: {
      platformPlanningProfile: {
        marketPositioning: '项目内自定义画像：章章有证据状态变化。',
        qualityRubricAdditions: ['判断每章是否让证据链状态发生可见变化。'],
      },
    },
    validationDefaults: {},
  }) as never);

  const result = await tool.run({}, context());

  assert.equal(result.platformPlanningProfile.key, 'custom');
  assert.match(result.platformPlanningProfile.marketPositioning, /证据状态变化/);
  assert.deepEqual(result.platformPlanningProfile.qualityRubricAdditions, ['判断每章是否让证据链状态发生可见变化。']);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
