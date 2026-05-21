import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import type { GenerateStoryMaterialPreviewOutput, StoryMaterialPreviewCandidate } from './generate-story-material-preview.tool';
import { ValidateStoryMaterialTool } from './validate-story-material.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const toolContext: ToolContext = {
  agentRunId: 'run-validate-story-material',
  projectId: 'project-1',
  mode: 'plan',
  approved: false,
  outputs: {},
  policy: {},
};

function plotUnitStructure(overrides: Record<string, unknown> = {}) {
  return {
    entryState: 'The protagonist has a local goal and fragile leverage.',
    localGoal: 'Gain access without exposing the larger plan.',
    obstacles: ['A rival controls the access point.'],
    escalationBeats: ['A cheap route closes.', 'A costly route opens.'],
    turningPoint: 'The protagonist spends visible leverage to change the local rules.',
    payoff: 'Access is gained while future risk increases.',
    stateDelta: { resource: ['leverage spent'], risk: ['rival attention rises'] },
    ...overrides,
  };
}

function candidate(overrides: Partial<StoryMaterialPreviewCandidate> = {}): StoryMaterialPreviewCandidate {
  return {
    candidateId: 'story_material_1_abcd',
    materialType: 'plot_unit',
    title: 'Costly access unit',
    platformTarget: 'test-platform',
    genreTags: ['fantasy'],
    summary: 'A portable plot unit where short-term access is gained by spending visible leverage and raising future risk.',
    structure: plotUnitStructure(),
    fitCriteria: { chapterPosition: ['early-middle'] },
    risks: ['Avoid copying concrete scene names from source notes.'],
    sourceNoteIds: ['note-1'],
    sourceTrace: {
      sourceType: 'story_material_preview',
      originTool: 'generate_story_material_preview',
      agentRunId: 'run-source',
      candidateIndex: 0,
      sourceNoteIds: ['note-1'],
      sourceNotes: [{ id: 'note-1', title: 'Escalation note', noteType: 'plot_unit' }],
      inputDigest: { materialTypes: ['plot_unit'], targetCount: 1 },
    },
    status: 'draft',
    ...overrides,
  };
}

function preview(overrides: Partial<GenerateStoryMaterialPreviewOutput> = {}): GenerateStoryMaterialPreviewOutput {
  return {
    candidates: [candidate()],
    diagnostics: { targetCount: 1, returnedCount: 1, sourceNoteCount: 1, sourceNoteIds: ['note-1'] },
    writePlan: {
      mode: 'preview_only',
      target: 'StoryMaterial',
      requiresValidation: true,
      requiresApprovalBeforePersist: true,
    },
    ...overrides,
  };
}

function validRubric(overrides: Record<string, unknown> = {}) {
  return {
    valid: true,
    issues: [],
    risks: ['Keep abstraction check visible.'],
    candidateReviews: [{
      candidateId: 'story_material_1_abcd',
      valid: true,
      issues: [],
      risks: ['No blocking risk.'],
    }],
    ...overrides,
  };
}

function regeneratedCandidate(overrides: Partial<StoryMaterialPreviewCandidate> = {}) {
  return {
    ...candidate(),
    title: 'Regenerated access unit',
    summary: 'A regenerated portable plot unit with clearer abstraction and no source-specific scene surface.',
    ...overrides,
  };
}

function createLlm(responses: Array<unknown | Error> | unknown | Error) {
  const queue = Array.isArray(responses) ? [...responses] : [responses];
  const calls: Array<{ messages: Array<{ role: string; content: string }>; options: Record<string, unknown> }> = [];
  return {
    calls,
    async chatJson(messages: Array<{ role: string; content: string }>, options: Record<string, unknown>) {
      calls.push({ messages, options });
      const response = queue.shift();
      if (response instanceof Error) throw response;
      return {
        data: response,
        result: { text: JSON.stringify(response), model: 'mock-model', usage: { total_tokens: 10 }, elapsedMs: 1 },
      };
    },
  };
}

function createService(existingIds = ['note-1'], reject?: Error) {
  const calls: Array<{ projectId: string; noteId: string }> = [];
  return {
    calls,
    async getDeconstructionNote(projectId: string, noteId: string) {
      calls.push({ projectId, noteId });
      if (reject) throw reject;
      if (!existingIds.includes(noteId)) throw new Error(`DeconstructionNote not found: ${noteId}`);
      return { id: noteId, title: 'Escalation note', noteType: 'plot_unit', content: 'Stored note.' };
    },
  };
}

function createTool(responses: Array<unknown | Error> | unknown | Error = validRubric(), existingIds = ['note-1'], reject?: Error) {
  const llm = createLlm(responses);
  const service = createService(existingIds, reject);
  return { tool: new ValidateStoryMaterialTool(llm as never, service as never), llm, service };
}

