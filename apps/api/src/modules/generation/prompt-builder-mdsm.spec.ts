import assert from 'node:assert/strict';
import { GenerateChapterService } from './generate-chapter.service';
import { PromptBuilderService } from './prompt-builder.service';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function createPrisma() {
  return {
    promptTemplate: {
      async findFirst() {
        return {
          systemPrompt: 'system prompt',
          userTemplate: 'user template',
        };
      },
    },
  };
}

function craftBrief(overrides: Record<string, unknown> = {}) {
  return {
    visibleGoal: 'Secure the ledger.',
    coreConflict: 'The patrol blocks the archive.',
    actionBeats: ['Open the archive.', 'Hide the ledger.'],
    microBeats: [
      {
        beatNo: 1,
        participants: ['Lin'],
        visibleAction: 'Lin opens the archive drawer before the patrol turns.',
        obstacle: 'The patrol has the new key list.',
        immediateResult: 'Lin gets the ledger but becomes traceable.',
        stateDelta: { risk: ['Lin appears on the patrol log.'] },
        proseFunction: 'action',
      },
      {
        beatNo: 2,
        participants: ['Lin', 'Shen'],
        visibleAction: 'Shen swaps the ledger into a decoy cover.',
        obstacle: 'The patrol captain watches the archive counter.',
        immediateResult: 'The ledger leaves the archive under a false label.',
        stateDelta: { resource: ['decoy cover is spent'] },
        proseFunction: 'payoff',
      },
    ],
    materialRefs: [{
      storyMaterialId: 'material-1',
      materialType: 'plot_unit',
      role: 'adapted_plot_unit',
      usage: 'Use costly access as structure only.',
    }],
    microBeatSourceTrace: { originTool: 'persist_chapter_microbeats', beatCount: 2 },
    ...overrides,
  };
}

function promptContext(chapterCraftBrief: Record<string, unknown> | null = craftBrief()) {
  return {
    project: { id: 'project-1', title: 'Ledger Story', genre: 'mystery', tone: null, synopsis: null, outline: null },
    volume: null,
    styleProfile: null,
    chapter: {
      chapterNo: 3,
      title: 'Archive',
      objective: 'Secure proof.',
      conflict: 'Patrol pressure.',
      outline: 'Archive chapter.',
      craftBrief: chapterCraftBrief,
      revealPoints: null,
      foreshadowPlan: null,
      expectedWordCount: 1200,
    },
    characters: [],
    plannedForeshadows: [],
    previousChapters: [],
    hardFacts: [],
    contextPack: {
      schemaVersion: 1,
      verifiedContext: { lorebookHits: [], memoryHits: [], structuredHits: [] },
      planningContext: { sceneCards: [], plannedTimelineEvents: [] },
      userIntent: { instruction: 'Write the chapter.' },
      retrievalDiagnostics: {
        includeLorebook: false,
        includeMemory: false,
        diagnostics: { qualityStatus: 'ok', warnings: [] },
      },
    },
    targetWordCount: 1200,
  };
}

test('PromptBuilderService renders microBeats as execution order and exposes debug counts', async () => {
  const service = new PromptBuilderService(createPrisma() as never);

  const result = await service.buildChapterPrompt(promptContext() as never);

  assert.match(result.user, /microBeats 情节点树/);
  assert.match(result.user, /不是已经发生的事实/);
  assert.match(result.user, /Lin opens the archive drawer/);
  assert.match(result.user, /故事素材引用/);
  assert.equal(result.debug.microBeatCount, 2);
  assert.equal(result.debug.materialRefCount, 1);
  assert.deepEqual(result.debug.microBeatSourceTrace, { originTool: 'persist_chapter_microbeats', beatCount: 2 });
});

test('PromptBuilderService keeps legacy prompts stable when microBeats are absent', async () => {
  const service = new PromptBuilderService(createPrisma() as never);

  const result = await service.buildChapterPrompt(promptContext({ visibleGoal: 'Secure proof.', actionBeats: ['Open the archive.'] }) as never);

  assert.doesNotMatch(result.user, /microBeats 情节点树/);
  assert.equal(result.debug.microBeatCount, 0);
  assert.equal(result.debug.materialRefCount, 0);
});

test('GenerateChapterService quality gate records microBeat coverage diagnostics', () => {
  const service = new GenerateChapterService({} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  const qualityCraftBrief = craftBrief({
    microBeats: [
      {
        beatNo: 1,
        participants: ['Lin'],
        visibleAction: 'Lin opens the archive drawer before the patrol turns.',
        obstacle: 'The patrol has the new key list.',
        immediateResult: 'Lin becomes traceable.',
        stateDelta: { risk: ['Lin appears on the patrol log.'] },
        proseFunction: 'action',
      },
      {
        beatNo: 2,
        participants: ['Shen'],
        visibleAction: 'Shen seals the harbor gate with a borrowed chain.',
        obstacle: 'The harbor chief demands the chain back.',
        immediateResult: 'The boat route closes before dawn.',
        stateDelta: { resource: ['boat route is lost'] },
        proseFunction: 'payoff',
      },
    ],
  });

  const qualityGate = (service as any).assessGeneratedDraftQuality(
    'Lin opens the archive drawer. Lin becomes traceable.',
    900,
    900,
    { outline: null, craftBrief: qualityCraftBrief },
    [],
  );

  assert.equal(qualityGate.metrics.microBeatCount, 2);
  assert.equal(qualityGate.microBeatCoverage.checked.length, 2);
  assert.equal(qualityGate.microBeatCoverage.missing[0].beatNo, 2);
  assert.match(qualityGate.warnings.join('\n'), /microBeat coverage warning/);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`prompt builder MDSM tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
