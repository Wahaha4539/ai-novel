import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import type { DeconstructionNotePreviewCandidate, GenerateDeconstructionNotePreviewOutput } from './generate-deconstruction-note-preview.tool';
import { PersistDeconstructionNoteTool } from './persist-deconstruction-note.tool';
import type { ValidateDeconstructionNoteOutput } from './validate-deconstruction-note.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function context(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    agentRunId: 'run-persist-deconstruction-note',
    projectId: 'project-1',
    mode: 'act',
    approved: true,
    outputs: {},
    policy: {},
    ...overrides,
  };
}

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
    },
    sourceTrace: {
      sourceType: 'deconstruction_note_preview',
      originTool: 'generate_deconstruction_note_preview',
      agentRunId: 'run-source',
      candidateIndex: 0,
      comparableWorkId: 'work-1',
      sourceDocument: {
        documentId: 'doc-1',
        diagnostics: { truncated: true },
      },
      inputDigest: {
        sourceTextLength: 100,
        sourceTextUsedLength: 80,
        sourceTextTruncated: true,
        analysisKeys: ['pacing'],
      },
    },
    status: 'draft',
    ...overrides,
  };
}

function preview(candidates: DeconstructionNotePreviewCandidate[] = [candidate()]): GenerateDeconstructionNotePreviewOutput {
  return {
    candidates,
    diagnostics: {
      targetCount: candidates.length,
      returnedCount: candidates.length,
      sourceTextLength: 100,
      promptSourceTextLength: 80,
      sourceTextTruncated: true,
    },
    writePlan: {
      mode: 'preview_only',
      target: 'DeconstructionNote',
      requiresValidation: true,
      requiresApprovalBeforePersist: true,
    },
  };
}

function validation(overrides: Partial<ValidateDeconstructionNoteOutput> = {}): ValidateDeconstructionNoteOutput {
  return {
    valid: true,
    acceptedCandidateIds: ['deconstruction_note_1_abcd'],
    rejectedCandidateIds: [],
    results: [{
      candidateId: 'deconstruction_note_1_abcd',
      title: 'Abstract pressure ladder',
      noteType: 'plot_unit',
      status: 'accepted',
      issues: [],
      risks: ['Review source trace before material generation.'],
    }],
    issues: [],
    risks: ['Review source trace before material generation.'],
    writeGate: {
      readyToPersist: true,
      nextRequiredTools: ['persist_deconstruction_note'],
      requiresApprovalBeforePersist: true,
    },
    ...overrides,
  };
}

function createService(reject?: Error) {
  const calls: Array<{ projectId: string; dto: Record<string, unknown> }> = [];
  return {
    calls,
    async createDeconstructionNote(projectId: string, dto: Record<string, unknown>) {
      calls.push({ projectId, dto });
      if (reject) throw reject;
      return {
        id: 'note-1',
        projectId,
        title: dto.title,
        noteType: dto.noteType,
        status: dto.status ?? 'draft',
        sourceTrace: dto.sourceTrace,
      };
    },
  };
}

function createTool(reject?: Error) {
  const service = createService(reject);
  return { tool: new PersistDeconstructionNoteTool(service as never), service };
}

test('persist_deconstruction_note writes accepted candidates with project-scoped service call and enriched sourceTrace', async () => {
  const { tool, service } = createTool();

  const output = await tool.run({ preview: preview(), validation: validation() }, context());

  assert.equal(output.persistedNotes.length, 1);
  assert.equal(output.persistedNotes[0].id, 'note-1');
  assert.deepEqual(output.diagnostics.requestedCandidateIds, ['deconstruction_note_1_abcd']);
  assert.equal(service.calls.length, 1);
  assert.equal(service.calls[0].projectId, 'project-1');
  assert.equal(service.calls[0].dto.comparableWorkId, 'work-1');
  assert.equal(service.calls[0].dto.title, 'Abstract pressure ladder');
  assert.equal((service.calls[0].dto.sourceTrace as any).persistedByTool, 'persist_deconstruction_note');
  assert.equal((service.calls[0].dto.sourceTrace as any).persistAgentRunId, 'run-persist-deconstruction-note');
  assert.deepEqual((service.calls[0].dto.sourceTrace as any).sourceDocument.diagnostics, { truncated: true });
  assert.deepEqual((service.calls[0].dto.sourceTrace as any).validation.risks, ['Review source trace before material generation.']);
});

