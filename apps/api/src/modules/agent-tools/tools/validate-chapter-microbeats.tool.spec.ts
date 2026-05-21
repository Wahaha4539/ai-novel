import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import type { ChapterMicroBeat } from './chapter-craft-brief-contracts';
import type { GenerateChapterMicrobeatPreviewOutput } from './generate-chapter-microbeat-preview.tool';
import { ValidateChapterMicrobeatsTool } from './validate-chapter-microbeats.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const toolContext: ToolContext = {
  agentRunId: 'run-validate-microbeats',
  projectId: 'project-1',
  mode: 'plan',
  approved: false,
  outputs: {},
  policy: {},
};

function microBeat(beatNo: number, overrides: Record<string, unknown> = {}): ChapterMicroBeat {
  return {
    beatNo,
    participants: ['Lin', 'Shen'],
    visibleAction: `Lin executes archive pressure beat ${beatNo}.`,
    obstacle: 'The patrol closes the obvious route.',
    immediateResult: `Proof advances and risk rises at beat ${beatNo}.`,
    stateDelta: { risk: [`patrol pressure rises at beat ${beatNo}`] },
    proseFunction: beatNo === 1 ? 'action' : 'reveal',
    ...overrides,
  } as ChapterMicroBeat;
}

function materialRef() {
  return {
    storyMaterialId: 'material-1',
    materialType: 'plot_unit',
    role: 'adapted_plot_unit',
    usage: 'Use costly access as an action chain, not as prose.',
    sourceTrace: { sourceType: 'story_material' },
  };
}

