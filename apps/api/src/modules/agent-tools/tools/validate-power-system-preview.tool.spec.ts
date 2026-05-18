import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import type { StoryBiblePreviewOutput } from './generate-story-bible-preview.tool';
import { ValidatePowerSystemPreviewTool } from './validate-power-system-preview.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const toolContext: ToolContext = {
  agentRunId: 'run-power-system',
  projectId: 'project-1',
  mode: 'plan',
  approved: false,
  outputs: {},
  policy: {},
};

function level(order: number) {
  return {
    name: `Level ${order}`,
    order,
    capabilityChange: `Capability changes at level ${order}.`,
    promotionRequirement: `Promotion requires visible action ${order}.`,
    failureCost: `Failure has cost ${order}.`,
    narrativeFunction: `Level ${order} has a plot role.`,
  };
}

function validPreview(overrides: Record<string, unknown> = {}): StoryBiblePreviewOutput {
  const candidate = {
    candidateId: 'psc_1',
    title: 'Oathfire System',
    entryType: 'power_system',
    summary: 'A power system based on oath-bound fire.',
    content: 'Complete prose for the Oathfire power system.',
    tags: ['power system'],
    triggerKeywords: ['Oathfire'],
    relatedEntityIds: [],
    priority: 70,
    impactAnalysis: 'Planned only.',
    relatedExistingFacts: [],
    lockedFactHandling: 'Does not overwrite locked facts.',
    sourceTrace: {
      sourceKind: 'planned_story_bible_asset' as const,
      originTool: 'generate_power_system_preview' as const,
      agentRunId: 'run-power-system',
      candidateIndex: 0,
      instruction: 'Design the power system.',
      focus: ['power_system'],
      contextSources: [],
    },
    metadata: {
      sourceKind: 'planned_story_bible_asset' as const,
      powerSystem: {
        source: 'Oaths bind fire to memory.',
        coreRule: 'Power grows only when the oath cost is paid in visible action.',
        levels: [level(1), level(2), level(3)],
        branches: [],
        costsAndLimits: ['Each use burns a remembered promise.'],
        forbiddenAbilities: [],
        societyImpact: ['Academies regulate oath witnesses.'],
        outlineFit: ['Early arcs use rank access as school conflict.'],
        plotRiskControls: ['High ranks require paid costs before solving conflicts.'],
      },
    },
    diffKey: { title: 'Oathfire System', entryType: 'power_system' },
    proposedFields: {
      title: 'Oathfire System',
      entryType: 'power_system',
      summary: 'A power system based on oath-bound fire.',
      content: 'Complete prose for the Oathfire power system.',
      tags: ['power system'],
      triggerKeywords: ['Oathfire'],
      relatedEntityIds: [],
      priority: 70,
    },
    ...overrides,
  } as StoryBiblePreviewOutput['candidates'][number];
  return {
    candidates: [candidate],
    assumptions: [],
    risks: [],
    writePlan: {
      mode: 'preview_only',
      target: 'LorebookEntry',
      sourceKind: 'planned_story_bible_asset',
      requiresValidation: true,
      requiresApprovalBeforePersist: true,
    },
  };
}

function validRubric(overrides: Record<string, unknown> = {}) {
  return {
    valid: true,
    issues: [],
    outlineCompatibility: { valid: true, notes: ['Fits the outline.'] },
    plotRiskReview: { valid: true, notes: ['Risks are controlled.'] },
    ...overrides,
  };
}

function createLlm(response: unknown | Error = validRubric()) {
  const calls: Array<{ messages: unknown; options: Record<string, unknown> }> = [];
  return {
    calls,
    async chatJson(messages: unknown, options: Record<string, unknown>) {
      calls.push({ messages, options });
      if (response instanceof Error) throw response;
      return {
        data: response,
        result: { text: JSON.stringify(response), model: 'mock-model', usage: { total_tokens: 12 }, elapsedMs: 1 },
      };
    },
  };
}

function createTool(response: unknown | Error = validRubric()) {
  const llm = createLlm(response);
  return { tool: new ValidatePowerSystemPreviewTool(llm as never), llm };
}

