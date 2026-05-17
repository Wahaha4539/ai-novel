import assert from 'node:assert/strict';
import { PlotMechanismsService } from './plot-mechanisms.service';
import { parsePlotMechanismSeedMarkdown } from './plot-mechanism-seed-parser';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function createService(projectIds = new Set(['project-a'])) {
  const createdRows: Array<Record<string, unknown>> = [];
  const cacheInvalidations: string[] = [];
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
        return row;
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
