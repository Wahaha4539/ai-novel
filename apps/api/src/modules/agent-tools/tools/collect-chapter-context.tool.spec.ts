import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import { CollectChapterContextTool } from './collect-chapter-context.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const context: ToolContext = {
  agentRunId: 'run-collect-chapter-context',
  projectId: 'project-1',
  mode: 'plan',
  approved: false,
  outputs: {},
  policy: {},
};

const craftBrief = {
  visibleGoal: 'Expose the ledger safely.',
  actionBeats: ['Enter archive', 'Check ledger', 'Escape patrol'],
  sceneBeats: [{ sceneArcId: 'scene-1', participants: ['Lin'], visibleAction: 'Lin checks the ledger.' }],
  materialRefs: [{ storyMaterialId: 'material-1', role: 'adapted_plot_unit' }],
};

function createPrisma(chapterRow: Record<string, unknown> | null = {
  id: 'chapter-3',
  projectId: 'project-1',
  chapterNo: 3,
  title: 'Ledger proof',
  objective: 'Make the rumor verifiable.',
  conflict: 'The archive patrol is closing in.',
  outline: 'Lin uses a borrowed key to verify the ledger before the patrol arrives.',
  expectedWordCount: 3200,
  craftBrief,
  project: {
    id: 'project-1',
    title: 'Archive City',
    genre: 'mystery',
    theme: 'truth costs trust',
    tone: 'tense',
    synopsis: 'An investigator traces a rigged civic ledger.',
    outline: 'Investigate, expose, survive.',
  },
}) {
  const calls: Array<{ model: string; method: string; args: any }> = [];

  return {
    calls,
    chapter: {
      async findFirst(args: any) {
        calls.push({ model: 'chapter', method: 'findFirst', args });
        return chapterRow;
      },
      async findMany(args: any) {
        calls.push({ model: 'chapter', method: 'findMany', args });
        return [];
      },
    },
    character: {
      async findMany(args: any) {
        calls.push({ model: 'character', method: 'findMany', args });
        return [];
      },
    },
    lorebookEntry: {
      async findMany(args: any) {
        calls.push({ model: 'lorebookEntry', method: 'findMany', args });
        return [];
      },
    },
    memoryChunk: {
      async findMany(args: any) {
        calls.push({ model: 'memoryChunk', method: 'findMany', args });
        return [];
      },
      async count(args: any) {
        calls.push({ model: 'memoryChunk', method: 'count', args });
        return 0;
      },
    },
    chapterDraft: {
      async findFirst(args: any) {
        calls.push({ model: 'chapterDraft', method: 'findFirst', args });
        return null;
      },
    },
    validationIssue: {
      async findMany(args: any) {
        calls.push({ model: 'validationIssue', method: 'findMany', args });
        return [];
      },
    },
    storyEvent: {
      async count(args: any) {
        calls.push({ model: 'storyEvent', method: 'count', args });
        return 0;
      },
    },
    characterStateSnapshot: {
      async count(args: any) {
        calls.push({ model: 'characterStateSnapshot', method: 'count', args });
        return 0;
      },
    },
    foreshadowTrack: {
      async count(args: any) {
        calls.push({ model: 'foreshadowTrack', method: 'count', args });
        return 0;
      },
    },
  };
}

test('collect_chapter_context exposes persisted chapter craftBrief for downstream planning', async () => {
  const prisma = createPrisma();
  const tool = new CollectChapterContextTool(prisma as never);

  const output = await tool.run({ chapterId: 'chapter-3' }, context);

  assert.equal(output.chapter.id, 'chapter-3');
  assert.deepEqual(output.chapter.craftBrief, craftBrief);
  assert.equal((output.chapter.craftBrief as Record<string, unknown>).materialRefs, craftBrief.materialRefs);
  assert.deepEqual(
    prisma.calls.find((call) => call.model === 'chapter' && call.method === 'findFirst')?.args,
    { where: { id: 'chapter-3', projectId: 'project-1' }, include: { project: true } },
  );
});

test('collect_chapter_context rejects chapters outside the current project without returning context', async () => {
  const prisma = createPrisma(null);
  const tool = new CollectChapterContextTool(prisma as never);

  await assert.rejects(
    () => tool.run({ chapterId: 'chapter-other-project' }, context),
    (error) => error instanceof Error && error.constructor.name === 'NotFoundException',
  );
  assert.equal(prisma.calls.length, 1);
  assert.deepEqual(
    prisma.calls[0].args,
    { where: { id: 'chapter-other-project', projectId: 'project-1' }, include: { project: true } },
  );
});

test('collect_chapter_context keeps missing craftBrief visible as null instead of inventing one', async () => {
  const prisma = createPrisma({
    id: 'chapter-4',
    projectId: 'project-1',
    chapterNo: 4,
    title: 'Missing brief',
    objective: null,
    conflict: null,
    outline: null,
    expectedWordCount: null,
    craftBrief: null,
    project: {
      id: 'project-1',
      title: 'Archive City',
      genre: null,
      theme: null,
      tone: null,
      synopsis: null,
      outline: null,
    },
  });
  const tool = new CollectChapterContextTool(prisma as never);

  const output = await tool.run({ chapterId: 'chapter-4' }, context);

  assert.equal(output.chapter.craftBrief, null);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`collect chapter context tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
