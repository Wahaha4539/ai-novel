import assert from 'node:assert/strict';
import { PlotMechanismsService } from './plot-mechanisms.service';
import { parsePlotMechanismSeedMarkdown } from './plot-mechanism-seed-parser';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function createService(projectIds = new Set(['project-a']), initialRows: Array<Record<string, unknown>> = []) {
  const createdRows: Array<Record<string, unknown>> = [];
  const cacheInvalidations: string[] = [];
  const rows = [...initialRows];
  const prisma = {
    project: {
      async findUnique(args: { where: { id: string } }) {
        return projectIds.has(args.where.id) ? { id: args.where.id } : null;
      },
    },
    chapterPattern: {
      async create(args: { data: Record<string, unknown> }) {
        const row = { id: `pattern-${createdRows.length + 1}`, ...args.data };
        createdRows.push(row);
        rows.push(row);
        return row;
      },
      async count(args: { where: Record<string, unknown> }) {
        return filterRows(rows, args.where).length;
      },
      async findMany(args: { where: Record<string, unknown>; take?: number }) {
        return filterRows(rows, args.where).slice(0, args.take);
      },
    },
  };
  const cache = {
    async deleteProjectRecallResults(projectId: string) {
      cacheInvalidations.push(projectId);
    },
  };
  return {
    service: new PlotMechanismsService(prisma as never, cache as never),
    createdRows,
    cacheInvalidations,
  };
}

function patternRow(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'pattern-base',
    projectId: 'project-a',
    patternType: 'plot_mystery',
    name: 'Fair clue turn',
    applicableScenes: ['clue'],
    structure: { mechanism: 'A visible clue changes meaning.' },
    pacingAdvice: { intensity: 3 },
    emotionalAdvice: { targetMood: ['suspense'] },
    conflictAdvice: { avoid: ['unfair reveal'] },
    status: 'active',
    updatedAt: new Date('2026-05-17T00:00:00Z'),
    ...overrides,
  };
}

function filterRows(rows: Array<Record<string, unknown>>, where: Record<string, unknown>) {
  const patternType = where.patternType as { in?: string[] } | string | undefined;
  const id = where.id as { in?: string[] } | undefined;
  return rows.filter((row) => (
    row.projectId === where.projectId
    && row.status === where.status
    && (typeof patternType === 'string' ? row.patternType === patternType : (!patternType?.in || patternType.in.includes(String(row.patternType))))
    && (!id?.in || id.in.includes(String(row.id)))
  ));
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
});

test('PlotMechanismsService imports one seed as draft ChapterPattern and invalidates recall cache once', async () => {
  const { service, createdRows, cacheInvalidations } = createService();

  const result = await service.importSeeds('project-a', {
    seeds: [{
      category: 'plot_mystery',
      id: 'MYS001',
      name: '证词互相打架',
      applicableScenes: ['clue', 'chapter-middle'],
      structure: { premise: 'Two witnesses disagree.', turn: 'The mismatch exposes the hidden timeline.' },
      pacingAdvice: { intensity: 3 },
      emotionalAdvice: { targetMood: ['suspense'] },
      conflictAdvice: { avoid: ['unfair hidden clue'] },
      metadata: { sourceNotes: ['manual test'] },
    }],
  });

  assert.equal(result.importedCount, 1);
  assert.equal(result.status, 'draft');
  assert.equal(createdRows[0].projectId, 'project-a');
  assert.equal(createdRows[0].patternType, 'plot_mystery');
  assert.equal(createdRows[0].status, 'draft');
  assert.deepEqual(createdRows[0].applicableScenes, ['clue', 'chapter-middle']);
  assert.deepEqual(cacheInvalidations, ['project-a']);
});

test('PlotMechanismsService imports regenerated structured markdown into draft ChapterPattern fields', async () => {
  const { service, createdRows } = createService();

  await service.importSeeds('project-a', {
    markdown: [
      '## plot_burning：燃 30 条',
      '| ID | 名称 | 机制概况 | 触发条件 | 升级方式 | 转折点 | 回收结果 | 避坑边界 | 适用场景 | 适用位置 | 目标情绪 | 强度 | 标签 |',
      '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
      '| B001 | 败局换承诺 | 主角把必输局改成公开承诺兑现。 | 队友或公众即将放弃。 | 敌人要求主角承认失败并交出资源。 | 主角公开承诺承担代价而不是求情。 | 队伍获得继续行动的合法士气。 | 不要写成空喊口号。 | 反击、团队 | late | 燃、振奋 | 5 | 承诺、代价 |',
    ].join('\n'),
  });

  assert.equal(createdRows.length, 1);
  assert.equal(createdRows[0].status, 'draft');
  assert.deepEqual(createdRows[0].structure, {
    premise: '主角把必输局改成公开承诺兑现。',
    trigger: '队友或公众即将放弃。',
    escalation: '敌人要求主角承认失败并交出资源。',
    turn: '主角公开承诺承担代价而不是求情。',
    payoff: '队伍获得继续行动的合法士气。',
  });
  assert.deepEqual(createdRows[0].pacingAdvice, { bestPosition: ['late'], intensity: 5 });
  assert.deepEqual(createdRows[0].emotionalAdvice, { targetMood: ['燃', '振奋'] });
  assert.deepEqual(createdRows[0].conflictAdvice, { avoid: ['不要写成空喊口号。'] });
});

