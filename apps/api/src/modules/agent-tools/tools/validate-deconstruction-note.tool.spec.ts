import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import type { DeconstructionNotePreviewCandidate, GenerateDeconstructionNotePreviewOutput } from './generate-deconstruction-note-preview.tool';
import { ValidateDeconstructionNoteTool } from './validate-deconstruction-note.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const toolContext: ToolContext = {
  agentRunId: 'run-validate-deconstruction-note',
  projectId: 'project-1',
  mode: 'plan',
  approved: false,
  outputs: {},
  policy: {},
};

function candidate(overrides: Partial<DeconstructionNotePreviewCandidate> = {}): DeconstructionNotePreviewCandidate {
  return {
    candidateId: 'deconstruction_note_1_abcd',
    title: 'Abstract pressure ladder',
    noteType: 'plot_unit',
    chapterRange: { start: 3, end: 6 },
    content: 'A protagonist enters a local goal, meets escalating social pressure, and leaves with changed resources and risk.',
    extractedSignals: {
      narrativeFunction: 'Builds a reusable escalation unit.',
      stateDelta: ['resources narrow', 'social risk rises'],
      adaptationNotes: ['Rewrite roles and setting before use.'],
    },
    sourceTrace: {
      sourceType: 'deconstruction_note_preview',
      originTool: 'generate_deconstruction_note_preview',
      agentRunId: 'run-source',
      candidateIndex: 0,
      inputDigest: {
        sourceTextLength: 80,
        sourceTextUsedLength: 80,
        sourceTextTruncated: false,
        analysisKeys: [],
      },
    },
    status: 'draft',
    ...overrides,
  };
}

function preview(overrides: Partial<GenerateDeconstructionNotePreviewOutput> = {}): GenerateDeconstructionNotePreviewOutput {
  return {
    candidates: [candidate()],
    diagnostics: {
      targetCount: 1,
      returnedCount: 1,
      sourceTextLength: 80,
      promptSourceTextLength: 80,
      sourceTextTruncated: false,
    },
    writePlan: {
      mode: 'preview_only',
      target: 'DeconstructionNote',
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
    risks: ['Keep abstraction review visible during persistence.'],
    candidateReviews: [{
      candidateId: 'deconstruction_note_1_abcd',
      valid: true,
      issues: [],
      risks: ['No blocking risk.'],
    }],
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

function createTool(response: unknown | Error = validRubric()) {
  const llm = createLlm(response);
  return { tool: new ValidateDeconstructionNoteTool(llm as never), llm };
}

test('validate_deconstruction_note accepts structurally complete candidates when rubric is valid', async () => {
  const { tool, llm } = createTool();

  const output = await tool.run({ preview: preview(), taskContext: { volumeNo: 1 } }, toolContext);

  assert.equal(output.valid, true);
  assert.deepEqual(output.acceptedCandidateIds, ['deconstruction_note_1_abcd']);
  assert.deepEqual(output.rejectedCandidateIds, []);
  assert.equal(output.results[0].status, 'accepted');
  assert.equal(output.writeGate.readyToPersist, true);
  assert.deepEqual(output.writeGate.nextRequiredTools, ['persist_deconstruction_note']);
  assert.equal(llm.calls.length, 1);
  assert.equal(llm.calls[0].options.appStep, 'validate_deconstruction_note_rubric');
  assert.match(llm.calls[0].messages[0].content, /Do not use keyword blacklists/);
});

test('validate_deconstruction_note fails structure validation when sourceTrace is missing', async () => {
  const badCandidate = candidate({ sourceTrace: {} as never });
  const { tool, llm } = createTool();

  await assert.rejects(
    () => tool.run({ candidates: [badCandidate] }, toolContext),
    /sourceTrace must be a non-empty object/,
  );
  assert.equal(llm.calls.length, 0);
});

test('validate_deconstruction_note fails structure validation when status is not draft', async () => {
  const badCandidate = candidate({ status: 'accepted' as never });
  const { tool, llm } = createTool();

  await assert.rejects(
    () => tool.run({ candidates: [badCandidate] }, toolContext),
    /status must be draft/,
  );
  assert.equal(llm.calls.length, 0);
});

test('validate_deconstruction_note returns rejected candidates from rubric errors instead of throwing', async () => {
  const { tool } = createTool(validRubric({
    valid: false,
    issues: [{ severity: 'error', code: 'TOO_CLOSE', message: 'The note is still too close to a comparable-work scene.', candidateId: 'deconstruction_note_1_abcd' }],
    candidateReviews: [{
      candidateId: 'deconstruction_note_1_abcd',
      valid: false,
      issues: [{ severity: 'error', code: 'TOO_CLOSE', message: 'Still too close.', targetRef: 'content' }],
      risks: ['Regenerate with stronger abstraction.'],
    }],
  }));

  const output = await tool.run({ preview: preview() }, toolContext);

  assert.equal(output.valid, false);
  assert.deepEqual(output.acceptedCandidateIds, []);
  assert.deepEqual(output.rejectedCandidateIds, ['deconstruction_note_1_abcd']);
  assert.equal(output.writeGate.readyToPersist, false);
  assert.equal(output.results[0].issues[0].code, 'TOO_CLOSE');
});

test('validate_deconstruction_note allows rubric warnings while preserving issues', async () => {
  const { tool } = createTool(validRubric({
    valid: true,
    candidateReviews: [{
      candidateId: 'deconstruction_note_1_abcd',
      valid: true,
      issues: [{ severity: 'warning', code: 'BORDERLINE_ABSTRACT', message: 'Abstraction is usable but should be watched.' }],
      risks: ['Review before material generation.'],
    }],
  }));

  const output = await tool.run({ preview: preview() }, toolContext);

  assert.equal(output.valid, true);
  assert.deepEqual(output.acceptedCandidateIds, ['deconstruction_note_1_abcd']);
  assert.equal(output.results[0].issues[0].severity, 'warning');
});

test('validate_deconstruction_note does not add keyword blacklist behavior before rubric', async () => {
  const suspiciousText = candidate({
    content: 'This user note literally says copied line and same character name, but backend must wait for the LLM rubric.',
  });
  const { tool } = createTool(validRubric({
    valid: true,
    candidateReviews: [{
      candidateId: 'deconstruction_note_1_abcd',
      valid: true,
      issues: [],
      risks: ['Rubric explicitly accepted despite risky wording.'],
    }],
  }));

  const output = await tool.run({ candidates: [suspiciousText] }, toolContext);

  assert.equal(output.valid, true);
  assert.deepEqual(output.acceptedCandidateIds, ['deconstruction_note_1_abcd']);
});

test('validate_deconstruction_note fails when rubric structure is invalid', async () => {
  const { tool } = createTool({ issues: [] });

  await assert.rejects(
    () => tool.run({ preview: preview() }, toolContext),
    /rubric.valid must be boolean/,
  );
});

test('validate_deconstruction_note propagates rubric LLM failure', async () => {
  const { tool, llm } = createTool(new Error('rubric timeout'));

  await assert.rejects(
    () => tool.run({ preview: preview() }, toolContext),
    /rubric timeout/,
  );
  assert.equal(llm.calls.length, 1);
});

test('validate_deconstruction_note manifest exposes approval and side-effect boundaries', () => {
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
  console.log(`validate deconstruction note tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
