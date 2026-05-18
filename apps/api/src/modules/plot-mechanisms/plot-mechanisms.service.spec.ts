import assert from 'node:assert/strict';
import { PlotMechanismsService } from './plot-mechanisms.service';
import { normalizePlotMechanismSeed, parsePlotMechanismSeedMarkdown } from './plot-mechanism-seed-parser';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function createService(projectIds = new Set(['project-a'])) {
  const databaseWrites: string[] = [];
  const prisma = {
    project: {
      async findUnique(args: { where: { id: string } }) {
        return projectIds.has(args.where.id) ? { id: args.where.id } : null;
      },
    },
    chapterPattern: {
      async create() {
        databaseWrites.push('chapterPattern.create');
        throw new Error('PlotMechanismsService must not write ChapterPattern rows.');
      },
      async findMany() {
        databaseWrites.push('chapterPattern.findMany');
        throw new Error('PlotMechanismsService must not read project ChapterPattern rows.');
      },
      async count() {
        databaseWrites.push('chapterPattern.count');
        throw new Error('PlotMechanismsService must not read project ChapterPattern rows.');
      },
    },
  };
  return {
    service: new PlotMechanismsService(prisma as never),
    databaseWrites,
  };
}

test('parsePlotMechanismSeedMarkdown reads category table rows from seed docs', () => {
  const seeds = parsePlotMechanismSeedMarkdown([
    '## plot_funny：搞笑 50 条',
    '| ID | 名称 | 剧情机制 |',
    '|---|---|---|',
    '| F001 | 错把权限当客套 | 小人物把一句客套理解成授权，最后暴露制度漏洞。 |',
  ].join('\n'));

  assert.deepEqual(seeds, [{
    id: 'F001',
    category: 'plot_funny',
    name: '错把权限当客套',
    mechanism: '小人物把一句客套理解成授权，最后暴露制度漏洞。',
  }]);
});

test('parsePlotMechanismSeedMarkdown reads structured mechanism columns from regenerated seed docs', () => {
  const seeds = parsePlotMechanismSeedMarkdown([
    '## plot_mystery：悬疑/推理 30 条',
    '| ID | 名称 | 机制概况 | 触发条件 | 升级方式 | 转折点 | 回收结果 | 避坑边界 | 适用场景 | 适用位置 | 目标情绪 | 强度 | 标签 |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    '| MYS001 | 同一物证两次变义 | 可见物证先支持错误结论，二次校验后指向真正行动者。 | 角色拿到人人都能看见的物证。 | 证人和记录都利用物证压主角认错。 | 物证的材质、时间或使用痕迹与证词冲突。 | 主角获得追查真凶的合法入口。 | 不要靠突然出现的新证据翻盘。 | 线索、审问 | middle、late | 悬疑、紧张 | 4 | 物证、反转 |',
  ].join('\n'));

  assert.equal(seeds.length, 1);
  assert.deepEqual(seeds[0], {
    id: 'MYS001',
    category: 'plot_mystery',
    name: '同一物证两次变义',
    applicableScenes: ['线索', '审问'],
    tags: ['物证', '反转'],
    structure: {
      premise: '可见物证先支持错误结论，二次校验后指向真正行动者。',
      trigger: '角色拿到人人都能看见的物证。',
      escalation: '证人和记录都利用物证压主角认错。',
      turn: '物证的材质、时间或使用痕迹与证词冲突。',
      payoff: '主角获得追查真凶的合法入口。',
    },
    pacingAdvice: { bestPosition: ['middle', 'late'], intensity: 4 },
    emotionalAdvice: { targetMood: ['悬疑', '紧张'] },
    conflictAdvice: { avoid: ['不要靠突然出现的新证据翻盘。'] },
  });
  assert.equal(normalizePlotMechanismSeed(seeds[0]).metadata.sourceKind, 'built_in_seed');
});

test('normalizePlotMechanismSeed reports JSON field and applicableScenes structure errors', () => {
  assert.throws(
    () => normalizePlotMechanismSeed({
      category: 'plot_funny',
      name: 'Bad structure',
      applicableScenes: ['banter'],
      structure: 'not object',
    }),
    /seeds\[0\]\.structure must be a JSON object/,
  );

  assert.throws(
    () => normalizePlotMechanismSeed({
      category: 'plot_funny',
      name: 'Bad scenes',
      applicableScenes: ['banter', 3],
      mechanism: 'A comic misunderstanding reveals a rule gap.',
    }),
    /seeds\[0\]\.applicableScenes must contain only strings/,
  );
});

