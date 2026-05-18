import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import type { PropNarrativeLevel, PropPlanItem, PropSystemPreviewOutput } from './generate-prop-system-preview.tool';
import type { StoryBiblePreviewCandidate } from './generate-story-bible-preview.tool';
import { ValidatePropSystemPreviewTool } from './validate-prop-system-preview.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const toolContext: ToolContext = {
  agentRunId: 'run-prop-system',
  projectId: 'project-1',
  mode: 'plan',
  approved: false,
  outputs: {},
  policy: {},
};

function writePlan() {
  return {
    mode: 'preview_only' as const,
    target: 'LorebookEntry' as const,
    sourceKind: 'planned_story_bible_asset' as const,
    requiresValidation: true,
    requiresApprovalBeforePersist: true,
  };
}

function planItem(title: string, narrativeLevel: PropNarrativeLevel, shouldPersistToStoryBible: boolean): PropPlanItem {
  return {
    title,
    propCategory: 'foreshadow_clue',
    secondaryRoles: ['identity_token'],
    narrativeLevel,
    summary: `${title} has a concrete plot function.`,
    ownerOrFaction: '主角阵营',
    firstAppearanceSuggestion: '建议第一卷中段出现。',
    payoffPlan: '后续在关键抉择中回收。',
    constraints: ['必须付出可见代价才能使用。'],
    riskNotes: ['需要避免覆盖已锁定事实。'],
    shouldPersistToStoryBible,
  };
}

function guideline(title: string) {
  return {
    title,
    narrativeUse: `${title} serves visible scene action without hard-setting persistence.`,
    recommendedScenes: ['追逐', '搜证'],
    constraints: ['只服务当前场景，不默认写入 Lorebook。'],
    riskNotes: ['不要污染长期召回。'],
  };
}

function candidate(title: string, index: number, overrides: Record<string, unknown> = {}): StoryBiblePreviewCandidate {
  const base = {
    candidateId: `prop_${index + 1}`,
    title,
    entryType: 'item',
    summary: `${title} is a long-term prop with a clear story function.`,
    content: `${title} is a complete planned Story Bible item. It has ownership, limits, payoff, and conflict pressure for later chapters.`,
    tags: ['道具'],
    triggerKeywords: [title],
    relatedEntityIds: [],
    priority: 70,
    impactAnalysis: `${title} affects later recalls only after approval and does not rewrite existing chapters.`,
    relatedExistingFacts: ['Existing locked facts remain unchanged.'],
    lockedFactHandling: `${title} adds compatible planned material and does not overwrite locked facts.`,
    sourceTrace: {
      sourceKind: 'planned_story_bible_asset' as const,
      originTool: 'generate_prop_system_preview' as const,
      agentRunId: 'run-prop-system',
      candidateIndex: index,
      instruction: 'Design props',
      focus: ['prop_system'],
      contextSources: [],
    },
    metadata: {
      sourceKind: 'planned_story_bible_asset' as const,
      propSystem: {
        propCategory: 'foreshadow_clue',
        secondaryRoles: ['identity_token'],
        narrativeLevel: index === 0 ? 'book' : 'volume',
        ownerOrFaction: '未知 / 待揭示',
        firstAppearanceSuggestion: '建议在第一卷埋下，不描述为已发生事实。',
        payoffPlan: '在中后期反转中回收，揭示持有者与旧案关系。',
        constraints: ['不能直接解决冲突，只能打开一个新问题。'],
        riskNotes: ['过早解释会削弱悬念。'],
      },
    },
    diffKey: { title, entryType: 'item' },
    proposedFields: {
      title,
      entryType: 'item',
      summary: `${title} is a long-term prop with a clear story function.`,
      content: `${title} is a complete planned Story Bible item. It has ownership, limits, payoff, and conflict pressure for later chapters.`,
      tags: ['道具'],
      triggerKeywords: [title],
      relatedEntityIds: [],
      priority: 70,
    },
  };
  return { ...base, ...overrides } as StoryBiblePreviewCandidate;
}

function validPreview(overrides: Partial<PropSystemPreviewOutput> = {}): PropSystemPreviewOutput {
  const candidates: StoryBiblePreviewCandidate[] = [candidate('旧盟玉佩', 0), candidate('盐桥工牌', 1)];
  return {
    propSystem: {
      scope: 'book',
      allocationRationale: 'Allocate props across book, volume, character, and chapter layers so the long plot has reusable anchors and scene texture.',
      bookLevelProps: [planItem('旧盟玉佩', 'book', true)],
      volumeLevelProps: [planItem('盐桥工牌', 'volume', true)],
      characterBoundProps: [planItem('妹妹旧铃', 'character', true)],
      chapterPropGuidelines: [guideline('临时搜证工具')],
    },
    storyBiblePreview: {
      candidates,
      assumptions: ['Uses current outline.'],
      risks: ['Needs approval before persistence.'],
      writePlan: writePlan(),
    },
    sceneOnlyCandidates: [planItem('破裂灯罩', 'scene', false)],
    candidates,
    assumptions: ['Uses current outline.'],
    risks: ['Needs approval before persistence.'],
    writePlan: writePlan(),
    ...overrides,
  };
}

