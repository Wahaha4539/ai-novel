const assert = require('node:assert/strict');
const { persistablePropCandidateIds, propStoryBibleCandidates, readPropSystemArtifact } = require('./propSystemArtifact');

const preview = {
  propSystem: {
    scope: 'book',
    allocationRationale: 'Layer props across the whole book.',
    bookLevelProps: [{ title: 'Old Jade', summary: 'Core clue.', propCategory: 'foreshadow_clue', narrativeLevel: 'book', constraints: ['cost'], shouldPersistToStoryBible: true }],
    volumeLevelProps: [{ title: 'Bridge Badge', summary: 'Volume evidence.', propCategory: 'evidence_record', narrativeLevel: 'volume', constraints: ['limited'], shouldPersistToStoryBible: true }],
    characterBoundProps: [{ title: 'Sister Bell', summary: 'Character anchor.', propCategory: 'emotional_anchor', narrativeLevel: 'character', constraints: ['memory risk'], shouldPersistToStoryBible: true }],
    chapterPropGuidelines: [{ title: 'Dust Hook', narrativeUse: 'Scene action texture.', recommendedScenes: ['search'], constraints: ['scene only'], riskNotes: ['do not persist'] }],
  },
  storyBiblePreview: {
    candidates: [{
      candidateId: 'prop_1',
      title: 'Old Jade',
      entryType: 'item',
      summary: 'Long-term clue item.',
      metadata: {
        propSystem: {
          propCategory: 'foreshadow_clue',
          secondaryRoles: ['identity_token'],
          narrativeLevel: 'book',
          ownerOrFaction: 'unknown',
          firstAppearanceSuggestion: 'first volume',
          payoffPlan: 'late reveal',
          constraints: ['cannot solve conflict directly'],
          riskNotes: ['avoid early explanation'],
        },
      },
    }],
  },
  sceneOnlyCandidates: [{ title: 'Broken Lamp', summary: 'Scene texture.', propCategory: 'scene_prop', narrativeLevel: 'scene', constraints: ['scene only'], shouldPersistToStoryBible: false }],
  assumptions: ['planned only'],
  risks: ['needs approval'],
};

const view = readPropSystemArtifact(preview);

assert.equal(view.scope, 'book');
assert.equal(view.totalPlannedCount, 5);
assert.deepEqual(view.storyBibleCandidates.map((candidate: { candidateId: string }) => candidate.candidateId), ['prop_1']);
assert.deepEqual(persistablePropCandidateIds(view.storyBibleCandidates), ['prop_1']);
assert.equal(view.sceneOnlyCandidates[0].shouldPersistToStoryBible, false);
assert.equal(view.storyBibleCandidates[0].payoffPlan, 'late reveal');

const mixedCandidates = propStoryBibleCandidates([
  preview.storyBiblePreview.candidates[0],
  { candidateId: 'rule_1', title: 'Not Item', entryType: 'setting', metadata: {} },
]);

assert.deepEqual(persistablePropCandidateIds(mixedCandidates), ['prop_1']);
console.log('prop system artifact helper tests passed');
