import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import { StateSliceService } from '../../generation/state-slice.service';
import { CollectStateSliceTool } from './collect-state-slice.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const context: ToolContext = {
  agentRunId: 'run-state-slice',
  projectId: 'project-1',
  mode: 'plan',
  approved: false,
  outputs: {},
  policy: {},
};

const chapterRows = [
  { id: 'chapter-3', projectId: 'project-1', chapterNo: 3 },
  { id: 'chapter-other', projectId: 'project-2', chapterNo: 3 },
];

const stateRows = [
  { id: 'state-alice-2', projectId: 'project-1', chapterNo: 2, characterId: 'alice-id', characterName: 'Alice', stateType: 'position', stateValue: 'at market gate', summary: 'Alice waits outside the market.', status: 'auto' },
  { id: 'state-alice-4', projectId: 'project-1', chapterNo: 4, characterId: 'alice-id', characterName: 'Alice', stateType: 'position', stateValue: 'future roof', summary: 'Future state must not leak.', status: 'auto' },
  { id: 'state-bob-1', projectId: 'project-1', chapterNo: 1, characterId: 'bob-id', characterName: 'Bob', stateType: 'resource', stateValue: 'owes a marker', summary: 'Bob has debt leverage.', status: 'auto' },
  { id: 'state-mallory-2', projectId: 'project-1', chapterNo: 2, characterId: 'mallory-id', characterName: 'Mallory', stateType: 'position', stateValue: 'offstage', summary: 'Not a structured participant.', status: 'auto' },
  { id: 'state-rejected', projectId: 'project-1', chapterNo: 2, characterId: 'bob-id', characterName: 'Bob', stateType: 'risk', stateValue: 'rejected fact', summary: 'Rejected state.', status: 'rejected' },
  { id: 'state-other-project', projectId: 'project-2', chapterNo: 2, characterId: 'alice-id', characterName: 'Alice', stateType: 'position', stateValue: 'other project', summary: 'Wrong project.', status: 'auto' },
];

const relationshipRows = [
  { id: 'rel-alice-bob', projectId: 'project-1', characterAName: 'Alice', characterBName: 'Bob', relationType: 'uneasy_alliance', publicState: 'working together', hiddenState: 'mutual suspicion', conflictPoint: 'debt marker', emotionalArc: 'trust under pressure', status: 'active' },
  { id: 'rel-alice-mallory', projectId: 'project-1', characterAName: 'Alice', characterBName: 'Mallory', relationType: 'rivals', publicState: 'hostile', hiddenState: null, conflictPoint: null, emotionalArc: null, status: 'active' },
  { id: 'rel-inactive', projectId: 'project-1', characterAName: 'Alice', characterBName: 'Bob', relationType: 'old', publicState: 'archived', hiddenState: null, conflictPoint: null, emotionalArc: null, status: 'archived' },
];

const timelineRows = [
  { id: 'event-prev', projectId: 'project-1', chapterNo: 2, title: 'Alice earns a marker', eventTime: 'chapter 2', locationName: 'Market', participants: ['Alice'], cause: 'risk taken', result: 'gains marker', impactScope: 'local', isPublic: false, knownBy: ['Alice'], unknownBy: ['Bob'], eventStatus: 'active' },
  { id: 'event-current-active', projectId: 'project-1', chapterNo: 3, title: 'Current active should not be verified before writing', eventTime: 'chapter 3', locationName: 'Market', participants: ['Alice'], cause: 'current', result: 'current', impactScope: 'local', isPublic: false, knownBy: ['Alice'], unknownBy: [], eventStatus: 'active' },
  { id: 'event-current-planned', projectId: 'project-1', chapterNo: 3, title: 'Alice spends the marker', eventTime: 'chapter 3', locationName: 'Market', participants: ['Alice', 'Bob'], cause: 'need access', result: 'planned bargain', impactScope: 'local', isPublic: false, knownBy: ['Alice'], unknownBy: ['Bob'], eventStatus: 'planned' },
  { id: 'event-future', projectId: 'project-1', chapterNo: 4, title: 'Future reveal', eventTime: 'chapter 4', locationName: 'Market', participants: ['Alice'], cause: 'future', result: 'future', impactScope: 'book', isPublic: false, knownBy: ['Alice'], unknownBy: ['Bob'], eventStatus: 'active' },
  { id: 'event-location', projectId: 'project-1', chapterNo: 2, title: 'Market closes early', eventTime: 'chapter 2', locationName: 'Market', participants: [], cause: 'curfew', result: 'deadline', impactScope: 'location', isPublic: true, knownBy: [], unknownBy: [], eventStatus: 'active' },
  { id: 'event-other-project', projectId: 'project-2', chapterNo: 2, title: 'Wrong project event', eventTime: 'chapter 2', locationName: 'Market', participants: ['Alice'], cause: 'wrong', result: 'wrong', impactScope: 'other', isPublic: true, knownBy: [], unknownBy: [], eventStatus: 'active' },
];