function validRubric(overrides: Record<string, unknown> = {}) {
  return {
    valid: true,
    issues: [],
    coverageReview: { valid: true, notes: ['Coverage fits the requested scope.'] },
    plotFunctionReview: { valid: true, notes: ['Props have clear plot functions.'] },
    constraintReview: { valid: true, notes: ['Limits preserve conflict.'] },
    payoffReview: { valid: true, notes: ['Clues have payoff plans.'] },
    sceneOnlyReview: { valid: true, notes: ['Scene-only candidates stay out of hard settings.'] },
    ...overrides,
  };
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

function createTool(response: unknown | Error = validRubric()) {
  const llm = createLlm(response);
  return { tool: new ValidatePropSystemPreviewTool(llm as never), llm };
}

test('validate_prop_system_preview passes complete preview and rubric', async () => {
  const { tool, llm } = createTool();

  const output = await tool.run({ preview: validPreview(), taskContext: { outline: 'current' } }, toolContext);

  assert.equal(output.valid, true);
  assert.deepEqual(output.acceptedCandidateIds, ['prop_1', 'prop_2']);
  assert.deepEqual(output.rejectedCandidateIds, []);
  assert.equal(output.coverageSummary.scope, 'book');
  assert.equal(output.coverageSummary.storyBibleCandidateCount, 2);
  assert.ok(output.coverageSummary.narrativeLevels.includes('book'));
  assert.deepEqual(output.writeGate.nextRequiredTools, ['validate_story_bible', 'persist_story_bible']);
  assert.equal(llm.calls.length, 1);
  assert.equal(llm.calls[0].options.appStep, 'validate_prop_system_preview_rubric');
});

test('validate_prop_system_preview fails when Story Bible candidate is not item', async () => {
  const preview = validPreview({
    storyBiblePreview: {
      ...validPreview().storyBiblePreview,
      candidates: [candidate('旧盟玉佩', 0), candidate('盐桥组织', 1, { entryType: 'faction' })],
    },
  });
  const { tool } = createTool();

  await assert.rejects(
    () => tool.run({ preview }, toolContext),
    /entryType must be item/,
  );
});

test('validate_prop_system_preview fails when book layers are missing', async () => {
  const preview = validPreview({
    propSystem: {
      ...validPreview().propSystem,
      volumeLevelProps: [],
    },
  });
  const { tool } = createTool();

  await assert.rejects(
    () => tool.run({ preview }, toolContext),
    /book scope propSystem must include book, volume, character, and chapter prop layers/,
  );
});

test('validate_prop_system_preview fails when candidate prop metadata lacks constraints', async () => {
  const badCandidate = candidate('旧盟玉佩', 0, {
    metadata: {
      sourceKind: 'planned_story_bible_asset',
      propSystem: {
        propCategory: 'foreshadow_clue',
        secondaryRoles: ['identity_token'],
        narrativeLevel: 'book',
        ownerOrFaction: '未知 / 待揭示',
        firstAppearanceSuggestion: '建议第一卷中段出现。',
        payoffPlan: '后续回收。',
        constraints: [],
        riskNotes: ['需要控制解释节奏。'],
      },
    },
  });
  const preview = validPreview({
    storyBiblePreview: {
      ...validPreview().storyBiblePreview,
      candidates: [badCandidate, candidate('盐桥工牌', 1)],
    },
  });
  const { tool } = createTool();

  await assert.rejects(
    () => tool.run({ preview }, toolContext),
    /metadata\.propSystem\.constraints must be a non-empty string array/,
  );
});

test('validate_prop_system_preview fails when approval gate is missing', async () => {
  const preview = validPreview({
    writePlan: { ...writePlan(), requiresApprovalBeforePersist: false },
  } as unknown as Partial<PropSystemPreviewOutput>);
  const { tool } = createTool();

  await assert.rejects(
    () => tool.run({ preview }, toolContext),
    /preview\.writePlan\.requiresApprovalBeforePersist must be true/,
  );
});

test('validate_prop_system_preview fails when rubric returns an error', async () => {
  const { tool } = createTool(validRubric({
    valid: false,
    issues: [{ severity: 'error', path: 'propSystem', message: 'Book-level props do not carry the main plot.', suggestedRepair: 'Regenerate with stronger book-level anchors.' }],
    coverageReview: { valid: false, notes: ['Insufficient book-level coverage.'] },
  }));

  await assert.rejects(
    () => tool.run({ preview: validPreview() }, toolContext),
    /rubric failed: Book-level props do not carry the main plot/,
  );
});

test('validate_prop_system_preview allows rubric warnings', async () => {
  const { tool } = createTool(validRubric({
    issues: [{ severity: 'warning', candidateId: 'prop_1', message: 'Consider clarifying the first appearance.', suggestedRepair: 'Add a narrower first-appearance suggestion.' }],
  }));

  const output = await tool.run({ preview: validPreview() }, toolContext);

  assert.equal(output.valid, true);
  assert.equal(output.issueCount, 1);
  assert.equal(output.issues[0].severity, 'warning');
});

test('validate_prop_system_preview propagates rubric LLM failure', async () => {
  const { tool, llm } = createTool(new Error('rubric timeout'));

  await assert.rejects(
    () => tool.run({ preview: validPreview() }, toolContext),
    /rubric timeout/,
  );
  assert.equal(llm.calls.length, 1);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`validate prop system preview tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
