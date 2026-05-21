import assert from 'node:assert/strict';
import { GenerateVolumeOutlinePreviewTool } from './generate-volume-outline-preview.tool';

type TestCase = { name: string; run: () => void };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function validNarrativePlan(extra: Record<string, unknown> = {}) {
  return {
    globalMainlineStage: 'book stage',
    volumeMainline: 'volume mainline',
    dramaticQuestion: 'dramatic question',
    startState: 'start state',
    endState: 'end state',
    mainlineMilestones: ['milestone one'],
    subStoryLines: [
      {
        name: 'subplot one',
        type: 'mystery',
        function: 'pressure',
        startState: 'start',
        progress: 'progress',
        endState: 'end',
        relatedCharacters: ['candidate one'],
        chapterNodes: [1],
      },
      {
        name: 'subplot two',
        type: 'relationship',
        function: 'counterweight',
        startState: 'start',
        progress: 'progress',
        endState: 'end',
        relatedCharacters: ['candidate one'],
        chapterNodes: [2],
      },
    ],
    foreshadowPlan: [
      {
        name: 'signal',
        appearRange: { start: 1, end: 1 },
        recoverRange: { start: 2, end: 2 },
        recoveryMethod: 'payoff',
      },
    ],
    endingHook: 'ending hook',
    handoffToNextVolume: 'handoff',
    characterPlan: {
      existingCharacterArcs: [],
      newCharacterCandidates: [
        {
          candidateId: 'candidate-1',
          name: 'candidate one',
          roleType: 'supporting',
          scope: 'volume',
          narrativeFunction: 'drive the pressure',
          personalityCore: 'careful',
          motivation: 'protect the town',
          conflictWith: [],
          relationshipAnchors: [],
          firstAppearChapter: 1,
          expectedArc: 'from guarded to committed',
          approvalStatus: 'candidate',
        },
      ],
      relationshipArcs: [],
      roleCoverage: {
        mainlineDrivers: ['candidate one'],
        antagonistPressure: [],
        emotionalCounterweights: [],
        expositionCarriers: [],
      },
    },
    ...extra,
  };
}

function validVolumeOutput(narrativePlanExtra: Record<string, unknown> = {}) {
  return {
    volume: {
      volumeNo: 1,
      title: 'volume title',
      synopsis: 'volume synopsis',
      objective: 'volume objective',
      chapterCount: 2,
      narrativePlan: validNarrativePlan(narrativePlanExtra),
    },
    risks: [],
  };
}

test('volume outline prompt injects selected story material context', () => {
  const tool = new GenerateVolumeOutlinePreviewTool({} as never);
  const prompt = (tool as unknown as {
    buildUserPrompt(args: Record<string, unknown>, volumeNo: number, chapterCount: number): string;
  }).buildUserPrompt({
    context: { project: { title: 'Project' }, volumes: [], characters: [] },
    storyMaterialCandidates: [
      {
        id: 'material-1',
        materialType: 'plot_unit',
        title: 'Pressure loop',
        summary: 'Abstract local goal, obstacle, escalation, turn, payoff, and state delta.',
        structure: { entryState: 'stable', localGoal: 'secure a permit' },
        usage: 'Adapt as a volume pressure spine.',
        reason: 'Matches the target volume.',
      },
    ],
    storyMaterialSourceTrace: [{ sourceType: 'story_material', sourceId: 'material-1' }],
  }, 1, 2);

  assert.match(prompt, /Selected StoryMaterial candidates/);
  assert.match(prompt, /material-1/);
  assert.match(prompt, /Adapt as a volume pressure spine/);
  assert.match(prompt, /volume\.narrativePlan\.materialRefs/);
});

test('volume outline normalize preserves material refs supplied by selected materials', () => {
  const tool = new GenerateVolumeOutlinePreviewTool({} as never);
  const normalized = (tool as unknown as {
    normalize(
      data: unknown,
      volumeNo: number,
      chapterCount: number,
      characterCatalog?: Record<string, unknown>,
      storyMaterialRefs?: Array<Record<string, unknown>>,
    ): { volume: { narrativePlan?: Record<string, unknown> } };
  }).normalize(validVolumeOutput(), 1, 2, {}, [
    {
      storyMaterialId: 'material-1',
      materialType: 'plot_unit',
      usage: 'Adapt as a volume pressure spine.',
      sourceTrace: { sourceType: 'story_material', sourceId: 'material-1' },
    },
  ]);

  assert.deepEqual(normalized.volume.narrativePlan?.materialRefs, [
    {
      storyMaterialId: 'material-1',
      materialType: 'plot_unit',
      usage: 'Adapt as a volume pressure spine.',
      sourceTrace: { sourceType: 'story_material', sourceId: 'material-1' },
    },
  ]);
});

test('volume outline normalize leaves old no-material path unchanged', () => {
  const tool = new GenerateVolumeOutlinePreviewTool({} as never);
  const normalized = (tool as unknown as {
    normalize(data: unknown, volumeNo: number, chapterCount: number): { volume: { narrativePlan?: Record<string, unknown> } };
  }).normalize(validVolumeOutput(), 1, 2);

  assert.equal(Object.prototype.hasOwnProperty.call(normalized.volume.narrativePlan ?? {}, 'materialRefs'), false);
});

test('volume outline material input fails when candidate id is missing', () => {
  const tool = new GenerateVolumeOutlinePreviewTool({} as never);
  assert.throws(() => (tool as unknown as {
    buildUserPrompt(args: Record<string, unknown>, volumeNo: number, chapterCount: number): string;
  }).buildUserPrompt({
    context: {},
    storyMaterialCandidates: [{ materialType: 'plot_unit', title: 'missing id' }],
  }, 1, 2), /storyMaterialCandidates\[0\] missing id/);
});

for (const item of tests) {
  item.run();
  console.log(`ok - ${item.name}`);
}