const lorebookRows = [
  { id: 'lore-market', projectId: 'project-1', title: 'Market', entryType: 'location', summary: 'A debt market.', content: 'The market only accepts debt markers.', tags: ['place'], status: 'active' },
  { id: 'lore-key', projectId: 'project-1', title: 'Silver key', entryType: 'item', summary: 'A key.', content: 'The key opens the back gate.', tags: ['item'], status: 'active' },
  { id: 'lore-rule', projectId: 'project-1', title: 'Debt rule', entryType: 'rule', summary: 'Debt must be witnessed.', content: 'All debt exchanges require witnesses.', tags: ['rule'], status: 'active' },
  { id: 'lore-archived', projectId: 'project-1', title: 'Market', entryType: 'location', summary: 'Old market.', content: 'Archived lore.', tags: [], status: 'archived' },
  { id: 'lore-other-project', projectId: 'project-2', title: 'Market', entryType: 'location', summary: 'Wrong project.', content: 'Wrong project lore.', tags: [], status: 'active' },
];

const foreshadowRows = [
  { id: 'foreshadow-window', projectId: 'project-1', chapterNo: null, title: 'Debt witness', detail: 'A witness will matter soon.', status: 'planted', scope: 'cross_chapter', firstSeenChapterNo: 1, lastSeenChapterNo: 4 },
  { id: 'foreshadow-planned', projectId: 'project-1', chapterNo: 3, title: 'Hidden key', detail: 'The key should be planted now.', status: 'planned', scope: 'chapter', firstSeenChapterNo: 3, lastSeenChapterNo: 3 },
  { id: 'foreshadow-future', projectId: 'project-1', chapterNo: null, title: 'Future clue', detail: 'Future clue must not leak.', status: 'planned', scope: 'cross_chapter', firstSeenChapterNo: 5, lastSeenChapterNo: 6 },
  { id: 'foreshadow-old', projectId: 'project-1', chapterNo: null, title: 'Expired clue', detail: 'Outside window.', status: 'planted', scope: 'cross_chapter', firstSeenChapterNo: 1, lastSeenChapterNo: 2 },
  { id: 'foreshadow-other-project', projectId: 'project-2', chapterNo: 3, title: 'Wrong project clue', detail: 'Wrong project.', status: 'planned', scope: 'chapter', firstSeenChapterNo: 3, lastSeenChapterNo: 3 },
];

function createPrisma() {
  return {
    chapter: {
      async findFirst(args: { where: Record<string, unknown> }) {
        return chapterRows.find((row) => {
          if (args.where.id && row.id !== args.where.id) return false;
          if (args.where.projectId && row.projectId !== args.where.projectId) return false;
          if (args.where.chapterNo && row.chapterNo !== args.where.chapterNo) return false;
          return true;
        }) ?? null;
      },
    },
    characterStateSnapshot: { async findMany() { return stateRows; } },
    relationshipEdge: { async findMany() { return relationshipRows; } },
    timelineEvent: { async findMany() { return timelineRows; } },
    lorebookEntry: { async findMany() { return lorebookRows; } },
    foreshadowTrack: { async findMany() { return foreshadowRows; } },
  };
}

