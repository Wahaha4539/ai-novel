import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import type { ChapterMicroBeat } from './chapter-craft-brief-contracts';
import { PersistChapterMicrobeatsTool } from './persist-chapter-microbeats.tool';
import type { ValidateChapterMicrobeatsOutput } from './validate-chapter-microbeats.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const actContext: ToolContext = {
  agentRunId: 'run-persist-microbeats',
  projectId: 'project-1',
  mode: 'act',
  approved: true,
  outputs: {},
  policy: {},
};

function sceneBeat(sceneArcId: string, scenePart: string) {
  return {
    sceneArcId,
    scenePart,
    location: 'Archive',
    participants: ['Lin'],
    localGoal: 'Verify the ledger.',
    visibleAction: 'Lin checks the ledger page.',
    obstacle: 'The patrol approaches.',
    turningPoint: 'The key list has changed.',
    partResult: 'The proof becomes risky to hold.',
    sensoryAnchor: 'wet ink',
  };
}

function completeCraftBrief(overrides: Record<string, unknown> = {}) {
  return {
    visibleGoal: 'Secure the ledger.',
    hiddenEmotion: 'Fear of losing the only proof.',
    coreConflict: 'Protecting proof exposes the helper.',
    mainlineTask: 'Turn the rumor into a verifiable clue.',
    subplotTasks: ['Shift trust between Lin and Shen.'],
    storyUnit: {
      unitId: 'unit-1',
      title: 'Ledger proof',
      chapterRange: { start: 1, end: 3 },
      chapterRole: 'escalation',
      localGoal: 'Verify the ledger.',
      localConflict: 'The archive is locked down.',
      serviceFunctions: ['mainline', 'relationship_shift', 'foreshadow'],
      mainlineContribution: 'The clue becomes verifiable.',
      characterContribution: 'Lin chooses evidence safety over speed.',
      relationshipContribution: 'Shen takes a visible risk.',
      worldOrThemeContribution: 'The rules reward silence.',
      unitPayoff: 'The ledger names a public office.',
      stateChangeAfterUnit: 'Investigation becomes official risk.',
    },
    actionBeats: ['Lin checks the ledger.', 'Shen blocks the patrol.', 'They hide the proof.'],
    sceneBeats: [
      sceneBeat('scene-1', '1/3'),
      sceneBeat('scene-2', '2/3'),
      sceneBeat('scene-3', '3/3'),
    ],
    concreteClues: [{ name: 'torn ledger page', sensoryDetail: 'wet ink', laterUse: 'points to the next office' }],
    dialogueSubtext: 'Both avoid naming who will be blamed.',
    characterShift: 'Lin accepts a slower but safer plan.',
    irreversibleConsequence: 'The patrol log now contains Lin name.',
    progressTypes: ['info'],
    entryState: 'Lin has rumor only.',
    exitState: 'Lin has proof and exposure.',
    openLoops: ['Who changed the key list?'],
    closedLoops: ['The ledger page is real.'],
    handoffToNextChapter: 'Find the office before the patrol files its report.',
    continuityState: {
      characterPositions: ['Lin outside archive'],
      activeThreats: ['patrol report'],
      ownedClues: ['torn ledger page'],
      relationshipChanges: ['Lin trusts Shen slightly more'],
      nextImmediatePressure: 'The patrol report deadline.',
    },
    characterExecution: {
      povCharacter: 'Lin',
      cast: [{ characterName: 'Lin' }],
      relationshipBeats: [],
      newMinorCharacters: [],
    },
    ...overrides,
  };
}

function microBeat(beatNo: number): ChapterMicroBeat {
  return {
    beatNo,
    participants: ['Lin', 'Shen'],
    visibleAction: `Lin executes archive pressure beat ${beatNo}.`,
    obstacle: 'The patrol closes the route.',
    immediateResult: `Risk rises at beat ${beatNo}.`,
    stateDelta: { risk: [`patrol pressure rises at beat ${beatNo}`] },
    proseFunction: beatNo === 1 ? 'action' : 'reveal',
  };
}

function materialRef() {
  return {
    storyMaterialId: 'material-1',
    materialType: 'plot_unit',
    role: 'adapted_plot_unit',
    usage: 'Use costly access as structure only.',
    sourceTrace: { sourceType: 'story_material' },
  };
}

function validation(overrides: Partial<ValidateChapterMicrobeatsOutput> = {}): ValidateChapterMicrobeatsOutput {
  return {
    valid: true,
    microBeats: [microBeat(1), microBeat(2)],
    materialRefs: [materialRef()],
    issues: [],
    risks: [],
    beatReviews: [
      { beatNo: 1, valid: true, issues: [], risks: [] },
      { beatNo: 2, valid: true, issues: [], risks: [] },
    ],
    regenerated: false,
    attempts: 1,
    diagnostics: {
      beatCount: 2,
      materialRefCount: 1,
      hasCraftBrief: true,
      rubricIssueCount: 0,
    },
    sourceTrace: {
      sourceType: 'chapter_microbeat_validation',
      originTool: 'validate_chapter_microbeats',
      agentRunId: 'run-persist-microbeats',
      previewSourceTrace: {
        sourceType: 'chapter_microbeat_preview',
        originTool: 'generate_chapter_microbeat_preview',
        agentRunId: 'run-preview',
        chapterNo: 3,
      },
      regenerated: false,
      attempts: 1,
    },
    writeGate: {
      readyToPersist: true,
      nextRequiredTools: ['persist_chapter_microbeats'],
      requiresApprovalBeforePersist: true,
    },
    ...overrides,
  };
}

