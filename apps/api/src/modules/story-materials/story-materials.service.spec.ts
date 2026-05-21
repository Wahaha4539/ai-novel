import assert from 'node:assert/strict';
import { StoryMaterialsService } from './story-materials.service';

type TestCase = { name: string; run: () => void | Promise<void> };
type Row = Record<string, any> & { id: string; projectId: string; genreTags?: unknown; status?: string };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function matchesWhere(row: Row, where: Record<string, any>) {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return true;
    if (value && typeof value === 'object' && 'in' in value) {
      return (value.in as unknown[]).includes(row[key]);
    }
    return row[key] === value;
  });
}

function createHarness() {
  const storyMaterials = new Map<string, Row>([
    ['material-a', {
      id: 'material-a',
      projectId: 'project-a',
      materialType: 'plot_unit',
      title: 'Plot Unit A',
      summary: 'Reusable plot unit.',
      structure: { entryState: 'stable', escalationBeats: ['pressure rises'] },
      genreTags: ['xuanhuan'],
      status: 'active',
    }],
    ['material-b', {
      id: 'material-b',
      projectId: 'project-b',
      materialType: 'plot_unit',
      title: 'Plot Unit B',
      summary: 'Other project material.',
      structure: { entryState: 'stable', escalationBeats: ['pressure rises'] },
      genreTags: ['city'],
      status: 'active',
    }],
  ]);
  const deconstructionNotes = new Map<string, Row>([
    ['note-a', { id: 'note-a', projectId: 'project-a', title: 'Note A' }],
    ['note-b', { id: 'note-b', projectId: 'project-b', title: 'Note B' }],
  ]);
  const cacheCalls: string[] = [];
  const prisma = {
    project: {
      async findUnique(args: { where: { id: string } }) {
        return ['project-a', 'project-b'].includes(args.where.id) ? { id: args.where.id } : null;
      },
    },
    deconstructionNote: {
      async findMany(args: { where: Record<string, any> }) {
        return [...deconstructionNotes.values()].filter((row) => matchesWhere(row, args.where));
      },
    },
    storyMaterial: {
      async create(args: { data: Row }) {
        const id = `material-${storyMaterials.size + 1}`;
        const row = { ...args.data, id };
        storyMaterials.set(id, row);
        return row;
      },
      async findMany(args: { where: Record<string, any> }) {
        return [...storyMaterials.values()].filter((row) => matchesWhere(row, args.where));
      },
      async findFirst(args: { where: Record<string, any> }) {
        return [...storyMaterials.values()].find((row) => matchesWhere(row, args.where)) ?? null;
      },
      async update(args: { where: { id: string }; data: Partial<Row> }) {
        const existing = storyMaterials.get(args.where.id);
        if (!existing) throw new Error(`missing row: ${args.where.id}`);
        const row = { ...existing, ...args.data };
        storyMaterials.set(args.where.id, row);
        return row;
      },
    },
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
    service: new StoryMaterialsService(prisma as never, cache as never),
    storyMaterials,
    cacheCalls,
  };
}

test('story materials require non-empty abstract structure and valid source notes', async () => {
  const { service, cacheCalls } = createHarness();

  await assert.rejects(
    () => service.create('project-a', {
      materialType: 'plot_unit',
      title: 'Missing structure',
      summary: 'Should fail.',
      sourceNoteIds: ['note-a'],
    }),
    /structure must be a non-empty JSON object/,
  );
  await assert.rejects(
    () => service.create('project-a', {
      materialType: 'plot_unit',
      title: 'Cross project note',
      summary: 'Should fail.',
      structure: { entryState: 'stable', escalationBeats: ['pressure rises'] },
      sourceNoteIds: ['note-b'],
    }),
    /sourceNoteIds are not available in project: note-b/,
  );
  assert.deepEqual(cacheCalls, []);
});

test('story materials are created with traceability and invalidate project recall caches', async () => {
  const { service, cacheCalls } = createHarness();

  const row = await service.create('project-a', {
    materialType: 'plot_unit',
    title: 'Reusable escalation',
    summary: 'Abstract plot function, not prose.',
    structure: { entryState: 'blocked', escalationBeats: ['visible pressure'], stateDelta: { risk: ['higher'] } },
    sourceNoteIds: ['note-a'],
  });

  assert.equal(row.projectId, 'project-a');
  assert.deepEqual(row.sourceNoteIds, ['note-a']);
  assert.deepEqual(row.sourceTrace, { sourceType: 'deconstruction_note', sourceNoteIds: ['note-a'], capturedBy: 'resource_api' });
  assert.deepEqual(cacheCalls, ['recall:project-a', 'snapshot:project-a']);
});

test('story material list and get are project scoped', async () => {
  const { service } = createHarness();

  const rows = await service.list('project-a', { materialType: 'plot_unit', genreTag: 'xuanhuan' });

  assert.deepEqual(rows.map((row) => row.id), ['material-a']);
  await assert.rejects(
    () => service.get('project-a', 'material-b'),
    /StoryMaterial not found: material-b/,
  );
});

test('story material archive keeps historical ids and update revalidates source notes', async () => {
  const { service, storyMaterials, cacheCalls } = createHarness();

  await assert.rejects(
    () => service.update('project-a', 'material-a', { sourceNoteIds: ['note-b'] }),
    /sourceNoteIds are not available in project: note-b/,
  );
  await service.archive('project-a', 'material-a');

  assert.equal(storyMaterials.get('material-a')?.status, 'archived');
  assert.deepEqual(cacheCalls, ['recall:project-a', 'snapshot:project-a']);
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
