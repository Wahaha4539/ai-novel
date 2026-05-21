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

function stateSlice() {
  return {
    target: { chapterId: 'chapter-3', chapterNo: 3 },
    selectors: { participants: ['Lin', 'Shen'], locations: ['Archive'], items: ['ledger'], rules: ['archive access rule'], foreshadowIds: ['foreshadow-1'] },
    verified: {
      characterStates: [{
        id: 'state-1',
        characterName: 'Lin',
        stateType: 'position',
        stateValue: 'inside the archive',
        summary: 'Lin can reach the ledger drawer.',
        status: 'auto',
        sourceTrace: { sourceType: 'character_state_snapshot', sourceId: 'state-1', projectId: 'project-1', chapterNo: 2, selector: 'Lin' },
      }],
      relationships: [{
        id: 'rel-1',
        characterAName: 'Lin',
        characterBName: 'Shen',
        relationType: 'fragile_alliance',
        publicState: 'cooperating under pressure',
        hiddenState: 'Lin doubts Shen',
        sourceTrace: { sourceType: 'relationship_edge', sourceId: 'rel-1', projectId: 'project-1', selector: 'Lin|Shen' },
      }],
      timelineEvents: [{
        id: 'event-1',
        title: 'Lin stole the access chit',
        eventTime: 'chapter 2',
        locationName: 'Archive',
        participants: ['Lin'],
        result: 'Lin can enter once.',
        knownBy: ['Lin'],
        unknownBy: ['Patrol'],
        sourceTrace: { sourceType: 'verified_timeline_event', sourceId: 'event-1', projectId: 'project-1', chapterNo: 2 },
      }],
      lorebookEntries: [{
        id: 'lore-1',
        title: 'archive access rule',
        entryType: 'rule',
        summary: 'Every drawer opening is logged.',
        content: 'Archive drawers record the badge used to open them.',
        sourceTrace: { sourceType: 'lorebook_entry', sourceId: 'lore-1', projectId: 'project-1', selector: 'archive access rule' },
      }],
      foreshadowTracks: [],
    },
    planned: {
      timelineEvents: [{
        id: 'planned-1',
        title: 'Ledger leaves under a false cover',
        eventTime: 'chapter 3',
        locationName: 'Archive',
        participants: ['Lin', 'Shen'],
        result: 'The ledger exits the archive.',
        sourceTrace: { sourceType: 'planned_timeline_event', sourceId: 'planned-1', projectId: 'project-1', chapterNo: 3, status: 'planned' },
      }],
      foreshadowTracks: [{
        id: 'foreshadow-1',
        title: 'Patrol log',
        detail: 'The log should become a later risk.',
        status: 'planned',
        scope: 'cross_chapter',
        firstSeenChapterNo: 3,
        lastSeenChapterNo: 5,
        sourceTrace: { sourceType: 'planned_foreshadow_track', sourceId: 'foreshadow-1', projectId: 'project-1', chapterNo: 3, status: 'planned' },
      }],
    },
    diagnostics: {
      warnings: [],
      counts: { verifiedCharacterStates: 1, plannedTimelineEvents: 1 },
      noFutureFacts: true,
      plannedAndVerifiedSeparated: true,
    },
    sourceTrace: {
      sourceType: 'state_slice',
      originTool: 'state_slice_service',
      agentRunId: 'run-1',
      projectId: 'project-1',
      chapterId: 'chapter-3',
      chapterNo: 3,
      selectors: { participants: ['Lin', 'Shen'], locations: ['Archive'], items: ['ledger'], rules: ['archive access rule'], foreshadowIds: ['foreshadow-1'] },
    },
  };
}

function promptContext(chapterCraftBrief: Record<string, unknown> | null = craftBrief(), stateSliceValue?: Record<string, unknown>) {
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
      planningContext: { sceneCards: [], plannedTimelineEvents: [], stateSlice: stateSliceValue },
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

test('PromptBuilderService renders minimal state slice with verified and planned layers', async () => {
  const service = new PromptBuilderService(createPrisma() as never);

  const result = await service.buildChapterPrompt(promptContext(craftBrief(), stateSlice()) as never);

  assert.match(result.user, /【最小状态包】/);
  assert.match(result.user, /已验证状态（verified）/);
  assert.match(result.user, /sourceType=character_state_snapshot/);
  assert.match(result.user, /Every drawer opening is logged/);
  assert.match(result.user, /本章 planned 状态（不可当作前情事实）/);
  assert.match(result.user, /不是已发生事实/);
  assert.match(result.user, /sourceType=planned_timeline_event/);
  assert.equal((result.debug.stateSliceCounts as Record<string, number>).verifiedCharacterStates, 1);
  assert.deepEqual(result.debug.stateSliceWarnings, []);
  assert.deepEqual((result.debug.stateSliceSourceTrace as Record<string, unknown>).originTool, 'state_slice_service');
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
