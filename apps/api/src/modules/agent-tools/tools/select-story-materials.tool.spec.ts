import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import { SelectStoryMaterialsTool } from './select-story-materials.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const toolContext: ToolContext = {
  agentRunId: 'run-select-story-materials',
  projectId: 'project-1',
  mode: 'plan',
  approved: false,
  outputs: {},
  policy: {},
};

function material(overrides: Record<string, unknown> = {}) {
  return {
    id: 'material-1',
    materialType: 'plot_unit',
    title: 'Costly access unit',
    platformTarget: 'test-platform',
    genreTags: ['fantasy'],
    summary: 'A plot unit where access is gained by spending leverage and raising future risk.',
    structure: { entryState: 'fragile leverage', localGoal: 'gain access' },
    fitCriteria: { chapterPosition: ['early-middle'] },
    risks: ['Avoid copying source-specific names.'],
    sourceNoteIds: ['note-1'],
    sourceTrace: { sourceType: 'story_material_preview' },
    status: 'active',
    ...overrides,
  };
}

function validSelection(overrides: Record<string, unknown> = {}) {
  return {
    selectedIds: ['material-1'],
    reasons: [{
      storyMaterialId: 'material-1',
      reason: 'It fits the target chapter pressure.',
      usage: 'Adapt the structure into current characters and local stakes.',
    }],
    risks: ['Do not copy source-note surface details.'],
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

function createService(rows = [material()]) {
  const calls: Array<{ projectId: string; query: Record<string, unknown> }> = [];
  return {
    calls,
    async list(projectId: string, query: Record<string, unknown>) {
      calls.push({ projectId, query });
      return rows.filter((row) => {
        if (query.status && row.status !== query.status) return false;
        if (query.materialType && row.materialType !== query.materialType) return false;
        return true;
      });
    },
  };
}

function createTool(response: unknown | Error = validSelection(), rows = [material()]) {
  const llm = createLlm(response);
  const service = createService(rows);
  return { tool: new SelectStoryMaterialsTool(llm as never, service as never), llm, service };
}

test('select_story_materials reads active candidates and returns LLM-selected materials', async () => {
  const { tool, llm, service } = createTool();

  const output = await tool.run({
    instruction: 'Use material library for chapter 3.',
    chapterNo: 3,
    materialTypes: ['plot_unit'],
    limit: 3,
    context: { chapterObjective: 'raise pressure' },
  }, toolContext);

  assert.deepEqual(service.calls, [{ projectId: 'project-1', query: { materialType: 'plot_unit', status: 'active' } }]);
  assert.equal(llm.calls.length, 1);
  assert.equal(llm.calls[0].options.appStep, 'select_story_materials');
  assert.equal(output.selectedMaterials.length, 1);
  assert.equal(output.selectedMaterials[0].id, 'material-1');
  assert.equal(output.selectedMaterials[0].usage, 'Adapt the structure into current characters and local stakes.');
  assert.deepEqual(output.sourceTrace, [{ sourceType: 'story_material', sourceId: 'material-1', materialType: 'plot_unit' }]);
  assert.equal(output.diagnostics.limit, 3);
});

test('select_story_materials returns empty diagnostics without LLM when candidate pool is empty', async () => {
  const { tool, llm } = createTool(validSelection(), []);

  const output = await tool.run({ materialTypes: ['plot_unit'] }, toolContext);

  assert.equal(output.selectedMaterials.length, 0);
  assert.equal(output.diagnostics.emptyCandidatePool, true);
  assert.equal(llm.calls.length, 0);
});

test('select_story_materials enforces the maximum selection limit', async () => {
  const { tool } = createTool();

  await assert.rejects(
    () => tool.run({ limit: 6 }, toolContext),
    /limit must be an integer between 1 and 5/,
  );
});

test('select_story_materials fails when LLM selects too many ids', async () => {
  const rows = [1, 2, 3].map((index) => material({ id: `material-${index}` }));
  const { tool } = createTool({
    selectedIds: ['material-1', 'material-2', 'material-3'],
    reasons: [
      { storyMaterialId: 'material-1', reason: 'one', usage: 'use one' },
      { storyMaterialId: 'material-2', reason: 'two', usage: 'use two' },
      { storyMaterialId: 'material-3', reason: 'three', usage: 'use three' },
    ],
    risks: [],
  }, rows);

  await assert.rejects(
    () => tool.run({ limit: 2 }, toolContext),
    /above limit 2/,
  );
});

test('select_story_materials fails when LLM selects an id outside the candidate pool', async () => {
  const { tool } = createTool(validSelection({ selectedIds: ['missing-id'], reasons: [{ storyMaterialId: 'missing-id', reason: 'bad', usage: 'bad' }] }));

  await assert.rejects(
    () => tool.run({}, toolContext),
    /outside the candidate pool/,
  );
});

test('select_story_materials fails when LLM omits reasons for selected ids', async () => {
  const { tool } = createTool(validSelection({ reasons: [] }));

  await assert.rejects(
    () => tool.run({}, toolContext),
    /missing reason for selected id/,
  );
});

test('select_story_materials allows zero selected ids with explicit LLM diagnostics', async () => {
  const { tool } = createTool({ selectedIds: [], reasons: [], risks: ['No material fits this quiet bridge chapter.'] });

  const output = await tool.run({}, toolContext);

  assert.equal(output.selectedMaterials.length, 0);
  assert.equal(output.diagnostics.selectedCount, 0);
  assert.deepEqual(output.risks, ['No material fits this quiet bridge chapter.']);
});

test('select_story_materials propagates LLM failure without fallback ids', async () => {
  const { tool, llm } = createTool(new Error('selection timeout'));

  await assert.rejects(
    () => tool.run({}, toolContext),
    /selection timeout/,
  );
  assert.equal(llm.calls.length, 1);
});

test('select_story_materials manifest exposes read-only boundaries', () => {
  const { tool } = createTool();

  assert.equal(tool.requiresApproval, false);
  assert.deepEqual(tool.sideEffects, []);
  assert.deepEqual(tool.allowedModes, ['plan', 'act']);
  assert.equal(tool.manifest?.requiresApproval, false);
  assert.deepEqual(tool.manifest?.sideEffects, []);
  assert.equal(tool.outputSchema?.required?.includes('selectedMaterials'), true);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`select story materials tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
