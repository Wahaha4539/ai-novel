import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import { GenerateDeconstructionNotePreviewTool } from './generate-deconstruction-note-preview.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const toolContext: ToolContext = {
  agentRunId: 'run-deconstruction-note',
  projectId: 'project-1',
  mode: 'plan',
  approved: false,
  outputs: {},
  policy: {},
};

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    title: 'Abstract pressure ladder',
    noteType: 'plot_unit',
    chapterRange: { start: 3, end: 6 },
    content: 'A protagonist enters a local goal, meets escalating social pressure, and leaves with changed resources and risk.',
    extractedSignals: {
      narrativeFunction: 'Builds a reusable escalation unit.',
      stateDelta: ['resources narrow', 'social risk rises'],
      adaptationNotes: ['Rewrite roles and setting before use.'],
    },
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

function createTool(response: unknown | Error = validLlmOutput()) {
  const llm = createLlm(response);
  return { tool: new GenerateDeconstructionNotePreviewTool(llm as never), llm };
}

test('generate_deconstruction_note_preview returns structured candidates with sourceTrace and write gate', async () => {
  const { tool, llm } = createTool();

  const output = await tool.run({
    sourceText: 'My reading notes about a compact escalation unit.',
    title: 'Reader note',
    noteTypeHint: 'plot_unit',
    comparableWorkId: 'work-1',
    targetCount: 1,
  }, toolContext);

  assert.equal(output.candidates.length, 1);
  assert.equal(output.candidates[0].title, 'Abstract pressure ladder');
  assert.equal(output.candidates[0].noteType, 'plot_unit');
  assert.equal(output.candidates[0].status, 'draft');
  assert.equal(output.candidates[0].sourceTrace.originTool, 'generate_deconstruction_note_preview');
  assert.equal(output.candidates[0].sourceTrace.agentRunId, 'run-deconstruction-note');
  assert.equal(output.candidates[0].sourceTrace.comparableWorkId, 'work-1');
  assert.equal(output.candidates[0].sourceTrace.inputDigest.noteTypeHint, 'plot_unit');
  assert.equal(output.writePlan.requiresApprovalBeforePersist, true);
  assert.equal(output.writePlan.requiresValidation, true);
  assert.equal(llm.calls.length, 1);
  assert.equal(llm.calls[0].options.appStep, 'generate_deconstruction_note_preview');
  assert.match(llm.calls[0].messages[0].content, /Do not output reusable prose, dialogue, or a copied plot passage/);
});

test('generate_deconstruction_note_preview fails when LLM returns fewer candidates than requested', async () => {
  const { tool } = createTool({ candidates: [candidate()] });

  await assert.rejects(
    () => tool.run({ sourceText: 'Notes with several observations.', targetCount: 2 }, toolContext),
    /fewer than requested 2/,
  );
});

test('generate_deconstruction_note_preview fails when required text fields are missing', async () => {
  const { tool } = createTool(validLlmOutput({ candidates: [candidate({ content: '   ' })] }));

  await assert.rejects(
    () => tool.run({ sourceText: 'Notes about a plot unit.' }, toolContext),
    /content must be a non-empty string/,
  );
});

test('generate_deconstruction_note_preview fails when extractedSignals is missing', async () => {
  const { tool } = createTool(validLlmOutput({ candidates: [candidate({ extractedSignals: {} })] }));

  await assert.rejects(
    () => tool.run({ sourceText: 'Notes about a plot unit.' }, toolContext),
    /extractedSignals must be a non-empty object/,
  );
});

test('generate_deconstruction_note_preview rejects unsupported noteType without semantic fallback', async () => {
  const { tool } = createTool(validLlmOutput({ candidates: [candidate({ noteType: 'romance_hook' })] }));

  await assert.rejects(
    () => tool.run({ sourceText: 'Notes about a plot unit.' }, toolContext),
    /noteType must be one of/,
  );
});

test('generate_deconstruction_note_preview marks long source text truncation in diagnostics', async () => {
  const { tool, llm } = createTool();
  const sourceText = `${'A'.repeat(12_100)}TAIL_SHOULD_NOT_BE_SENT`;

  const output = await tool.run({ sourceText }, toolContext);

  assert.equal(output.diagnostics.sourceTextTruncated, true);
  assert.equal(output.candidates[0].sourceTrace.inputDigest.sourceTextTruncated, true);
  assert.equal(output.diagnostics.sourceTextLength, sourceText.length);
  assert.equal(output.diagnostics.promptSourceTextLength, 12_000);
  assert.doesNotMatch(llm.calls[0].messages[1].content, /TAIL_SHOULD_NOT_BE_SENT/);
});

test('generate_deconstruction_note_preview accepts read_source_document-style input', async () => {
  const { tool, llm } = createTool();

  const output = await tool.run({
    sourceDocument: {
      documentId: 'doc-1',
      title: 'Uploaded notes',
      sourceText: 'FULL_SOURCE_TEXT_FROM_UPLOAD',
      excerpt: 'Structured user notes from an uploaded document.',
      diagnostics: { pagesRead: 2 },
      sourceTrace: { sourceType: 'upload' },
    },
  }, toolContext);

  assert.equal(output.candidates[0].sourceTrace.sourceDocument?.documentId, 'doc-1');
  assert.deepEqual(output.candidates[0].sourceTrace.sourceDocument?.diagnostics, { pagesRead: 2 });
  assert.match(llm.calls[0].messages[1].content, /FULL_SOURCE_TEXT_FROM_UPLOAD/);
});

test('generate_deconstruction_note_preview propagates LLM failure without fallback content', async () => {
  const { tool, llm } = createTool(new Error('LLM timeout'));

  await assert.rejects(
    () => tool.run({ sourceText: 'Notes about a plot unit.' }, toolContext),
    /LLM timeout/,
  );
  assert.equal(llm.calls.length, 1);
});

test('generate_deconstruction_note_preview manifest exposes approval and side-effect boundaries', () => {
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
  console.log(`generate deconstruction note preview tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
