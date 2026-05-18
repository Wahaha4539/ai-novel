import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import { GeneratePowerSystemPreviewTool } from './generate-power-system-preview.tool';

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
    capabilityChange: `Capability changes visibly at level ${order}.`,
    promotionRequirement: `Promotion requires a story event for level ${order}.`,
    failureCost: `Failure costs something concrete at level ${order}.`,
    narrativeFunction: `Level ${order} supports a distinct plot function.`,
  };
}

function validLlmOutput(overrides: Record<string, unknown> = {}) {
  const candidate = {
    title: 'Oathfire System',
    entryType: 'power_system',
    summary: 'A power system built on oath-bound fire.',
    content: 'Oathfire is a complete power system with ranks, costs, social pressure, and clear plot limits.',
    tags: ['power system', 'oathfire'],
    triggerKeywords: ['Oathfire', 'Ember Novice'],
    relatedEntityIds: [],
    priority: 70,
    impactAnalysis: 'This is planned Story Bible material and must be validated before persistence.',
    relatedExistingFacts: ['Existing academies can teach the lower ranks.'],
    lockedFactHandling: 'Adds compatible rules without overwriting locked facts.',
    metadata: {
      sourceKind: 'planned_story_bible_asset',
      powerSystem: {
        source: 'Oaths bind fire to memory.',
        coreRule: 'Power grows only when the oath cost is paid in visible action.',
        levels: [level(1), level(2), level(3)],
        branches: [{
          name: 'Ash Wardens',
          role: 'Defensive branch',
          strengths: ['barriers'],
          limits: ['slow recovery'],
        }],
        costsAndLimits: ['Every use burns a remembered promise.'],
        forbiddenAbilities: ['No resurrection.'],
        societyImpact: ['Academies regulate oath witnesses.'],
        outlineFit: ['Early arcs use rank access as a school conflict.'],
        plotRiskControls: ['High ranks cannot solve mysteries without paid costs.'],
      },
    },
    ...overrides,
  };
  return { candidates: [candidate], assumptions: ['Uses current outline.'], risks: ['Needs approval.'] };
}