test('PlotMechanismsService exposes the built-in global seed library without importing rows', async () => {
  const { service, databaseWrites } = createService();

  const result = await service.listActiveSummaries({ projectId: 'project-a', maxTotal: 500 });

  assert.equal(result.summaries.length, 300);
  assert.equal(result.diagnostics.totalAvailable, 300);
  assert.equal(result.diagnostics.scope, 'global');
  assert.deepEqual(databaseWrites, []);
});

test('PlotMechanismsService returns the same global mechanisms across projects', async () => {
  const { service } = createService(new Set(['project-a', 'project-b']));

  const projectA = await service.selectCandidates({ projectId: 'project-a', requestedCategories: ['plot_mystery'], limit: 3 });
  const projectB = await service.selectCandidates({ projectId: 'project-b', requestedCategories: ['plot_mystery'], limit: 3 });

  assert.deepEqual(projectA.candidates.map((item) => item.id), projectB.candidates.map((item) => item.id));
  assert.deepEqual(projectA.candidates.map((item) => item.name), projectB.candidates.map((item) => item.name));
  assert.ok(projectA.candidates.every((item) => item.sourceTrace.scope === 'global'));
});

test('PlotMechanismsService limits candidate recall and returns complete built-in sourceTrace', async () => {
  const { service, databaseWrites } = createService();

  const defaultResult = await service.selectCandidates({ projectId: 'project-a' });
  const limitedResult = await service.selectCandidates({ projectId: 'project-a', limit: 2 });
  const oversizedResult = await service.selectCandidates({ projectId: 'project-a', limit: 50 });

  assert.equal(defaultResult.candidates.length, 12);
  assert.equal(defaultResult.diagnostics.capped, true);
  assert.equal(limitedResult.candidates.length, 2);
  assert.equal(oversizedResult.candidates.length, 12);
  assert.deepEqual(defaultResult.candidates[0].sourceTrace, {
    sourceType: 'built_in_seed',
    sourceId: defaultResult.candidates[0].id,
    scope: 'global',
  });
  assert.deepEqual(databaseWrites, []);
});

test('PlotMechanismsService applies category whitelist to the global library', async () => {
  const { service } = createService();

  const mysteryOnly = await service.selectCandidates({ projectId: 'project-a', requestedCategories: ['plot_mystery'], limit: 50 });

  assert.equal(mysteryOnly.candidates.length, 12);
  assert.ok(mysteryOnly.candidates.every((item) => item.patternType === 'plot_mystery'));
  await assert.rejects(
    () => service.selectCandidates({ projectId: 'project-a', requestedCategories: ['setup_template'] }),
    /unsupported plot mechanism patternType: setup_template/,
  );
});

test('PlotMechanismsService summary recall caps per category and total count for LLM use', async () => {
  const { service } = createService();

  const result = await service.listActiveSummaries({
    projectId: 'project-a',
    requestedCategories: ['plot_mystery', 'plot_funny', 'plot_burning', 'plot_power'],
    limitPerCategory: 60,
    maxTotal: 100,
  });

  assert.equal(result.summaries.length, 100);
  assert.equal(result.diagnostics.limitPerCategory, 50);
  assert.equal(result.diagnostics.maxTotal, 100);
  assert.equal(result.diagnostics.capped, true);
  assert.ok(result.summaries.some((item) => item.overview.premise || item.overview.mechanism));
});

test('PlotMechanismsService fetches built-in candidate details by id in requested order', async () => {
  const { service, databaseWrites } = createService();
  const summaries = await service.listActiveSummaries({
    projectId: 'project-a',
    requestedCategories: ['plot_mystery'],
    limitPerCategory: 3,
    maxTotal: 3,
  });
  const ids = summaries.summaries.map((item) => item.id);

  const result = await service.getActiveCandidatesByIds({ projectId: 'project-a', ids: [ids[2], ids[0]], limit: 3 });

  assert.deepEqual(result.candidates.map((item) => item.id), [ids[2], ids[0]]);
  assert.equal(result.diagnostics.requested, 2);
  assert.equal(result.diagnostics.returned, 2);
  assert.deepEqual(databaseWrites, []);
});

test('PlotMechanismsService rejects unknown built-in ids and missing projects', async () => {
  const { service } = createService(new Set(['project-a']));

  await assert.rejects(
    () => service.getActiveCandidatesByIds({ projectId: 'project-a', ids: ['plot_mystery:missing-id'] }),
    /not available in the built-in global library/,
  );
  await assert.rejects(
    () => service.selectCandidates({ projectId: 'missing-project' }),
    /Project not found: missing-project/,
  );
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