test('PlotMechanismsService reports JSON field and applicableScenes structure errors', async () => {
  const { service } = createService();

  await assert.rejects(
    () => service.importSeeds('project-a', {
      seeds: [{
        category: 'plot_funny',
        name: 'Bad structure',
        applicableScenes: ['banter'],
        structure: 'not object',
      }],
    }),
    /seeds\[0\]\.structure must be a JSON object/,
  );

  await assert.rejects(
    () => service.importSeeds('project-a', {
      seeds: [{
        category: 'plot_funny',
        name: 'Bad scenes',
        applicableScenes: ['banter', 3],
        mechanism: 'A comic misunderstanding reveals a rule gap.',
      }],
    }),
    /seeds\[0\]\.applicableScenes must contain only strings/,
  );
});

test('PlotMechanismsService scopes seed writes to the requested project and rejects missing projects', async () => {
  const { service, createdRows } = createService(new Set(['project-a', 'project-b']));

  await service.importSeeds('project-b', {
    markdown: [
      '## plot_burning：燃 1 条',
      '| ID | 名称 | 剧情机制 |',
      '|---|---|---|',
      '| B001 | 败局反击 | 主角付出可见代价，换来局势翻转。 |',
    ].join('\n'),
  });

  assert.equal(createdRows.length, 1);
  assert.equal(createdRows[0].projectId, 'project-b');
  assert.equal(createdRows[0].status, 'draft');

  await assert.rejects(
    () => service.importSeeds('missing-project', {
      seeds: [{ category: 'plot_burning', name: 'No project', mechanism: 'Not written.' }],
    }),
    /Project not found: missing-project/,
  );
});

test('PlotMechanismsService selects only current project active plot mechanisms with sourceTrace', async () => {
  const { service, cacheInvalidations } = createService(new Set(['project-a', 'project-b']), [
    patternRow({ id: 'current-active', projectId: 'project-a', patternType: 'plot_mystery' }),
    patternRow({ id: 'other-project', projectId: 'project-b', patternType: 'plot_mystery' }),
    patternRow({ id: 'draft-row', projectId: 'project-a', status: 'draft' }),
    patternRow({ id: 'archived-row', projectId: 'project-a', status: 'archived' }),
  ]);

  const result = await service.selectCandidates({ projectId: 'project-a' });

  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].id, 'current-active');
  assert.deepEqual(result.candidates[0].sourceTrace, {
    sourceType: 'chapter_pattern',
    sourceId: 'current-active',
    projectId: 'project-a',
  });
  assert.deepEqual(cacheInvalidations, []);
});

test('PlotMechanismsService caps candidate recall and honors smaller limits', async () => {
  const rows = Array.from({ length: 15 }, (_, index) => patternRow({
    id: `candidate-${index + 1}`,
    name: `Candidate ${index + 1}`,
    patternType: 'plot_burning',
  }));
  const { service } = createService(new Set(['project-a']), rows);

  const defaultResult = await service.selectCandidates({ projectId: 'project-a' });
  const limitedResult = await service.selectCandidates({ projectId: 'project-a', limit: 2 });
  const oversizedResult = await service.selectCandidates({ projectId: 'project-a', limit: 50 });

  assert.equal(defaultResult.candidates.length, 12);
  assert.equal(defaultResult.diagnostics.capped, true);
  assert.equal(limitedResult.candidates.length, 2);
  assert.equal(oversizedResult.candidates.length, 12);
});

test('PlotMechanismsService applies patternType whitelist to rows and requested categories', async () => {
  const { service } = createService(new Set(['project-a']), [
    patternRow({ id: 'mystery', patternType: 'plot_mystery' }),
    patternRow({ id: 'funny', patternType: 'plot_funny' }),
    patternRow({ id: 'legacy-template', patternType: 'setup_template' }),
  ]);

  const mysteryOnly = await service.selectCandidates({ projectId: 'project-a', requestedCategories: ['plot_mystery'] });

  assert.deepEqual(mysteryOnly.candidates.map((item) => item.id), ['mystery']);
  await assert.rejects(
    () => service.selectCandidates({ projectId: 'project-a', requestedCategories: ['setup_template'] }),
    /unsupported plot mechanism patternType: setup_template/,
  );
});