function createLlm(response: unknown | Error) {
  const calls: Array<{ messages: unknown; options: Record<string, unknown> }> = [];
  return {
    calls,
    async chatJson(messages: unknown, options: Record<string, unknown>) {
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
  return { tool: new GeneratePowerSystemPreviewTool(llm as never), llm };
}

test('generate_power_system_preview returns a Story Bible power_system candidate', async () => {
  const { tool, llm } = createTool();

  const output = await tool.run({ instruction: 'Design the power system.', context: { volumes: [{ id: 'volume-1', title: 'Volume 1' }] } }, toolContext);

  assert.equal(output.candidates.length, 1);
  assert.equal(output.candidates[0].entryType, 'power_system');
  assert.equal(output.candidates[0].content, 'Oathfire is a complete power system with ranks, costs, social pressure, and clear plot limits.');
  assert.equal(output.candidates[0].metadata.sourceKind, 'planned_story_bible_asset');
  assert.equal((output.candidates[0].metadata.powerSystem as any).coreRule, 'Power grows only when the oath cost is paid in visible action.');
  assert.equal(output.candidates[0].sourceTrace.originTool, 'generate_power_system_preview');
  assert.equal(output.writePlan.requiresApprovalBeforePersist, true);
  assert.equal(llm.calls.length, 1);
  assert.equal(llm.calls[0].options.appStep, 'generate_power_system_preview');
  const messages = llm.calls[0].messages as Array<{ role: string; content: string }>;
  assert.match(
    messages[0].content,
    /metadata\.powerSystem\.costsAndLimits, forbiddenAbilities, societyImpact, outlineFit, and plotRiskControls must be arrays of strings/,
  );
  assert.match(messages[0].content, /Every candidate returned by this tool must be entryType="power_system"/);
  assert.match(messages[1].content, /Max candidates: 1/);
});

test('generate_power_system_preview throws when candidates are empty', async () => {
  const { tool } = createTool({ candidates: [] });

  await assert.rejects(
    () => tool.run({ instruction: 'Design the power system.' }, toolContext),
    /at least one power_system candidate/,
  );
});

test('generate_power_system_preview throws when levels are fewer than three', async () => {
  const output = validLlmOutput({
    metadata: {
      sourceKind: 'planned_story_bible_asset',
      powerSystem: {
        source: 'Oaths bind fire to memory.',
        coreRule: 'Power grows only when costs are paid.',
        levels: [level(1), level(2)],
        branches: [],
        costsAndLimits: ['Cost.'],
        forbiddenAbilities: [],
        societyImpact: ['Impact.'],
        outlineFit: ['Fit.'],
        plotRiskControls: ['Control.'],
      },
    },
  });
  const { tool } = createTool(output);

  await assert.rejects(
    () => tool.run({ instruction: 'Design the power system.' }, toolContext),
    /at least 3 levels/,
  );
});

test('generate_power_system_preview throws when level order is not continuous', async () => {
  const badLevel = { ...level(3), order: 4 };
  const output = validLlmOutput({
    metadata: {
      sourceKind: 'planned_story_bible_asset',
      powerSystem: {
        source: 'Oaths bind fire to memory.',
        coreRule: 'Power grows only when costs are paid.',
        levels: [level(1), level(2), badLevel],
        branches: [],
        costsAndLimits: ['Cost.'],
        forbiddenAbilities: [],
        societyImpact: ['Impact.'],
        outlineFit: ['Fit.'],
        plotRiskControls: ['Control.'],
      },
    },
  });
  const { tool } = createTool(output);

  await assert.rejects(
    () => tool.run({ instruction: 'Design the power system.' }, toolContext),
    /order must be continuous/,
  );
});

test('generate_power_system_preview throws when content is missing', async () => {
  const { tool } = createTool(validLlmOutput({ content: '   ' }));

  await assert.rejects(
    () => tool.run({ instruction: 'Design the power system.' }, toolContext),
    /content must be a non-empty string/,
  );
});

test('generate_power_system_preview throws when summary is missing', async () => {
  const { tool } = createTool(validLlmOutput({ summary: '   ' }));

  await assert.rejects(
    () => tool.run({ instruction: 'Design the power system.' }, toolContext),
    /summary must be a non-empty string/,
  );
});

test('generate_power_system_preview throws when impactAnalysis is missing', async () => {
  const { tool } = createTool(validLlmOutput({ impactAnalysis: '   ' }));

  await assert.rejects(
    () => tool.run({ instruction: 'Design the power system.' }, toolContext),
    /impactAnalysis must be a non-empty string/,
  );
});

test('generate_power_system_preview throws when lockedFactHandling is missing', async () => {
  const { tool } = createTool(validLlmOutput({ lockedFactHandling: '   ' }));

  await assert.rejects(
    () => tool.run({ instruction: 'Design the power system.' }, toolContext),
    /lockedFactHandling must be a non-empty string/,
  );
});

test('generate_power_system_preview throws when coreRule is missing', async () => {
  const output = validLlmOutput({
    metadata: {
      sourceKind: 'planned_story_bible_asset',
      powerSystem: {
        source: 'Oaths bind fire to memory.',
        coreRule: '   ',
        levels: [level(1), level(2), level(3)],
        branches: [],
        costsAndLimits: ['Cost.'],
        forbiddenAbilities: [],
        societyImpact: ['Impact.'],
        outlineFit: ['Fit.'],
        plotRiskControls: ['Control.'],
      },
    },
  });
  const { tool } = createTool(output);

  await assert.rejects(
    () => tool.run({ instruction: 'Design the power system.' }, toolContext),
    /coreRule must be a non-empty string/,
  );
});

test('generate_power_system_preview throws when failureCost is missing', async () => {
  const output = validLlmOutput({
    metadata: {
      sourceKind: 'planned_story_bible_asset',
      powerSystem: {
        source: 'Oaths bind fire to memory.',
        coreRule: 'Power grows only when costs are paid.',
        levels: [level(1), { ...level(2), failureCost: '   ' }, level(3)],
        branches: [],
        costsAndLimits: ['Cost.'],
        forbiddenAbilities: [],
        societyImpact: ['Impact.'],
        outlineFit: ['Fit.'],
        plotRiskControls: ['Control.'],
      },
    },
  });
  const { tool } = createTool(output);

  await assert.rejects(
    () => tool.run({ instruction: 'Design the power system.' }, toolContext),
    /failureCost must be a non-empty string/,
  );
});

test('generate_power_system_preview throws when costsAndLimits is not an array', async () => {
  const output = validLlmOutput({
    metadata: {
      sourceKind: 'planned_story_bible_asset',
      powerSystem: {
        source: 'Oaths bind fire to memory.',
        coreRule: 'Power grows only when costs are paid.',
        levels: [level(1), level(2), level(3)],
        branches: [],
        costsAndLimits: { memory: 'Every use burns a remembered promise.' },
        forbiddenAbilities: [],
        societyImpact: ['Impact.'],
        outlineFit: ['Fit.'],
        plotRiskControls: ['Control.'],
      },
    },
  });
  const { tool } = createTool(output);

  await assert.rejects(
    () => tool.run({ instruction: 'Design the power system.' }, toolContext),
    /costsAndLimits must be an array/,
  );
});

test('generate_power_system_preview throws when an included candidate is not power_system', async () => {
  const output = validLlmOutput();
  const secondCandidate = {
    ...output.candidates[0],
    title: 'Bridge Institution',
    entryType: 'institution',
  };
  const { tool } = createTool({ ...output, candidates: [output.candidates[0], secondCandidate] });

  await assert.rejects(
    () => tool.run({ instruction: 'Design the power system.', maxCandidates: 2 }, toolContext),
    /candidates\[1\]\.entryType must be power_system/,
  );
});

test('generate_power_system_preview propagates LLM failure without fallback content', async () => {
  const { tool, llm } = createTool(new Error('LLM timeout'));

  await assert.rejects(
    () => tool.run({ instruction: 'Design the power system.' }, toolContext),
    /LLM timeout/,
  );
  assert.equal(llm.calls.length, 1);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`generate power system preview tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
