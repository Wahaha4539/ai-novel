import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import type { StoryMaterialPreviewCandidate } from './generate-story-material-preview.tool';
import { PersistStoryMaterialTool } from './persist-story-material.tool';
import type { ValidateStoryMaterialOutput } from './validate-story-material.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function context(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    agentRunId: 'run-persist-story-material',
    projectId: 'project-1',
    mode: 'act',
    approved: true,
    outputs: {},
    policy: {},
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
    summary: 'A portable plot unit where access is gained by spending visible leverage and raising future risk.',
    structure: {
      entryState: 'The protagonist has fragile leverage.',
      localGoal: 'Gain access.',
      obstacles: ['A rival controls the route.'],
      escalationBeats: ['Cheap route closes.', 'Costly route opens.'],
      turningPoint: 'The protagonist spends leverage.',
      payoff: 'Access is gained and risk rises.',
      stateDelta: { resource: ['leverage spent'], risk: ['attention rises'] },
    },
    fitCriteria: { chapterPosition: ['early-middle'] },
    risks: ['Keep abstraction visible.'],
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

function validation(overrides: Partial<ValidateStoryMaterialOutput> = {}): ValidateStoryMaterialOutput {
  const baseCandidate = candidate();
  return {
    valid: true,
    acceptedCandidateIds: ['story_material_1_abcd'],
    rejectedCandidateIds: [],
    candidates: [baseCandidate],
    results: [{
      candidateId: 'story_material_1_abcd',
      title: 'Costly access unit',
      materialType: 'plot_unit',
      status: 'accepted',
      issues: [],
      risks: ['No blocking risk.'],
    }],
    issues: [],
    risks: ['No blocking risk.'],
    regenerated: false,
    attempts: 1,
    writeGate: {
      readyToPersist: true,
      nextRequiredTools: ['persist_story_material'],
      requiresApprovalBeforePersist: true,
    },
    ...overrides,
  };
}

function createService(reject?: Error) {
  const calls: Array<{ projectId: string; dto: Record<string, unknown> }> = [];
  return {
    calls,
    async create(projectId: string, dto: Record<string, unknown>) {
      calls.push({ projectId, dto });
      if (reject) throw reject;
      return {
        id: 'material-1',
        projectId,
        materialType: dto.materialType,
        title: dto.title,
        status: dto.status ?? 'active',
        sourceNoteIds: dto.sourceNoteIds,
        sourceTrace: dto.sourceTrace,
      };
    },
  };
}

function createTool(reject?: Error) {
  const service = createService(reject);
  return { tool: new PersistStoryMaterialTool(service as never), service };
}

test('persist_story_material writes accepted validation candidates with sourceTrace', async () => {
  const { tool, service } = createTool();

  const output = await tool.run({ validation: validation() }, context());

  assert.equal(output.persistedMaterials.length, 1);
  assert.equal(output.persistedMaterials[0].id, 'material-1');
  assert.deepEqual(output.diagnostics.requestedCandidateIds, ['story_material_1_abcd']);
  assert.equal(service.calls.length, 1);
  assert.equal(service.calls[0].projectId, 'project-1');
  assert.equal(service.calls[0].dto.materialType, 'plot_unit');
  assert.deepEqual(service.calls[0].dto.sourceNoteIds, ['note-1']);
  assert.equal((service.calls[0].dto.sourceTrace as any).persistedByTool, 'persist_story_material');
  assert.equal((service.calls[0].dto.sourceTrace as any).persistAgentRunId, 'run-persist-story-material');
  assert.deepEqual((service.calls[0].dto.sourceTrace as any).validation.risks, ['No blocking risk.']);
});

test('persist_story_material rejects plan mode before writing', async () => {
  const { tool, service } = createTool();

  await assert.rejects(
    () => tool.run({ validation: validation() }, context({ mode: 'plan' })),
    /requires act mode/,
  );
  assert.equal(service.calls.length, 0);
});

test('persist_story_material rejects missing approval before writing', async () => {
  const { tool, service } = createTool();

  await assert.rejects(
    () => tool.run({ validation: validation() }, context({ approved: false })),
    /requires approved=true/,
  );
  assert.equal(service.calls.length, 0);
});

test('persist_story_material cannot persist invalid validation output', async () => {
  const { tool, service } = createTool();

  await assert.rejects(
    () => tool.run({
      validation: validation({
        valid: false as never,
        acceptedCandidateIds: [],
        rejectedCandidateIds: ['story_material_1_abcd'],
      }),
    }, context()),
    /validation.valid must be true/,
  );
  assert.equal(service.calls.length, 0);
});

test('persist_story_material rejects approved ids not accepted by validation', async () => {
  const { tool, service } = createTool();

  await assert.rejects(
    () => tool.run({ validation: validation(), approvedCandidateIds: ['story_material_missing'] }, context()),
    /not accepted by validation/,
  );
  assert.equal(service.calls.length, 0);
});

test('persist_story_material persists explicitly approved accepted subset', async () => {
  const second = candidate({ candidateId: 'story_material_2_efgh', title: 'Pacing ladder', materialType: 'pacing_pattern' });
  const { tool, service } = createTool();

  const output = await tool.run({
    validation: validation({
      acceptedCandidateIds: ['story_material_1_abcd', 'story_material_2_efgh'],
      candidates: [candidate(), second],
      results: [
        ...validation().results,
        { candidateId: 'story_material_2_efgh', title: 'Pacing ladder', materialType: 'pacing_pattern', status: 'accepted', issues: [], risks: [] },
      ],
    }),
    approvedCandidateIds: ['story_material_2_efgh'],
  }, context());

  assert.equal(output.persistedMaterials.length, 1);
  assert.equal(service.calls[0].dto.title, 'Pacing ladder');
});

test('persist_story_material propagates StoryMaterialsService sourceNote ownership errors', async () => {
  const { tool } = createTool(new Error('sourceNoteIds are not available in project: note-1'));

  await assert.rejects(
    () => tool.run({ validation: validation() }, context()),
    /sourceNoteIds are not available in project/,
  );
});

test('persist_story_material manifest exposes approval and side effects', () => {
  const { tool } = createTool();

  assert.deepEqual(tool.allowedModes, ['act']);
  assert.equal(tool.requiresApproval, true);
  assert.equal(tool.riskLevel, 'medium');
  assert.deepEqual(tool.sideEffects, ['writes StoryMaterial rows']);
  assert.equal(tool.manifest?.requiresApproval, true);
  assert.deepEqual(tool.manifest?.sideEffects, ['writes StoryMaterial rows']);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`persist story material tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
