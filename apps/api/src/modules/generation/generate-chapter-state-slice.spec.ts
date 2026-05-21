import assert from 'node:assert/strict';
import { GenerateChapterService } from './generate-chapter.service';
import type { SceneExecutionPlan } from './context-pack.types';
import type { StateSliceOutput } from './state-slice.service';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function stateSliceOutput(overrides: Partial<StateSliceOutput> = {}): StateSliceOutput {
  return {
    target: { chapterId: 'chapter-3', chapterNo: 3 },
    selectors: { participants: [], locations: [], items: [], rules: [], foreshadowIds: [] },
    verified: { characterStates: [], relationships: [], timelineEvents: [], lorebookEntries: [], foreshadowTracks: [] },
    planned: { timelineEvents: [], foreshadowTracks: [] },
    diagnostics: { warnings: [], counts: {}, noFutureFacts: true, plannedAndVerifiedSeparated: true },
    sourceTrace: {
      sourceType: 'state_slice',
      originTool: 'state_slice_service',
      agentRunId: 'agent-run-1',
      projectId: 'project-1',
      chapterId: 'chapter-3',
      chapterNo: 3,
      selectors: { participants: [], locations: [], items: [], rules: [], foreshadowIds: [] },
    },
    ...overrides,
  };
}

function createService(stateSlice: { collect: (...args: any[]) => Promise<StateSliceOutput> }) {
  return new GenerateChapterService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    undefined,
    undefined,
    stateSlice as never,
  ) as unknown as {
    collectChapterStateSlice(projectId: string, input: Record<string, unknown>, chapter: Record<string, unknown>, sceneCards: SceneExecutionPlan[]): Promise<StateSliceOutput | undefined>;
    buildContextPack(input: Record<string, unknown>): Record<string, any>;
  };
}

function sceneCard(overrides: Partial<SceneExecutionPlan> = {}): SceneExecutionPlan {
  return {
    id: 'scene-1',
    sceneNo: 1,
    title: 'Market roof',
    locationName: 'Roof',
    participants: ['Cara'],
    purpose: null,
    conflict: null,
    emotionalTone: null,
    keyInformation: null,
    result: null,
    relatedForeshadowIds: ['foreshadow-scene', 'foreshadow-clue'],
    status: 'planned',
    metadata: {},
    sourceTrace: {
      sourceType: 'scene_card',
      sourceId: 'scene-1',
      projectId: 'project-1',
      chapterId: 'chapter-3',
      chapterNo: 3,
      sceneNo: 1,
    },
    ...overrides,
  };
}

const craftBrief = {
  visibleGoal: 'Do not parse Mallory from this sentence.',
  sceneBeats: [{
    participants: ['Alice'],
    location: 'Market',
    localGoal: 'enter the market',
  }],
  microBeats: [{
    beatNo: 1,
    participants: ['Bob'],
    location: 'Vault',
    targetObject: 'Silver key',
    visibleAction: 'Bob reaches for the key.',
    obstacle: 'The vault clerk blocks him.',
    immediateResult: 'The clerk notices the debt marker.',
    stateDelta: { risk: ['Bob is identified'] },
    proseFunction: 'action',
  }],
  concreteClues: [{
    name: 'Ledger',
    relatedForeshadowIds: ['foreshadow-clue'],
  }],
  continuityState: {
    ownedClues: ['Debt marker'],
  },
};

test('GenerateChapterService collects state slice selectors only from structured planning fields', async () => {
  const calls: Array<Record<string, any>> = [];
  const service = createService({
    async collect(input: Record<string, any>, originTool: string) {
      calls.push({ input, originTool });
      return stateSliceOutput({ selectors: input as StateSliceOutput['selectors'] });
    },
  });

  await service.collectChapterStateSlice(
    'project-1',
    { agentRunId: 'agent-run-1' },
    { id: 'chapter-3', chapterNo: 3, craftBrief },
    [sceneCard()],
  );

  assert.equal(calls[0].originTool, 'state_slice_service');
  assert.equal(calls[0].input.projectId, 'project-1');
  assert.equal(calls[0].input.agentRunId, 'agent-run-1');
  assert.equal(calls[0].input.chapterId, 'chapter-3');
  assert.deepEqual(calls[0].input.participants, ['Alice', 'Bob', 'Cara']);
  assert.deepEqual(calls[0].input.locations, ['Market', 'Vault', 'Roof']);
  assert.deepEqual(calls[0].input.items, ['Silver key', 'Ledger', 'Debt marker']);
  assert.deepEqual(calls[0].input.foreshadowIds, ['foreshadow-clue', 'foreshadow-scene']);
  assert.equal(calls[0].input.participants.includes('Mallory'), false);
});

test('GenerateChapterService keeps state slice diagnostics in contextPack planning layer', () => {
  const slice = stateSliceOutput({
    diagnostics: {
      warnings: ['No structured participants were provided; character state and relationship slices are empty.'],
      counts: { verifiedCharacterStates: 0 },
      noFutureFacts: true,
      plannedAndVerifiedSeparated: true,
    },
  });
  const service = createService({ async collect() { return slice; } });

  const contextPack = service.buildContextPack({
    chapter: { objective: 'Open market.', conflict: null, outline: null },
    input: { instruction: 'Write chapter.' },
    includeLorebook: true,
    includeMemory: true,
    retrievalBundle: { lorebookHits: [], memoryHits: [], structuredHits: [], diagnostics: { qualityStatus: 'ok', warnings: [] } },
    retrievalPlan: { lorebookQueries: [], memoryQueries: [], relationshipQueries: [], timelineQueries: [], writingRuleQueries: [], foreshadowQueries: [], entities: { characters: [] } },
    plannerDiagnostics: {},
    generationProfile: {},
    sceneCards: [],
    plannedTimelineEvents: [],
    stateSlice: slice,
  });

  assert.equal(contextPack.planningContext.stateSlice.diagnostics.noFutureFacts, true);
  assert.match(contextPack.planningContext.stateSlice.diagnostics.warnings.join('\n'), /No structured participants/);
});

test('retrieval payload shape can expose stateSliceDiagnostics without duplicating verified facts as planned', () => {
  const slice = stateSliceOutput({
    verified: { characterStates: [{ id: 'state-1' }], relationships: [], timelineEvents: [{ id: 'event-1' }], lorebookEntries: [], foreshadowTracks: [] },
    planned: { timelineEvents: [{ id: 'planned-1' }], foreshadowTracks: [] },
    diagnostics: { warnings: [], counts: { verifiedTimelineEvents: 1, plannedTimelineEvents: 1 }, noFutureFacts: true, plannedAndVerifiedSeparated: true },
  });

  const retrievalPayload = {
    contextPack: { planningContext: { stateSlice: slice } },
    stateSliceDiagnostics: slice.diagnostics,
  };

  assert.equal(retrievalPayload.stateSliceDiagnostics.plannedAndVerifiedSeparated, true);
  assert.deepEqual(retrievalPayload.contextPack.planningContext.stateSlice.verified.timelineEvents.map((row) => row.id), ['event-1']);
  assert.deepEqual(retrievalPayload.contextPack.planningContext.stateSlice.planned.timelineEvents.map((row) => row.id), ['planned-1']);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`generate chapter state slice tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
