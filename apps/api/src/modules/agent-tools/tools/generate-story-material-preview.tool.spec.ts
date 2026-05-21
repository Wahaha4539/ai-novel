import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import { GenerateStoryMaterialPreviewTool } from './generate-story-material-preview.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const toolContext: ToolContext = {
  agentRunId: 'run-story-material-preview',
  projectId: 'project-1',
  mode: 'plan',
  approved: false,
  outputs: {},
  policy: {},
};

function sourceNote(id = 'note-1') {
  return {
    id,
    title: 'Escalation note',
    noteType: 'plot_unit',
    content: 'A deconstruction note about entering a local goal, hitting pressure, and leaving with changed resources.',
    extractedSignals: { stateDelta: ['resource narrows'], function: 'escalation' },
    sourceTrace: { sourceType: 'deconstruction_note_preview' },
  };
}

function plotUnitStructure(overrides: Record<string, unknown> = {}) {
  return {
    entryState: 'The protagonist has a narrow local goal and fragile resources.',
    localGoal: 'Secure a short-term advantage without exposing the larger plan.',
    obstacles: ['A rival controls the visible route.'],
    escalationBeats: ['First path closes.', 'A costlier path opens.'],
    turningPoint: 'The protagonist spends a resource to change the local rules.',
    payoff: 'The goal is partly reached, but risk moves into the next chapter.',
    stateDelta: { resource: ['one tool is spent'], risk: ['rival attention rises'] },
    ...overrides,
  };
}

function microbeatStructure(overrides: Record<string, unknown> = {}) {
  return {
    beats: [{
      beatNo: 1,
      participants: ['protagonist', 'rival'],
      visibleAction: 'The protagonist trades a visible resource for access.',
      obstacle: 'The rival controls the access point.',
      immediateResult: 'The protagonist enters but loses bargaining leverage.',
      stateDelta: { resource: ['one resource spent'], position: ['access gained'] },
    }],
    ...overrides,
  };
}

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    materialType: 'plot_unit',
    title: 'Costly access unit',
    platformTarget: 'test-platform',
    genreTags: ['fantasy'],
    summary: 'A portable plot unit where short-term access is gained by spending a visible resource and raising future risk.',
    structure: plotUnitStructure(),
    fitCriteria: { chapterPosition: ['early-middle'], relationPressure: ['rival'] },
    risks: ['Avoid copying any concrete scene names from source notes.'],
    sourceNoteIds: ['note-1'],
    ...overrides,
  };
}

