import assert from 'node:assert/strict';
import { assertChapterMicroBeats, assertCompleteChapterCraftBrief } from './chapter-craft-brief-contracts';

type TestCase = { name: string; run: () => void };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function validMicroBeat(overrides: Record<string, unknown> = {}) {
  return {
    beatNo: 1,
    participants: ['Lin'],
    visibleAction: 'Lin locks the archive door before the patrol arrives.',
    obstacle: 'The patrol already has the updated key list.',
    immediateResult: 'Lin keeps the ledger for one more scene but becomes traceable.',
    stateDelta: { risk: ['Lin is now on the patrol log.'] },
    proseFunction: 'action',
    ...overrides,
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
      unitId: 'u1',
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
      sceneBeat('s1', '1/3'),
      sceneBeat('s2', '2/3'),
      sceneBeat('s3', '3/3'),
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

function sceneBeat(sceneArcId: string, scenePart: string) {
  return {
    sceneArcId,
    scenePart,
    location: 'Archive',
    participants: ['Lin'],
    localGoal: 'Verify the ledger.',
    visibleAction: 'Lin checks the page.',
    obstacle: 'The patrol approaches.',
    turningPoint: 'The key list has changed.',
    partResult: 'The proof becomes risky to hold.',
    sensoryAnchor: 'wet ink',
  };
}

test('complete craftBrief remains valid without optional microBeats', () => {
  assert.doesNotThrow(() => assertCompleteChapterCraftBrief(completeCraftBrief(), { label: 'chapter 1' }));
});

test('microBeat contract accepts complete executable beats', () => {
  const beats = assertChapterMicroBeats([validMicroBeat()], { label: 'microBeats', required: true });

  assert.equal(beats[0].beatNo, 1);
  assert.deepEqual(beats[0].stateDelta.risk, ['Lin is now on the patrol log.']);
});

test('microBeat contract rejects missing participants', () => {
  assert.throws(
    () => assertChapterMicroBeats([validMicroBeat({ participants: [] })], { label: 'microBeats', required: true }),
    /participants is required/,
  );
});

test('microBeat contract rejects missing state delta in strict mode', () => {
  assert.throws(
    () => assertChapterMicroBeats([validMicroBeat({ stateDelta: {} })], { label: 'microBeats', required: true }),
    /stateDelta requires at least one state change/,
  );
});

test('complete craftBrief validates optional microBeats when present', () => {
  assert.throws(
    () => assertCompleteChapterCraftBrief(completeCraftBrief({ microBeats: [validMicroBeat({ immediateResult: '' })] }), { label: 'chapter 1' }),
    /microBeats\[0\]\.immediateResult is required/,
  );
});

for (const item of tests) {
  item.run();
  console.log(`ok - ${item.name}`);
}