function preview(overrides: Partial<GenerateChapterMicrobeatPreviewOutput> = {}): GenerateChapterMicrobeatPreviewOutput {
  const microBeats = [microBeat(1), microBeat(2)];
  return {
    microBeats,
    materialRefs: [materialRef()],
    risks: [],
    diagnostics: {
      targetCount: 2,
      returnedCount: 2,
      sceneCardCount: 0,
      storyMaterialCandidateCount: 1,
    },
    sourceTrace: {
      sourceType: 'chapter_microbeat_preview',
      originTool: 'generate_chapter_microbeat_preview',
      agentRunId: 'run-preview',
      volumeNo: 1,
      chapterNo: 3,
      materialRefs: [materialRef()],
    },
    writePlan: {
      mode: 'preview_only',
      target: 'Chapter.craftBrief.microBeats',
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
    risks: ['Keep state coverage visible.'],
    beatReviews: [
      { beatNo: 1, valid: true, issues: [], risks: [] },
      { beatNo: 2, valid: true, issues: [], risks: [] },
    ],
    ...overrides,
  };
}

function invalidRubric(message = 'Beat lacks executable action.') {
  return {
    valid: false,
    issues: [],
    risks: ['Regenerate beat 1.'],
    beatReviews: [
      {
        beatNo: 1,
        valid: false,
        issues: [{ severity: 'error', code: 'LOW_ACTION_DENSITY', message, beatNo: 1 }],
        risks: ['Beat 1 leaves too much prose invention space.'],
      },
      { beatNo: 2, valid: true, issues: [], risks: [] },
    ],
  };
}

function regeneratedOutput() {
  return {
    microBeats: [
      microBeat(1, { visibleAction: 'Lin locks the ledger into a decoy box while Shen names the patrol route.' }),
      microBeat(2, { visibleAction: 'Shen redirects the patrol by exposing a smaller clue.' }),
    ],
    risks: [],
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

function createTool(responses: Array<unknown | Error> | unknown | Error = validRubric()) {
  const llm = createLlm(responses);
  return { tool: new ValidateChapterMicrobeatsTool(llm as never), llm };
}

test('validate_chapter_microbeats accepts complete preview when rubric is valid', async () => {
  const { tool, llm } = createTool();

  const output = await tool.run({ preview: preview(), taskContext: { chapterNo: 3 } }, toolContext);

  assert.equal(output.valid, true);
  assert.equal(output.microBeats.length, 2);
  assert.equal(output.materialRefs[0].storyMaterialId, 'material-1');
  assert.equal(output.regenerated, false);
  assert.equal(output.attempts, 1);
  assert.deepEqual(output.writeGate.nextRequiredTools, ['persist_chapter_microbeats']);
  assert.equal(output.sourceTrace.originTool, 'validate_chapter_microbeats');
  assert.equal(llm.calls[0].options.appStep, 'validate_chapter_microbeats_rubric');
  assert.match(llm.calls[0].messages[0].content, /Do not use keyword blacklists/);
});

test('validate_chapter_microbeats fails structure validation before rubric', async () => {
  const { tool, llm } = createTool();

  await assert.rejects(
    () => tool.run({ microBeats: [microBeat(1, { participants: [] })] }, toolContext),
    /participants is required/,
  );
  assert.equal(llm.calls.length, 0);
});

test('validate_chapter_microbeats propagates rubric LLM timeout', async () => {
  const { tool, llm } = createTool(new Error('rubric timeout'));

  await assert.rejects(
    () => tool.run({ preview: preview() }, toolContext),
    /rubric timeout/,
  );
  assert.equal(llm.calls.length, 1);
});

test('validate_chapter_microbeats regenerates once when rubric fails and accepts regenerated beats', async () => {
  const { tool, llm } = createTool([
    invalidRubric(),
    regeneratedOutput(),
    validRubric(),
  ]);

  const output = await tool.run({ preview: preview() }, toolContext);

  assert.equal(output.valid, true);
  assert.equal(output.regenerated, true);
  assert.equal(output.attempts, 2);
  assert.match(output.microBeats[0].visibleAction, /decoy box/);
  assert.deepEqual(llm.calls.map((call) => call.options.appStep), [
    'validate_chapter_microbeats_rubric',
    'validate_chapter_microbeats_regenerate',
    'validate_chapter_microbeats_regenerated_rubric',
  ]);
});

test('validate_chapter_microbeats fails when regenerated beats still fail rubric with beatNo diagnostics', async () => {
  const { tool } = createTool([
    invalidRubric('Beat 1 is too abstract.'),
    regeneratedOutput(),
    invalidRubric('Beat 1 still lacks an immediate state change.'),
  ]);

  await assert.rejects(
    () => tool.run({ preview: preview() }, toolContext),
    /beat 1: Beat 1 still lacks an immediate state change/,
  );
});

test('validate_chapter_microbeats fails immediately when regeneration is disabled', async () => {
  const { tool, llm } = createTool(invalidRubric('Beat 1 needs denser action.'));

  await assert.rejects(
    () => tool.run({ preview: preview(), allowRegenerate: false }, toolContext),
    /beat 1: Beat 1 needs denser action/,
  );
  assert.equal(llm.calls.length, 1);
});

test('validate_chapter_microbeats rejects invalid rubric shape instead of guessing quality', async () => {
  const { tool } = createTool({
    valid: true,
    issues: [],
    risks: [],
    beatReviews: [{ beatNo: 1, valid: true, issues: [], risks: [] }],
  });

  await assert.rejects(
    () => tool.run({ preview: preview() }, toolContext),
    /one review per microBeat/,
  );
});

test('validate_chapter_microbeats does not add keyword blacklist behavior before rubric', async () => {
  const { tool } = createTool(validRubric());
  const riskyText = [
    microBeat(1, { visibleAction: 'This line mentions AI smell but backend must wait for LLM rubric.' }),
    microBeat(2),
  ];

  const output = await tool.run({ microBeats: riskyText }, toolContext);

  assert.equal(output.valid, true);
  assert.equal(output.microBeats[0].visibleAction, riskyText[0].visibleAction);
});

test('validate_chapter_microbeats manifest exposes preview-only validation boundaries', () => {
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
  console.log(`validate chapter microbeats tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