function validLlmOutput(overrides: Record<string, unknown> = {}) {
  return {
    candidates: [candidate()],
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

function createService(rows = [sourceNote()], reject?: Error) {
  const calls: Array<{ projectId: string; noteId: string }> = [];
  return {
    calls,
    async getDeconstructionNote(projectId: string, noteId: string) {
      calls.push({ projectId, noteId });
      if (reject) throw reject;
      const row = rows.find((item) => item.id === noteId);
      if (!row) throw new Error(`DeconstructionNote not found: ${noteId}`);
      return row;
    },
  };
}

function createTool(response: unknown | Error = validLlmOutput(), rows = [sourceNote()], reject?: Error) {
  const llm = createLlm(response);
  const service = createService(rows, reject);
  return { tool: new GenerateStoryMaterialPreviewTool(llm as never, service as never), llm, service };
}

test('generate_story_material_preview reads source notes by project and returns StoryMaterial candidates', async () => {
  const { tool, llm, service } = createTool();

  const output = await tool.run({
    deconstructionNoteIds: ['note-1'],
    instruction: 'Generate one plot unit.',
    materialTypes: ['plot_unit'],
    targetCount: 1,
  }, toolContext);

  assert.equal(service.calls.length, 1);
  assert.deepEqual(service.calls[0], { projectId: 'project-1', noteId: 'note-1' });
  assert.equal(output.candidates.length, 1);
  assert.equal(output.candidates[0].materialType, 'plot_unit');
  assert.equal(output.candidates[0].sourceNoteIds[0], 'note-1');
  assert.equal(output.candidates[0].sourceTrace.originTool, 'generate_story_material_preview');
  assert.equal(output.writePlan.requiresApprovalBeforePersist, true);
  assert.equal(llm.calls[0].options.appStep, 'generate_story_material_preview');
  assert.match(llm.calls[0].messages[0].content, /Do not generate chapter prose/);
  assert.match(llm.calls[0].messages[0].content, /stateDelta must be a JSON object, never a string/);
});

test('generate_story_material_preview accepts inline deconstructionNotes', async () => {
  const { tool, service } = createTool(validLlmOutput());

  const output = await tool.run({
    deconstructionNotes: [sourceNote()],
    materialTypes: ['plot_unit'],
  }, toolContext);

  assert.equal(service.calls.length, 0);
  assert.equal(output.diagnostics.sourceNoteCount, 1);
});

test('generate_story_material_preview fails when LLM returns fewer candidates than requested', async () => {
  const { tool } = createTool({ candidates: [candidate()] });

  await assert.rejects(
    () => tool.run({ deconstructionNotes: [sourceNote()], targetCount: 2, materialTypes: ['plot_unit'] }, toolContext),
    /fewer than requested 2/,
  );
});

test('generate_story_material_preview fails when summary is missing', async () => {
  const { tool } = createTool(validLlmOutput({ candidates: [candidate({ summary: '   ' })] }));

  await assert.rejects(
    () => tool.run({ deconstructionNotes: [sourceNote()], materialTypes: ['plot_unit'] }, toolContext),
    /summary must be a non-empty string/,
  );
});

test('generate_story_material_preview fails when plot_unit escalationBeats are missing', async () => {
  const { tool } = createTool(validLlmOutput({
    candidates: [candidate({ structure: plotUnitStructure({ escalationBeats: [] }) })],
  }));

  await assert.rejects(
    () => tool.run({ deconstructionNotes: [sourceNote()], materialTypes: ['plot_unit'] }, toolContext),
    /structure\.escalationBeats must be a non-empty array/,
  );
});

test('generate_story_material_preview fails when plot_unit stateDelta is a string', async () => {
  const { tool } = createTool(validLlmOutput({
    candidates: [candidate({ structure: plotUnitStructure({ stateDelta: 'risk increases later' }) })],
  }));

  await assert.rejects(
    () => tool.run({ deconstructionNotes: [sourceNote()], materialTypes: ['plot_unit'] }, toolContext),
    /structure\.stateDelta must be an object/,
  );
});

test('generate_story_material_preview fails when microbeat_tree beat action is missing', async () => {
  const { tool } = createTool(validLlmOutput({
    candidates: [candidate({
      materialType: 'microbeat_tree',
      title: 'Microbeat access tree',
      structure: microbeatStructure({
        beats: [{
          beatNo: 1,
          participants: ['protagonist'],
          visibleAction: '   ',
          obstacle: 'A rival blocks access.',
          immediateResult: 'The protagonist spends a resource.',
          stateDelta: { resource: ['spent'] },
        }],
      }),
    })],
  }));

  await assert.rejects(
    () => tool.run({ deconstructionNotes: [sourceNote()], materialTypes: ['microbeat_tree'] }, toolContext),
    /visibleAction must be a non-empty string/,
  );
});

test('generate_story_material_preview fails when sourceNoteIds are outside the input notes', async () => {
  const { tool } = createTool(validLlmOutput({ candidates: [candidate({ sourceNoteIds: ['note-outside'] })] }));

  await assert.rejects(
    () => tool.run({ deconstructionNotes: [sourceNote()], materialTypes: ['plot_unit'] }, toolContext),
    /sourceNoteIds include ids outside the input notes/,
  );
});

test('generate_story_material_preview propagates source ownership errors', async () => {
  const { tool, llm } = createTool(validLlmOutput(), [], new Error('DeconstructionNote not found: note-1'));

  await assert.rejects(
    () => tool.run({ deconstructionNoteIds: ['note-1'], materialTypes: ['plot_unit'] }, toolContext),
    /DeconstructionNote not found/,
  );
  assert.equal(llm.calls.length, 0);
});

test('generate_story_material_preview propagates LLM timeout without fallback materials', async () => {
  const { tool, llm } = createTool(new Error('LLM timeout'));

  await assert.rejects(
    () => tool.run({ deconstructionNotes: [sourceNote()], materialTypes: ['plot_unit'] }, toolContext),
    /LLM timeout/,
  );
  assert.equal(llm.calls.length, 1);
});

test('generate_story_material_preview manifest exposes preview-only boundaries', () => {
  const { tool } = createTool();

  assert.equal(tool.requiresApproval, false);
  assert.deepEqual(tool.sideEffects, []);
  assert.deepEqual(tool.allowedModes, ['plan', 'act']);
  assert.equal(tool.manifest?.requiresApproval, false);
  assert.deepEqual(tool.manifest?.sideEffects, []);
  assert.equal(tool.outputSchema?.required?.includes('writePlan'), true);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`generate story material preview tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
