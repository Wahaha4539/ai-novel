import assert from 'node:assert/strict';
import { MarketResearchService } from './market-research.service';

type TestCase = { name: string; run: () => void | Promise<void> };
type ResourceRow = Record<string, any> & { id: string; projectId: string; status?: string; genreTags?: unknown };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function matchesWhere(row: ResourceRow, where: Record<string, any>) {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return true;
    return row[key] === value;
  });
}

function table<T extends ResourceRow>(initial: T[]) {
  const rows = new Map(initial.map((row) => [row.id, { ...row } as T]));
  return {
    rows,
    async create(args: { data: T }) {
      const id = `${String(args.data.title ?? args.data.platformTarget ?? 'row').toLowerCase()}-${rows.size + 1}`;
      const now = new Date('2026-05-22T00:00:00.000Z');
      const row = { ...args.data, id, createdAt: now, updatedAt: now, capturedAt: args.data.capturedAt ?? now } as T;
      rows.set(id, row);
      return row;
    },
    async findMany(args: { where: Record<string, any> }) {
      return [...rows.values()].filter((row) => matchesWhere(row, args.where));
    },
    async findFirst(args: { where: Record<string, any> }) {
      return [...rows.values()].find((row) => matchesWhere(row, args.where)) ?? null;
    },
    async update(args: { where: { id: string }; data: Partial<T> }) {
      const existing = rows.get(args.where.id);
      if (!existing) throw new Error(`missing row: ${args.where.id}`);
      const updated = { ...existing, ...args.data } as T;
      rows.set(args.where.id, updated);
      return updated;
    },
  };
}

function createHarness() {
  const marketSnapshots = table([
    { id: 'snapshot-a', projectId: 'project-a', platformTarget: 'Qidian', genreTags: ['xuanhuan'], status: 'active' },
    { id: 'snapshot-b', projectId: 'project-b', platformTarget: 'Fanqie', genreTags: ['city'], status: 'active' },
  ]);
  const comparableWorks = table([
    { id: 'work-a', projectId: 'project-a', marketSnapshotId: 'snapshot-a', title: 'Work A', genreTags: ['xuanhuan'], status: 'active' },
    { id: 'work-b', projectId: 'project-b', marketSnapshotId: 'snapshot-b', title: 'Work B', genreTags: ['city'], status: 'active' },
  ]);
  const deconstructionNotes = table([
    { id: 'note-a', projectId: 'project-a', comparableWorkId: 'work-a', title: 'Note A', noteType: 'plot_unit', content: 'abstract notes', status: 'draft' },
    { id: 'note-b', projectId: 'project-b', comparableWorkId: 'work-b', title: 'Note B', noteType: 'pacing', content: 'abstract notes', status: 'draft' },
  ]);
  const cacheCalls: string[] = [];
  const prisma = {
    project: {
      async findUnique(args: { where: { id: string } }) {
        return ['project-a', 'project-b'].includes(args.where.id) ? { id: args.where.id } : null;
      },
    },
    marketSnapshot: marketSnapshots,
    comparableWork: comparableWorks,
    deconstructionNote: deconstructionNotes,
  };
  const cache = {
    async deleteProjectRecallResults(projectId: string) {
      cacheCalls.push(`recall:${projectId}`);
    },
    async deleteProjectSnapshot(projectId: string) {
      cacheCalls.push(`snapshot:${projectId}`);
    },
  };
  return {
    service: new MarketResearchService(prisma as never, cache as never),
    marketSnapshots,
    comparableWorks,
    deconstructionNotes,
    cacheCalls,
  };
}

test('market snapshots are created inside one project with sourceTrace and cache invalidation', async () => {
  const { service, cacheCalls } = createHarness();

  const row = await service.createMarketSnapshot('project-a', {
    platformTarget: 'Qidian',
    genreTags: ['xuanhuan'],
    queryScope: { wordCountRange: '800k-1500k' },
    summary: 'Manual market observation.',
  });

  assert.equal(row.projectId, 'project-a');
  assert.deepEqual(row.sourceTrace, { sourceType: 'manual', sourceId: 'manual-entry', capturedBy: 'resource_api' });
  assert.deepEqual(cacheCalls, ['recall:project-a', 'snapshot:project-a']);
});

test('market resources cannot be read or attached across projects', async () => {
  const { service } = createHarness();

  await assert.rejects(
    () => service.getMarketSnapshot('project-a', 'snapshot-b'),
    /MarketSnapshot not found: snapshot-b/,
  );
  await assert.rejects(
    () => service.createComparableWork('project-a', { marketSnapshotId: 'snapshot-b', title: 'Cross project work' }),
    /MarketSnapshot not found in project: snapshot-b/,
  );
  await assert.rejects(
    () => service.createDeconstructionNote('project-a', {
      comparableWorkId: 'work-b',
      title: 'Cross project note',
      noteType: 'plot_unit',
      content: 'abstract note',
    }),
    /ComparableWork not found in project: work-b/,
  );
});

test('market resource lists are project scoped and support low-risk metadata filtering', async () => {
  const { service } = createHarness();

  const snapshots = await service.listMarketSnapshots('project-a', { genreTag: 'xuanhuan' });
  const works = await service.listComparableWorks('project-a', { marketSnapshotId: 'snapshot-a', genreTag: 'xuanhuan' });
  const notes = await service.listDeconstructionNotes('project-a', { comparableWorkId: 'work-a', noteType: 'plot_unit' });

  assert.deepEqual(snapshots.map((row) => row.id), ['snapshot-a']);
  assert.deepEqual(works.map((row) => row.id), ['work-a']);
  assert.deepEqual(notes.map((row) => row.id), ['note-a']);
});

test('delete endpoints archive market resources instead of removing historical ids', async () => {
  const { service, marketSnapshots, comparableWorks, deconstructionNotes, cacheCalls } = createHarness();

  await service.archiveMarketSnapshot('project-a', 'snapshot-a');
  await service.archiveComparableWork('project-a', 'work-a');
  await service.archiveDeconstructionNote('project-a', 'note-a');

  assert.equal(marketSnapshots.rows.get('snapshot-a')?.status, 'archived');
  assert.equal(comparableWorks.rows.get('work-a')?.status, 'archived');
  assert.equal(deconstructionNotes.rows.get('note-a')?.status, 'archived');
  assert.deepEqual(cacheCalls, [
    'recall:project-a',
    'snapshot:project-a',
    'recall:project-a',
    'snapshot:project-a',
    'recall:project-a',
    'snapshot:project-a',
  ]);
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
