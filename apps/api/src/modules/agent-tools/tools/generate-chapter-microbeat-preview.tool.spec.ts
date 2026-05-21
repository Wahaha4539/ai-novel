import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import { GenerateChapterMicrobeatPreviewTool } from './generate-chapter-microbeat-preview.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const toolContext: ToolContext = {
  agentRunId: 'run-microbeat-preview',
  projectId: 'project-1',
  mode: 'plan',
  approved: false,
  outputs: {},
  policy: {},
};

function sceneBeat(sceneArcId: string, scenePart: string) {
  return {
    sceneArcId,
    scenePart,
    location: 'Archive',
    participants: ['Lin'],
    localGoal: 'Verify the ledger before the patrol arrives.',
    visibleAction: 'Lin checks the ledger page against the seal.',
    obstacle: 'The patrol changes the archive access list.',
    turningPoint: 'The seal proves the rumor is tied to a public office.',
    partResult: 'The proof becomes useful but harder to hide.',
    sensoryAnchor: 'wet ink on the torn page',
  };
}

function completeCraftBrief(overrides: Record<string, unknown> = {}) {
  return {
    visibleGoal: 'Secure the ledger proof.',
    hiddenEmotion: 'Fear of losing the only evidence.',
    coreConflict: 'Keeping proof safe exposes the helper.',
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

function microBeat(beatNo: number, overrides: Record<string, unknown> = {}) {
  return {
    beatNo,
    participants: ['Lin', 'Shen'],
    visibleAction: `Lin moves proof step ${beatNo} through the archive pressure.`,
    obstacle: 'The patrol closes the obvious route.',
    immediateResult: `The proof advances while public risk rises at beat ${beatNo}.`,
    stateDelta: { risk: [`patrol pressure rises at beat ${beatNo}`] },
    proseFunction: beatNo === 1 ? 'action' : 'reveal',
    ...overrides,
  };
}

function storyMaterialCandidate() {
  return {
    id: 'material-1',
    materialType: 'plot_unit',
    title: 'Costly access unit',
    summary: 'A portable plot unit where access is gained by spending visible leverage and increasing future risk.',
    structure: {
      entryState: 'The protagonist has fragile leverage.',
      localGoal: 'Gain access without exposing the larger plan.',
      obstacles: ['A rival controls the visible route.'],
      escalationBeats: ['Cheap route closes.', 'Costly route opens.'],
      turningPoint: 'The protagonist spends leverage to change the local rules.',
      payoff: 'Access is gained while future risk increases.',
      stateDelta: { resource: ['leverage spent'], risk: ['rival attention rises'] },
    },
    fitCriteria: { chapterPosition: ['early-middle'] },
    risks: ['Keep the source abstract.'],
    sourceTrace: { sourceType: 'story_material' },
  };
}

function llmOutput(overrides: Record<string, unknown> = {}) {
  return {
    microBeats: [microBeat(1), microBeat(2)],
    materialRefs: [{
      storyMaterialId: 'material-1',
      materialType: 'plot_unit',
      role: 'adapted_plot_unit',
      usage: 'Use the costly access structure as an action chain, not as prose.',
    }],
    risks: ['Keep source abstraction visible.'],
    ...overrides,
  };
}

function createLlm(response: unknown | Error) {
  const calls: Array<{ messages: Array<{ role: string; content: string }>; options: Record<string, unknown> }> = [];
  return {
    calls,
    async chatJson(messages: Array<{ role: string; content: string }>, options: Record<string, unknown>) {
      calls.push({ messages, options });
      if (response instanceof Error) throw response;
      return {
        data: response,
        result: { text: JSON.stringify(response), model: 'mock-model', usage: { total_tokens: 10 }, elapsedMs: 1 },
      };
    },
  };
}

function createTool(response: unknown | Error = llmOutput()) {
  const llm = createLlm(response);
  return { tool: new GenerateChapterMicrobeatPreviewTool(llm as never), llm };
}

test('generate_chapter_microbeat_preview returns preview-only microBeats and material refs', async () => {
  const { tool, llm } = createTool();

  const output = await tool.run({
    craftBrief: completeCraftBrief(),
    storyMaterialCandidates: [storyMaterialCandidate()],
    sceneCards: [{ id: 'scene-card-1', sceneNo: 1, participants: ['Lin'], location: 'Archive' }],
    chapterNo: 3,
    volumeNo: 1,
    targetCount: 2,
  }, toolContext);

  assert.equal(output.microBeats.length, 2);
  assert.equal(output.materialRefs[0].storyMaterialId, 'material-1');
  assert.equal(output.sourceTrace.originTool, 'generate_chapter_microbeat_preview');
  assert.equal(output.sourceTrace.agentRunId, 'run-microbeat-preview');
  assert.equal(output.writePlan.mode, 'preview_only');
  assert.equal(output.writePlan.requiresApprovalBeforePersist, true);
  assert.equal(output.diagnostics.sceneCardCount, 1);
  assert.equal(output.diagnostics.storyMaterialCandidateCount, 1);
  assert.equal(llm.calls[0].options.appStep, 'generate_chapter_microbeat_preview');
  assert.match(llm.calls[0].messages[0].content, /Do not generate prose/);
  assert.match(llm.calls[0].messages[0].content, /materialRefs is mandatory/);
  const payload = JSON.parse(llm.calls[0].messages[1].content) as Record<string, unknown>;
  assert.deepEqual(payload.requiredMaterialRefIds, ['material-1']);
  assert.match(String(payload.materialRefsContract), /storyMaterialId/);
});

test('generate_chapter_microbeat_preview fails before LLM when craftBrief is missing', async () => {
  const { tool, llm } = createTool();

  await assert.rejects(
    () => tool.run({ targetCount: 2 }, toolContext),
    /requires an existing craftBrief/,
  );
  assert.equal(llm.calls.length, 0);
});

test('generate_chapter_microbeat_preview fails when LLM returns fewer beats than targetCount', async () => {
  const { tool } = createTool(llmOutput({ microBeats: [microBeat(1)] }));

  await assert.rejects(
    () => tool.run({ craftBrief: completeCraftBrief(), storyMaterialCandidates: [storyMaterialCandidate()], targetCount: 2 }, toolContext),
    /requires at least 2 item/,
  );
});

test('generate_chapter_microbeat_preview fails when a required beat field is missing', async () => {
  const { tool } = createTool(llmOutput({ microBeats: [microBeat(1), microBeat(2, { visibleAction: '   ' })] }));

  await assert.rejects(
    () => tool.run({ craftBrief: completeCraftBrief(), storyMaterialCandidates: [storyMaterialCandidate()], targetCount: 2 }, toolContext),
    /visibleAction is required/,
  );
});

test('generate_chapter_microbeat_preview fails when stateDelta is empty', async () => {
  const { tool } = createTool(llmOutput({ microBeats: [microBeat(1), microBeat(2, { stateDelta: {} })] }));

  await assert.rejects(
    () => tool.run({ craftBrief: completeCraftBrief(), storyMaterialCandidates: [storyMaterialCandidate()], targetCount: 2 }, toolContext),
    /stateDelta requires at least one state change/,
  );
});

test('generate_chapter_microbeat_preview rejects material refs without upstream candidates', async () => {
  const { tool } = createTool(llmOutput());

  await assert.rejects(
    () => tool.run({ craftBrief: completeCraftBrief(), targetCount: 2 }, toolContext),
    /materialRefs require upstream storyMaterialCandidates/,
  );
});

test('generate_chapter_microbeat_preview fails when material candidates are provided but refs are missing', async () => {
  const { tool } = createTool(llmOutput({ materialRefs: [] }));

  await assert.rejects(
    () => tool.run({ craftBrief: completeCraftBrief(), storyMaterialCandidates: [storyMaterialCandidate()], targetCount: 2 }, toolContext),
    /must return materialRefs when storyMaterialCandidates are provided/,
  );
});

test('generate_chapter_microbeat_preview propagates LLM timeout without fallback beats', async () => {
  const { tool, llm } = createTool(new Error('microBeat timeout'));

  await assert.rejects(
    () => tool.run({ craftBrief: completeCraftBrief(), targetCount: 2 }, toolContext),
    /microBeat timeout/,
  );
  assert.equal(llm.calls.length, 1);
});

test('generate_chapter_microbeat_preview manifest exposes preview-only boundaries', () => {
  const { tool } = createTool();

  assert.equal(tool.requiresApproval, false);
  assert.deepEqual(tool.sideEffects, []);
  assert.deepEqual(tool.allowedModes, ['plan', 'act']);
  assert.equal(tool.manifest?.requiresApproval, false);
  assert.deepEqual(tool.manifest?.sideEffects, []);
  assert.equal(tool.outputSchema?.required?.includes('writePlan'), true);
  assert.match(JSON.stringify(tool.manifest?.examples), /collect_chapter_context/);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`generate chapter microbeat preview tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