test('PlotMechanismsService structurally filters malformed active rows without writing', async () => {
  const { service, cacheInvalidations } = createService(new Set(['project-a']), [
    patternRow({ id: 'valid' }),
    patternRow({ id: 'bad-scenes', applicableScenes: ['clue', 7] }),
    patternRow({ id: 'bad-structure', structure: 'not object' }),
  ]);

  const result = await service.selectCandidates({ projectId: 'project-a' });

  assert.deepEqual(result.candidates.map((item) => item.id), ['valid']);
  assert.deepEqual(cacheInvalidations, []);
});

test('PlotMechanismsService lists lightweight summaries per active category without writing', async () => {
  const { service, cacheInvalidations } = createService(new Set(['project-a', 'project-b']), [
    patternRow({ id: 'mystery-1', projectId: 'project-a', patternType: 'plot_mystery', structure: { premise: 'A clue changes meaning.', trigger: 'A witness hesitates.', turn: 'The timeline flips.', payoff: 'The next chase starts.' }, pacingAdvice: { intensity: 4, bestPosition: ['middle'] } }),
    patternRow({ id: 'funny-1', projectId: 'project-a', patternType: 'plot_funny' }),
    patternRow({ id: 'other-project', projectId: 'project-b', patternType: 'plot_mystery' }),
    patternRow({ id: 'draft-row', projectId: 'project-a', patternType: 'plot_mystery', status: 'draft' }),
  ]);

  const result = await service.listActiveSummaries({ projectId: 'project-a', requestedCategories: ['plot_mystery'], limitPerCategory: 50 });

  assert.deepEqual(result.summaries.map((item) => item.id), ['mystery-1']);
  assert.equal(result.summaries[0].overview.premise, 'A clue changes meaning.');
  assert.equal(result.summaries[0].fitHints.intensity, 4);
  assert.deepEqual(result.summaries[0].sourceTrace, {
    sourceType: 'chapter_pattern',
    sourceId: 'mystery-1',
    projectId: 'project-a',
  });
  assert.deepEqual(cacheInvalidations, []);
});

test('PlotMechanismsService summary recall caps per category and total count', async () => {
  const rows = [
    ...Array.from({ length: 60 }, (_, index) => patternRow({ id: `mystery-${index + 1}`, patternType: 'plot_mystery' })),
    ...Array.from({ length: 60 }, (_, index) => patternRow({ id: `funny-${index + 1}`, patternType: 'plot_funny' })),
    ...Array.from({ length: 60 }, (_, index) => patternRow({ id: `burning-${index + 1}`, patternType: 'plot_burning' })),
    ...Array.from({ length: 60 }, (_, index) => patternRow({ id: `power-${index + 1}`, patternType: 'plot_power' })),
  ];
  const { service } = createService(new Set(['project-a']), rows);

  const result = await service.listActiveSummaries({
    projectId: 'project-a',
    requestedCategories: ['plot_mystery', 'plot_funny', 'plot_burning', 'plot_power'],
    limitPerCategory: 60,
    maxTotal: 500,
  });

  assert.equal(result.summaries.length, 150);
  assert.equal(result.diagnostics.limitPerCategory, 50);
  assert.equal(result.diagnostics.maxTotal, 150);
  assert.equal(result.diagnostics.capped, true);
});

test('PlotMechanismsService fetches active candidate details by id in requested order', async () => {
  const { service, cacheInvalidations } = createService(new Set(['project-a']), [
    patternRow({ id: 'candidate-1', name: 'First' }),
    patternRow({ id: 'candidate-2', name: 'Second' }),
  ]);

  const result = await service.getActiveCandidatesByIds({ projectId: 'project-a', ids: ['candidate-2', 'candidate-1'], limit: 3 });

  assert.deepEqual(result.candidates.map((item) => item.id), ['candidate-2', 'candidate-1']);
  assert.equal(result.diagnostics.requested, 2);
  assert.equal(result.diagnostics.returned, 2);
  assert.deepEqual(cacheInvalidations, []);
});

test('PlotMechanismsService rejects inactive or cross-project detail ids', async () => {
  const { service } = createService(new Set(['project-a', 'project-b']), [
    patternRow({ id: 'active-current', projectId: 'project-a' }),
    patternRow({ id: 'draft-current', projectId: 'project-a', status: 'draft' }),
    patternRow({ id: 'active-other', projectId: 'project-b' }),
  ]);

  await assert.rejects(
    () => service.getActiveCandidatesByIds({ projectId: 'project-a', ids: ['active-current', 'draft-current'] }),
    /not active in this project/,
  );
  await assert.rejects(
    () => service.getActiveCandidatesByIds({ projectId: 'project-a', ids: ['active-other'] }),
    /not active in this project/,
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