test('validate_story_material accepts complete candidates when rubric is valid', async () => {
  const { tool, llm, service } = createTool();

  const output = await tool.run({ preview: preview(), taskContext: { volumeNo: 1 } }, toolContext);

  assert.equal(output.valid, true);
  assert.deepEqual(output.acceptedCandidateIds, ['story_material_1_abcd']);
  assert.deepEqual(output.rejectedCandidateIds, []);
  assert.equal(output.regenerated, false);
  assert.equal(output.attempts, 1);
  assert.deepEqual(output.writeGate.nextRequiredTools, ['persist_story_material']);
  assert.deepEqual(service.calls, [{ projectId: 'project-1', noteId: 'note-1' }]);
  assert.equal(llm.calls[0].options.appStep, 'validate_story_material_rubric');
  assert.match(llm.calls[0].messages[0].content, /Do not use keyword blacklists/);
});

test('validate_story_material fails structure validation before rubric when structure is missing', async () => {
  const { tool, llm, service } = createTool();

  await assert.rejects(
    () => tool.run({ candidates: [candidate({ structure: {} })] }, toolContext),
    /structure must be a non-empty object/,
  );
  assert.equal(llm.calls.length, 0);
  assert.equal(service.calls.length, 0);
});

test('validate_story_material fails when sourceNoteIds are not in the project', async () => {
  const { tool, llm } = createTool(validRubric(), []);

  await assert.rejects(
    () => tool.run({ preview: preview() }, toolContext),
    /DeconstructionNote not found: note-1/,
  );
  assert.equal(llm.calls.length, 0);
});

test('validate_story_material regenerates once when rubric fails and accepts regenerated candidates', async () => {
  const firstRubric = validRubric({
    valid: false,
    candidateReviews: [{
      candidateId: 'story_material_1_abcd',
      valid: false,
      issues: [{ severity: 'error', code: 'TOO_CLOSE', message: 'The material is too close to the source note.', targetRef: 'summary' }],
      risks: ['Regenerate.'],
    }],
  });
  const { tool, llm } = createTool([
    firstRubric,
    { candidates: [regeneratedCandidate()] },
    validRubric(),
  ]);

  const output = await tool.run({ preview: preview() }, toolContext);

  assert.equal(output.valid, true);
  assert.equal(output.regenerated, true);
  assert.equal(output.attempts, 2);
  assert.equal(output.candidates[0].title, 'Regenerated access unit');
  assert.deepEqual(llm.calls.map((call) => call.options.appStep), [
    'validate_story_material_rubric',
    'validate_story_material_regenerate',
    'validate_story_material_regenerated_rubric',
  ]);
  assert.equal((output.candidates[0].sourceTrace as any).regeneratedByTool, 'validate_story_material');
});

test('validate_story_material fails when regenerated candidate still fails rubric', async () => {
  const invalidRubric = validRubric({
    valid: false,
    candidateReviews: [{
      candidateId: 'story_material_1_abcd',
      valid: false,
      issues: [{ severity: 'error', code: 'TOO_CLOSE', message: 'Still too close.', targetRef: 'structure' }],
      risks: ['Do not persist.'],
    }],
  });
  const { tool } = createTool([
    invalidRubric,
    { candidates: [regeneratedCandidate()] },
    invalidRubric,
  ]);

  await assert.rejects(
    () => tool.run({ preview: preview() }, toolContext),
    /rubric failed after one regeneration/,
  );
});

test('validate_story_material fails immediately when regeneration is disabled', async () => {
  const invalidRubric = validRubric({
    valid: false,
    issues: [{ severity: 'error', code: 'ABSTRACTION_LOW', message: 'Needs more abstraction.' }],
    candidateReviews: [],
  });
  const { tool, llm } = createTool(invalidRubric);

  await assert.rejects(
    () => tool.run({ preview: preview(), allowRegenerate: false }, toolContext),
    /rubric failed: Needs more abstraction/,
  );
  assert.equal(llm.calls.length, 1);
});

test('validate_story_material does not add keyword blacklist behavior before rubric', async () => {
  const riskyText = candidate({
    summary: 'This says copied scene name and same dialogue in plain text, but backend must wait for LLM rubric.',
  });
  const { tool } = createTool(validRubric());

  const output = await tool.run({ candidates: [riskyText] }, toolContext);

  assert.equal(output.valid, true);
  assert.deepEqual(output.acceptedCandidateIds, ['story_material_1_abcd']);
});

test('validate_story_material propagates rubric LLM timeout', async () => {
  const { tool, llm } = createTool(new Error('rubric timeout'));

  await assert.rejects(
    () => tool.run({ preview: preview() }, toolContext),
    /rubric timeout/,
  );
  assert.equal(llm.calls.length, 1);
});

test('validate_story_material manifest exposes preview-only boundaries', () => {
  const { tool } = createTool();

  assert.equal(tool.requiresApproval, false);
  assert.deepEqual(tool.sideEffects, []);
  assert.deepEqual(tool.allowedModes, ['plan', 'act']);
  assert.equal(tool.manifest?.requiresApproval, false);
  assert.deepEqual(tool.manifest?.sideEffects, []);
  assert.equal(tool.outputSchema?.required?.includes('writeGate'), true);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`validate story material tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