test('validate_power_system_preview passes complete preview and rubric', async () => {
  const { tool, llm } = createTool();

  const output = await tool.run({ preview: validPreview(), taskContext: { outline: 'academy war' } }, toolContext);

  assert.equal(output.valid, true);
  assert.equal(output.candidateId, 'psc_1');
  assert.equal(output.title, 'Oathfire System');
  assert.equal(output.writeGate.requiresApprovalBeforePersist, true);
  assert.deepEqual(output.writeGate.nextRequiredTools, ['validate_story_bible', 'persist_story_bible']);
  assert.equal(llm.calls.length, 1);
  assert.equal(llm.calls[0].options.appStep, 'validate_power_system_preview_rubric');
});

test('validate_power_system_preview fails when primary power_system candidate is missing', async () => {
  const { tool, llm } = createTool();
  const preview = validPreview({ entryType: 'setting' });

  await assert.rejects(
    () => tool.run({ preview }, toolContext),
    /entryType=power_system/,
  );
  assert.equal(llm.calls.length, 0);
});

test('validate_power_system_preview fails when levels are missing', async () => {
  const { tool, llm } = createTool();
  const preview = validPreview({
    metadata: {
      sourceKind: 'planned_story_bible_asset',
      powerSystem: {
        source: 'Oaths bind fire to memory.',
        coreRule: 'Power grows only when costs are paid.',
        levels: [level(1)],
        branches: [],
        costsAndLimits: ['Cost.'],
        forbiddenAbilities: [],
        societyImpact: ['Impact.'],
        outlineFit: ['Fit.'],
        plotRiskControls: ['Control.'],
      },
    },
  });

  await assert.rejects(
    () => tool.run({ preview }, toolContext),
    /at least 3 levels/,
  );
  assert.equal(llm.calls.length, 0);
});

test('validate_power_system_preview fails when costs are missing', async () => {
  const { tool, llm } = createTool();
  const preview = validPreview({
    metadata: {
      sourceKind: 'planned_story_bible_asset',
      powerSystem: {
        source: 'Oaths bind fire to memory.',
        coreRule: 'Power grows only when costs are paid.',
        levels: [level(1), level(2), level(3)],
        branches: [],
        costsAndLimits: [],
        forbiddenAbilities: [],
        societyImpact: ['Impact.'],
        outlineFit: ['Fit.'],
        plotRiskControls: ['Control.'],
      },
    },
  });

  await assert.rejects(
    () => tool.run({ preview }, toolContext),
    /costsAndLimits must be a non-empty string array/,
  );
  assert.equal(llm.calls.length, 0);
});

test('validate_power_system_preview fails when outline fit is missing', async () => {
  const { tool, llm } = createTool();
  const preview = validPreview({
    metadata: {
      sourceKind: 'planned_story_bible_asset',
      powerSystem: {
        source: 'Oaths bind fire to memory.',
        coreRule: 'Power grows only when costs are paid.',
        levels: [level(1), level(2), level(3)],
        branches: [],
        costsAndLimits: ['Cost.'],
        forbiddenAbilities: [],
        societyImpact: ['Impact.'],
        outlineFit: [],
        plotRiskControls: ['Control.'],
      },
    },
  });

  await assert.rejects(
    () => tool.run({ preview }, toolContext),
    /outlineFit must be a non-empty string array/,
  );
  assert.equal(llm.calls.length, 0);
});

test('validate_power_system_preview fails on rubric error', async () => {
  const { tool } = createTool(validRubric({
    valid: false,
    issues: [{ severity: 'error', path: 'metadata.powerSystem.plotRiskControls', message: 'High ranks break the mystery.', suggestedRepair: 'Add a cost.' }],
    plotRiskReview: { valid: false, notes: ['High ranks can bypass the investigation.'] },
  }));

  await assert.rejects(
    () => tool.run({ preview: validPreview() }, toolContext),
    /rubric failed.*High ranks break the mystery/,
  );
});

test('validate_power_system_preview allows rubric warning', async () => {
  const { tool } = createTool(validRubric({
    issues: [{ severity: 'warning', path: 'metadata.powerSystem.societyImpact', message: 'Society impact could mention guilds.', suggestedRepair: 'Consider adding a guild note.' }],
  }));

  const output = await tool.run({ preview: validPreview() }, toolContext);

  assert.equal(output.valid, true);
  assert.equal(output.issueCount, 1);
  assert.equal(output.issues[0].severity, 'warning');
});

test('validate_power_system_preview propagates rubric LLM failure', async () => {
  const { tool } = createTool(new Error('LLM timeout'));

  await assert.rejects(
    () => tool.run({ preview: validPreview() }, toolContext),
    /LLM timeout/,
  );
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`validate power system preview tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