function createPrisma(row: Record<string, unknown> | null) {
  const calls: Array<{ type: string; args: unknown }> = [];
  const state = { row, updatedCraftBrief: undefined as unknown };
  return {
    calls,
    state,
    chapter: {
      async findFirst(args: unknown) {
        calls.push({ type: 'findFirst', args });
        return state.row;
      },
      async update(args: any) {
        calls.push({ type: 'update', args });
        state.updatedCraftBrief = args.data.craftBrief;
        return {
          id: state.row?.id,
          chapterNo: state.row?.chapterNo,
          title: state.row?.title,
          status: state.row?.status,
        };
      },
    },
  };
}

function createCache() {
  const calls: string[] = [];
  return {
    calls,
    async deleteChapterContext(projectId: string, chapterId: string) {
      calls.push(`chapter:${projectId}:${chapterId}`);
    },
    async deleteProjectRecallResults(projectId: string) {
      calls.push(`recall:${projectId}`);
    },
  };
}

function createTool(row: Record<string, unknown> | null = {
  id: 'chapter-3',
  chapterNo: 3,
  title: 'Ledger proof',
  status: 'planned',
  craftBrief: completeCraftBrief(),
}) {
  const prisma = createPrisma(row);
  const cache = createCache();
  return { tool: new PersistChapterMicrobeatsTool(prisma as never, cache as never), prisma, cache };
}

test('persist_chapter_microbeats rejects plan mode before database access', async () => {
  const { tool, prisma } = createTool();

  await assert.rejects(
    () => tool.run({ validation: validation() }, { ...actContext, mode: 'plan' }),
    /act mode/,
  );
  assert.equal(prisma.calls.length, 0);
});

test('persist_chapter_microbeats rejects missing approval before database access', async () => {
  const { tool, prisma } = createTool();

  await assert.rejects(
    () => tool.run({ validation: validation() }, { ...actContext, approved: false }),
    /explicit user approval/,
  );
  assert.equal(prisma.calls.length, 0);
});

test('persist_chapter_microbeats writes validated microBeats into planned chapter craftBrief', async () => {
  const { tool, prisma, cache } = createTool();

  const output = await tool.run({ validation: validation() }, actContext);

  assert.equal(output.updatedCount, 1);
  assert.equal(output.skippedCount, 0);
  assert.equal(output.audit.planningOnly, true);
  assert.equal(output.sourceTrace.originTool, 'persist_chapter_microbeats');
  const saved = prisma.state.updatedCraftBrief as Record<string, unknown>;
  assert.equal((saved.microBeats as unknown[]).length, 2);
  assert.deepEqual(saved.materialRefs, [materialRef()]);
  assert.equal((saved.microBeatSourceTrace as Record<string, unknown>).originTool, 'persist_chapter_microbeats');
  assert.deepEqual(cache.calls, ['chapter:project-1:chapter-3', 'recall:project-1']);
});

test('persist_chapter_microbeats skips drafted chapters by default without cache invalidation', async () => {
  const { tool, prisma, cache } = createTool({
    id: 'chapter-3',
    chapterNo: 3,
    title: 'Ledger proof',
    status: 'drafted',
    craftBrief: completeCraftBrief(),
  });

  const output = await tool.run({ validation: validation(), chapterNo: 3 }, actContext);

  assert.equal(output.updatedCount, 0);
  assert.equal(output.skippedCount, 1);
  assert.match(output.skippedChapter?.reason ?? '', /skipped by default/);
  assert.equal(prisma.calls.filter((call) => call.type === 'update').length, 0);
  assert.deepEqual(cache.calls, []);
});

test('persist_chapter_microbeats updates drafted chapters only when allowDrafted is explicitly approved', async () => {
  const { tool, prisma, cache } = createTool({
    id: 'chapter-3',
    chapterNo: 3,
    title: 'Ledger proof',
    status: 'drafted',
    craftBrief: completeCraftBrief(),
  });

  const output = await tool.run({ validation: validation(), chapterNo: 3, allowDrafted: true }, actContext);

  assert.equal(output.updatedCount, 1);
  assert.equal(output.approval.allowDrafted, true);
  assert.equal(prisma.calls.filter((call) => call.type === 'update').length, 1);
  assert.deepEqual(cache.calls, ['chapter:project-1:chapter-3', 'recall:project-1']);
});

test('persist_chapter_microbeats fails when target chapter is outside the project', async () => {
  const { tool } = createTool(null);

  await assert.rejects(
    () => tool.run({ validation: validation(), chapterId: 'outside-chapter' }, actContext),
    /Chapter not found in project/,
  );
});

test('persist_chapter_microbeats fails when validation did not pass', async () => {
  const { tool, prisma } = createTool();

  await assert.rejects(
    () => tool.run({ validation: validation({ valid: false as true }) }, actContext),
    /validation.valid must be true/,
  );
  assert.equal(prisma.calls.length, 0);
});

test('persist_chapter_microbeats fails when target chapter lacks complete craftBrief', async () => {
  const { tool, prisma } = createTool({
    id: 'chapter-3',
    chapterNo: 3,
    title: 'Ledger proof',
    status: 'planned',
    craftBrief: {},
  });

  await assert.rejects(
    () => tool.run({ validation: validation(), chapterNo: 3 }, actContext),
    /craftBrief/,
  );
  assert.equal(prisma.calls.filter((call) => call.type === 'update').length, 0);
});

test('persist_chapter_microbeats manifest exposes approved write boundaries', () => {
  const { tool } = createTool();

  assert.equal(tool.requiresApproval, true);
  assert.deepEqual(tool.allowedModes, ['act']);
  assert.equal(tool.riskLevel, 'high');
  assert.ok(tool.sideEffects.includes('update_chapter_craft_brief_microbeats'));
  assert.equal(tool.manifest?.requiresApproval, true);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`persist chapter microbeats tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