function createService() {
  return new StateSliceService(createPrisma() as never);
}

test('collect_state_slice returns structured participant state and separates verified from planned facts', async () => {
  const output = await createService().collect({
    projectId: 'project-1',
    agentRunId: 'run-state-slice',
    chapterNo: 3,
    participants: ['Alice', 'Bob'],
    locations: ['Market'],
    items: ['Silver key'],
    rules: ['Debt rule'],
  }, 'collect_state_slice');

  assert.equal(output.target.chapterId, 'chapter-3');
  assert.deepEqual(output.selectors.participants, ['Alice', 'Bob']);
  assert.deepEqual(output.verified.characterStates.map((row) => row.id), ['state-alice-2', 'state-bob-1']);
  assert.deepEqual(output.verified.relationships.map((row) => row.id), ['rel-alice-bob']);
  assert.deepEqual(output.verified.timelineEvents.map((row) => row.id), ['event-prev', 'event-location']);
  assert.deepEqual(output.planned.timelineEvents.map((row) => row.id), ['event-current-planned']);
  assert.deepEqual(output.verified.lorebookEntries.map((row) => row.id), ['lore-market', 'lore-key', 'lore-rule']);
  assert.deepEqual(output.verified.foreshadowTracks.map((row) => row.id), ['foreshadow-window']);
  assert.deepEqual(output.planned.foreshadowTracks.map((row) => row.id), ['foreshadow-planned']);
  assert.equal(output.diagnostics.noFutureFacts, true);
  assert.equal(output.diagnostics.plannedAndVerifiedSeparated, true);
  assert.equal(output.sourceTrace.projectId, 'project-1');
  assert.equal(output.sourceTrace.originTool, 'collect_state_slice');
});

test('collect_state_slice does not invent participants when structured selectors are empty', async () => {
  const output = await createService().collect({
    projectId: 'project-1',
    chapterNo: 3,
  }, 'collect_state_slice');

  assert.deepEqual(output.selectors.participants, []);
  assert.deepEqual(output.verified.characterStates, []);
  assert.deepEqual(output.verified.relationships, []);
  assert.deepEqual(output.verified.timelineEvents, []);
  assert.equal(output.planned.timelineEvents.length, 1);
  assert.match(output.diagnostics.warnings.join('\n'), /No structured participants/);
});

test('collect_state_slice filters explicit future foreshadow ids instead of leaking them', async () => {
  const output = await createService().collect({
    projectId: 'project-1',
    chapterNo: 3,
    foreshadowIds: ['foreshadow-window', 'foreshadow-future'],
  }, 'collect_state_slice');

  assert.deepEqual(output.verified.foreshadowTracks.map((row) => row.id), ['foreshadow-window']);
  assert.deepEqual(output.planned.foreshadowTracks, []);
});

test('collect_state_slice rejects chapter targets outside the current project', async () => {
  await assert.rejects(
    () => createService().collect({ projectId: 'project-1', chapterId: 'chapter-other' }, 'collect_state_slice'),
    /chapterId is not in project/,
  );
});

test('collect_state_slice tool uses ToolContext projectId and exposes read-only manifest boundaries', async () => {
  const tool = new CollectStateSliceTool(createService());

  const output = await tool.run({ chapterNo: 3, participants: ['Alice'] }, context);

  assert.equal(output.sourceTrace.projectId, 'project-1');
  assert.equal(output.sourceTrace.agentRunId, 'run-state-slice');
  assert.equal(tool.requiresApproval, false);
  assert.deepEqual(tool.allowedModes, ['plan', 'act']);
  assert.deepEqual(tool.sideEffects, []);
  assert.equal(tool.manifest?.requiresApproval, false);
  assert.deepEqual(tool.manifest?.sideEffects, []);
  assert.equal(tool.inputSchema?.additionalProperties, false);
});

test('collect_state_slice tool requires a structured chapter target', async () => {
  const tool = new CollectStateSliceTool(createService());

  await assert.rejects(
    () => tool.run({ participants: ['Alice'] }, context),
    /requires chapterId or structured chapterNo/,
  );
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`collect state slice tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