test('persist_deconstruction_note rejects plan mode before writing', async () => {
  const { tool, service } = createTool();

  await assert.rejects(
    () => tool.run({ preview: preview(), validation: validation() }, context({ mode: 'plan' })),
    /requires act mode/,
  );
  assert.equal(service.calls.length, 0);
});

test('persist_deconstruction_note rejects missing approval before writing', async () => {
  const { tool, service } = createTool();

  await assert.rejects(
    () => tool.run({ preview: preview(), validation: validation() }, context({ approved: false })),
    /requires approved=true/,
  );
  assert.equal(service.calls.length, 0);
});

test('persist_deconstruction_note cannot persist rejected candidates', async () => {
  const { tool, service } = createTool();

  await assert.rejects(
    () => tool.run({
      preview: preview(),
      validation: validation({
        valid: false,
        acceptedCandidateIds: [],
        rejectedCandidateIds: ['deconstruction_note_1_abcd'],
        writeGate: { readyToPersist: false, nextRequiredTools: ['persist_deconstruction_note'], requiresApprovalBeforePersist: true },
      }),
      approvedCandidateIds: ['deconstruction_note_1_abcd'],
    }, context()),
    /at least one accepted candidate|not accepted by validation|cannot persist rejected candidates/,
  );
  assert.equal(service.calls.length, 0);
});

test('persist_deconstruction_note fails when approved candidate is absent from preview', async () => {
  const { tool, service } = createTool();

  await assert.rejects(
    () => tool.run({
      preview: preview([]),
      validation: validation(),
    }, context()),
    /candidate not found in preview/,
  );
  assert.equal(service.calls.length, 0);
});

test('persist_deconstruction_note supports explicitly approved accepted subset', async () => {
  const secondCandidate = candidate({ candidateId: 'deconstruction_note_2_efgh', title: 'Pacing handoff', noteType: 'pacing' });
  const { tool, service } = createTool();

  const output = await tool.run({
    preview: preview([candidate(), secondCandidate]),
    validation: validation({
      acceptedCandidateIds: ['deconstruction_note_1_abcd', 'deconstruction_note_2_efgh'],
      results: [
        ...validation().results,
        { candidateId: 'deconstruction_note_2_efgh', title: 'Pacing handoff', noteType: 'pacing', status: 'accepted', issues: [], risks: [] },
      ],
    }),
    approvedCandidateIds: ['deconstruction_note_2_efgh'],
  }, context());

  assert.equal(output.persistedNotes.length, 1);
  assert.equal(service.calls[0].dto.title, 'Pacing handoff');
});

test('persist_deconstruction_note propagates service ownership errors', async () => {
  const { tool } = createTool(new Error('ComparableWork not found in project: work-1'));

  await assert.rejects(
    () => tool.run({ preview: preview(), validation: validation() }, context()),
    /ComparableWork not found in project/,
  );
});

test('persist_deconstruction_note manifest exposes approval and side effects', () => {
  const { tool } = createTool();

  assert.deepEqual(tool.allowedModes, ['act']);
  assert.equal(tool.requiresApproval, true);
  assert.equal(tool.riskLevel, 'medium');
  assert.deepEqual(tool.sideEffects, ['writes DeconstructionNote rows']);
  assert.equal(tool.manifest?.requiresApproval, true);
  assert.deepEqual(tool.manifest?.sideEffects, ['writes DeconstructionNote rows']);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`persist deconstruction note tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
