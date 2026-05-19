import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import { GeneratePropSystemPreviewTool } from './generate-prop-system-preview.tool';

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

function planItem(title: string, narrativeLevel: string, shouldPersistToStoryBible: boolean) {
  return {
    title,
    propCategory: 'foreshadow_clue',
    secondaryRoles: ['emotional_anchor'],
    narrativeLevel,
    summary: `${title} has a concrete plot function.`,
    ownerOrFaction: '主角阵营',
    firstAppearanceSuggestion: '建议在第一卷中段作为计划道具登场，不宣称已发生。',
    payoffPlan: '后续在关键抉择中回收，并暴露新的关系信息。',
    constraints: ['必须付出可见代价才能使用。'],
    riskNotes: ['需要避免覆盖已锁定事实。'],
    shouldPersistToStoryBible,
  };
}

function guideline(title: string) {
  return {
    title,
    narrativeUse: `${title} serves chapter action texture without becoming a hard setting.`,
    recommendedScenes: ['追逐', '搜证'],
    constraints: ['只服务当前场景，不默认写入 Lorebook。'],
    riskNotes: ['不要污染长期召回。'],
  };
}

function aliasPlanItem(title: string, narrativeLevel: string, shouldPersistToStoryBible: boolean) {
  return {
    title,
    category: 'foreshadow_clue',
    narrativeLevel,
    narrativeFunction: `${title} carries a concrete long-form plot function.`,
    owner: 'Test owner',
    firstAppearance: 'Appears as a planned future prop, not an existing fact.',
    payoff: 'Returns in a later reversal with visible consequences.',
    limitsAndCost: 'It can only be used after paying a visible cost.',
    riskNotes: ['Keep it compatible with locked facts.'],
    shouldPersistToStoryBible,
  };
}

function candidate(title: string, index: number, overrides: Record<string, unknown> = {}) {
  return {
    title,
    entryType: 'item',
    summary: `${title} is a long-term prop with a clear story function.`,
    content: `${title} is a complete planned Story Bible item. It has ownership, limits, payoff, and conflict pressure for later chapters.`,
    tags: ['道具', '线索物'],
    triggerKeywords: [title, `alias-${index}`],
    relatedEntityIds: [],
    priority: 70,
    impactAnalysis: `${title} affects later recalls only after approval and does not rewrite existing chapters.`,
    relatedExistingFacts: ['Existing locked facts remain unchanged.'],
    lockedFactHandling: `${title} adds compatible planned material and does not overwrite locked facts.`,
    metadata: {
      sourceKind: 'planned_story_bible_asset',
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
    ...overrides,
  };
}

function validLlmOutput(overrides: Record<string, unknown> = {}) {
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
      candidates: [candidate('旧盟玉佩', 0), candidate('盐桥工牌', 1)],
    },
    sceneOnlyCandidates: [planItem('破裂灯罩', 'scene', false)],
    assumptions: ['Uses current outline.'],
    risks: ['Needs approval before persistence.'],
    ...overrides,
  };
}

function createLlm(response: unknown | Error | Array<unknown | Error>) {
  const calls: Array<{ messages: unknown; options: Record<string, unknown> }> = [];
  const responses = Array.isArray(response) ? response : [response];
  return {
    calls,
    async chatJson(messages: unknown, options: Record<string, unknown>) {
      const next = responses[Math.min(calls.length, responses.length - 1)];
      calls.push({ messages, options });
      if (next instanceof Error) throw next;
      return {
        data: next,
        result: { text: JSON.stringify(next), model: 'mock-model', usage: { total_tokens: 10 }, elapsedMs: 1 },
      };
    },
  };
}

function createTool(response: unknown | Error | Array<unknown | Error> = validLlmOutput()) {
  const llm = createLlm(response);
  return { tool: new GeneratePropSystemPreviewTool(llm as never), llm };
}

test('generate_prop_system_preview returns layered prop system and item Story Bible candidates', async () => {
  const { tool, llm } = createTool();

  const output = await tool.run({
    instruction: 'Design the book prop system.',
    scope: 'book',
    targetTotalCount: 4,
    maxStoryBibleCandidates: 2,
    context: { volumes: [{ id: 'volume-1', title: 'Volume 1' }] },
  }, toolContext);

  assert.equal(output.propSystem.scope, 'book');
  assert.equal(output.propSystem.bookLevelProps.length, 1);
  assert.equal(output.storyBiblePreview.candidates.length, 2);
  assert.equal(output.candidates.length, 2);
  assert.equal(output.storyBiblePreview.candidates[0].entryType, 'item');
  assert.equal(output.storyBiblePreview.candidates[0].metadata.sourceKind, 'planned_story_bible_asset');
  assert.equal((output.storyBiblePreview.candidates[0].metadata.propSystem as any).payoffPlan, '在中后期反转中回收，揭示持有者与旧案关系。');
  assert.equal(output.storyBiblePreview.candidates[0].sourceTrace.originTool, 'generate_prop_system_preview');
  assert.equal(output.writePlan.requiresApprovalBeforePersist, true);
  assert.equal(output.sceneOnlyCandidates[0].shouldPersistToStoryBible, false);
  assert.equal(llm.calls.length, 1);
  assert.equal(llm.calls[0].options.appStep, 'generate_prop_system_preview');
  assert.deepEqual(llm.calls[0].options.providerParams, { reasoning_effort: 'low', thinking: { type: 'disabled' } });
  const messages = llm.calls[0].messages as Array<{ role: string; content: string }>;
  assert.match(messages[0].content, /not a small list of isolated prop names/);
  assert.match(messages[0].content, /entryType="item"/);
  assert.match(messages[1].content, /Target total prop slots: 4/);
});

test('generate_prop_system_preview removes natural-language relatedEntityIds before validation', async () => {
  const validReferenceId = '11111111-1111-4111-8111-111111111111';
  const { tool, llm } = createTool(validLlmOutput({
    storyBiblePreview: {
      candidates: [
        candidate('Reference Safe Prop', 0, {
          relatedEntityIds: [validReferenceId, 'Lu Chenzhou', 'not-a-uuid'],
        }),
      ],
    },
  }));

  const output = await tool.run({
    instruction: 'Design the book prop system.',
    scope: 'book',
    targetTotalCount: 4,
    maxStoryBibleCandidates: 1,
  }, toolContext);

  assert.deepEqual(output.storyBiblePreview.candidates[0].relatedEntityIds, [validReferenceId]);
  const messages = llm.calls[0].messages as Array<{ role: string; content: string }>;
  assert.match(messages[0].content, /relatedEntityIds must contain only real UUIDs/);
});

test('generate_prop_system_preview compacts nested project and task context before prompting', async () => {
  const { tool, llm } = createTool();
  const longDraft = 'draft-detail '.repeat(2000);

  await tool.run({
    instruction: 'Design the book prop system.',
    scope: 'book',
    targetTotalCount: 4,
    maxStoryBibleCandidates: 2,
    context: {
      projectContext: {
        project: {
          title: 'Bridge Novel',
          outline: 'book outline '.repeat(120),
        },
        volumes: [{ volumeNo: 1, title: 'Black Ridge', synopsis: 'volume synopsis '.repeat(120) }],
      },
      taskContext: {
        projectDigest: {
          title: 'Bridge Novel',
          theme: 'shared burden',
        },
        chapters: [{ chapterNo: 1, title: 'Gate', objective: 'enter camp', latestDraftExcerpt: longDraft }],
        worldFacts: [{ title: 'Locked Bridge Fact', locked: true, content: 'locked fact content '.repeat(80) }],
      },
    },
  }, toolContext);

  const messages = llm.calls[0].messages as Array<{ role: string; content: string }>;
  assert.match(messages[1].content, /Project context summary/);
  assert.match(messages[1].content, /Bridge Novel/);
  assert.match(messages[1].content, /Locked Bridge Fact/);
  assert.doesNotMatch(messages[1].content, /latestDraftExcerpt/);
  assert.ok(messages[1].content.length < 15000);
  assert.equal(llm.calls[0].options.maxTokens, 2080);
});

test('generate_prop_system_preview batches whole-book defaults into smaller LLM calls', async () => {
  const persistableBookProps = Array.from({ length: 5 }, (_item, index) => planItem(`Book Prop ${index + 1}`, 'book', true));
  const persistableVolumeProps = Array.from({ length: 5 }, (_item, index) => planItem(`Volume Prop ${index + 1}`, 'volume', true));
  const persistableCharacterProps = Array.from({ length: 5 }, (_item, index) => planItem(`Character Prop ${index + 1}`, 'character', true));
  const structure = {
    propSystem: {
      scope: 'book',
      allocationRationale: 'Distribute planned props across book, volume, character, and chapter layers for a full-book system.',
      bookLevelProps: persistableBookProps,
      volumeLevelProps: persistableVolumeProps,
      characterBoundProps: persistableCharacterProps,
      chapterPropGuidelines: Array.from({ length: 10 }, (_item, index) => guideline(`Scene Guide ${index + 1}`)),
    },
    sceneOnlyCandidates: Array.from({ length: 5 }, (_item, index) => planItem(`Scene Prop ${index + 1}`, 'scene', false)),
    assumptions: ['Uses existing outline.'],
    risks: ['Requires approval before write.'],
  };
  const candidateBatches = [0, 5, 10].map((start) => ({
    candidates: Array.from({ length: 5 }, (_item, offset) => candidate(`Batch Relic ${start + offset + 1}`, start + offset)),
  }));
  const { tool, llm } = createTool([structure, ...candidateBatches]);

  const output = await tool.run({
    instruction: 'Design the book prop system.',
    scope: 'book',
    context: { projectDigest: { title: 'Bridge Novel' } },
  }, toolContext);

  assert.equal(output.candidates.length, 15);
  assert.equal(output.sceneOnlyCandidates.length, 5);
  assert.equal(llm.calls.length, 4);
  assert.equal(llm.calls[0].options.appStep, 'generate_prop_system_preview');
  assert.equal(llm.calls[0].options.maxTokens, 4050);
  assert.equal(llm.calls[1].options.appStep, 'generate_prop_system_preview_candidates');
  assert.equal(llm.calls[1].options.maxTokens, 3000);
  const structureMessages = llm.calls[0].messages as Array<{ role: string; content: string }>;
  assert.match(structureMessages[1].content, /Target total prop slots: 30/);
  assert.match(structureMessages[1].content, /Minimum Story Bible item candidates to mark: 15/);
});

test('generate_prop_system_preview repairs batched chapter guidelines object through LLM', async () => {
  const persistableBookProps = Array.from({ length: 5 }, (_item, index) => planItem(`Book Repair Prop ${index + 1}`, 'book', true));
  const persistableVolumeProps = Array.from({ length: 5 }, (_item, index) => planItem(`Volume Repair Prop ${index + 1}`, 'volume', true));
  const persistableCharacterProps = Array.from({ length: 5 }, (_item, index) => planItem(`Character Repair Prop ${index + 1}`, 'character', true));
  const repairedStructure = {
    propSystem: {
      scope: 'book',
      allocationRationale: 'Distribute planned props across book, volume, character, and chapter layers for a full-book system.',
      bookLevelProps: persistableBookProps,
      volumeLevelProps: persistableVolumeProps,
      characterBoundProps: persistableCharacterProps,
      chapterPropGuidelines: Array.from({ length: 10 }, (_item, index) => guideline(`Repaired Guide ${index + 1}`)),
    },
    sceneOnlyCandidates: Array.from({ length: 5 }, (_item, index) => planItem(`Repair Scene Prop ${index + 1}`, 'scene', false)),
    assumptions: ['Uses existing outline.'],
    risks: ['Requires approval before write.'],
  };
  const invalidStructure = {
    ...repairedStructure,
    propSystem: {
      ...repairedStructure.propSystem,
      chapterPropGuidelines: {
        engineeringTools: 'Each engineering chapter should use a concrete tool, material, measurement, failure mode, and visible repair cost.',
        politicalTokens: 'Diplomatic props should carry law, leverage, and enforcement cost instead of acting as decoration.',
      },
    },
  };
  const candidateBatches = [0, 5, 10].map((start) => ({
    candidates: Array.from({ length: 5 }, (_item, offset) => candidate(`Repair Batch Relic ${start + offset + 1}`, start + offset)),
  }));
  const { tool, llm } = createTool([invalidStructure, repairedStructure, ...candidateBatches]);

  const output = await tool.run({
    instruction: 'Design the book prop system.',
    scope: 'book',
    context: { projectDigest: { title: 'Bridge Novel' } },
  }, toolContext);

  assert.equal(output.candidates.length, 15);
  assert.equal(output.propSystem.chapterPropGuidelines.length, 10);
  assert.equal(llm.calls.length, 5);
  assert.equal(llm.calls[1].options.appStep, 'generate_prop_system_preview_repair');
  assert.equal(llm.calls[2].options.appStep, 'generate_prop_system_preview_candidates');
  const repairMessages = llm.calls[1].messages as Array<{ role: string; content: string }>;
  assert.match(repairMessages[0].content, /chapterPropGuidelines is an object\/map/);
  assert.match(repairMessages[1].content, /engineeringTools/);
});

test('generate_prop_system_preview repairs missing propSystem.scope through LLM', async () => {
  const missingScope = validLlmOutput({
    propSystem: {
      allocationRationale: 'Allocate props across every required layer while preserving existing prop content.',
      bookLevelProps: [planItem('Ancient Jade Token', 'book', true)],
      volumeLevelProps: [planItem('Salt Bridge Badge', 'volume', true)],
      characterBoundProps: [planItem('Sister Key', 'character', true)],
      chapterPropGuidelines: [guideline('Temporary Evidence Tools')],
    },
  });
  const { tool, llm } = createTool([missingScope, validLlmOutput()]);

  const output = await tool.run({
    instruction: 'Design the book prop system.',
    scope: 'book',
    targetTotalCount: 4,
    maxStoryBibleCandidates: 2,
  }, toolContext);

  assert.equal(output.propSystem.scope, 'book');
  assert.equal(output.storyBiblePreview.candidates.length, 2);
  assert.equal(llm.calls.length, 2);
  assert.equal(llm.calls[1].options.appStep, 'generate_prop_system_preview_repair');
  const repairMessages = llm.calls[1].messages as Array<{ role: string; content: string }>;
  assert.match(repairMessages[0].content, /Repair only local structural omissions/);
  assert.match(repairMessages[1].content, /requestedScope/);
});

test('generate_prop_system_preview repairs missing propSystem.allocationRationale through LLM', async () => {
  const missingRationale = validLlmOutput({
    propSystem: {
      scope: 'book',
      bookLevelProps: [planItem('Ancient Jade Token', 'book', true)],
      volumeLevelProps: [planItem('Salt Bridge Badge', 'volume', true)],
      characterBoundProps: [planItem('Sister Key', 'character', true)],
      chapterPropGuidelines: [guideline('Temporary Evidence Tools')],
    },
  });
  const { tool, llm } = createTool([missingRationale, validLlmOutput()]);

  const output = await tool.run({
    instruction: 'Design the book prop system.',
    scope: 'book',
    targetTotalCount: 4,
    maxStoryBibleCandidates: 2,
  }, toolContext);

  assert.match(output.propSystem.allocationRationale, /book, volume, character, and chapter layers/);
  assert.equal(output.storyBiblePreview.candidates.length, 2);
  assert.equal(llm.calls.length, 2);
  assert.equal(llm.calls[1].options.appStep, 'generate_prop_system_preview_repair');
  const repairMessages = llm.calls[1].messages as Array<{ role: string; content: string }>;
  assert.match(repairMessages[1].content, /allocationRationale/);
});

test('generate_prop_system_preview normalizes explicit prop-system alias fields without adding content', async () => {
  const aliasCandidate = candidate('Alias Relic', 0, {
    metadata: {
      sourceKind: 'planned_story_bible_asset',
      propSystem: {
        category: 'identity_token',
        secondaryRoles: ['emotional_anchor'],
        narrativeLevel: 'book',
        owner: 'Test owner',
        firstAppearance: 'Appears after approval as a planned book-level prop.',
        payoff: 'Returns when the owner relationship is revealed.',
        limitsAndCost: 'It opens a clue but creates a new visible risk.',
        riskNotes: ['Do not treat it as already present in existing chapters.'],
      },
    },
  });
  const { tool, llm } = createTool(validLlmOutput({
    propSystem: {
      scope: 'book',
      allocationRationale: {
        designPrinciple: 'Use existing prop layers as anchors for the full-book prop system.',
        storyBiblePolicy: 'Only long-term recall items enter Story Bible candidates.',
      },
      bookLevelProps: [aliasPlanItem('Book Alias Prop', 'book', true)],
      volumeLevelProps: [aliasPlanItem('Volume Alias Prop', 'volume', true)],
      characterBoundProps: [aliasPlanItem('Character Alias Prop', 'character', true)],
      chapterPropGuidelines: [guideline('Temporary Evidence Tools')],
    },
    storyBiblePreview: {
      candidates: [aliasCandidate, candidate('Standard Relic', 1)],
    },
    sceneOnlyCandidates: [aliasPlanItem('Scene Alias Prop', 'scene', false)],
  }));

  const output = await tool.run({
    instruction: 'Design the book prop system.',
    scope: 'book',
    targetTotalCount: 4,
    maxStoryBibleCandidates: 2,
  }, toolContext);

  assert.equal(llm.calls.length, 1);
  assert.match(output.propSystem.allocationRationale, /Use existing prop layers/);
  assert.equal(output.propSystem.bookLevelProps[0].propCategory, 'foreshadow_clue');
  assert.equal(output.propSystem.bookLevelProps[0].summary, 'Book Alias Prop carries a concrete long-form plot function.');
  assert.deepEqual(output.propSystem.bookLevelProps[0].constraints, ['It can only be used after paying a visible cost.']);
  const normalizedCandidatePropSystem = output.storyBiblePreview.candidates[0].metadata.propSystem as any;
  assert.equal(normalizedCandidatePropSystem.propCategory, 'identity_token');
  assert.deepEqual(normalizedCandidatePropSystem.constraints, ['It opens a clue but creates a new visible risk.']);
  assert.equal(output.sceneOnlyCandidates[0].shouldPersistToStoryBible, false);
});

test('generate_prop_system_preview normalizes single-string constraints and risk notes without adding content', async () => {
  const stringCandidate = candidate('String Constraint Relic', 0, {
    metadata: {
      sourceKind: 'planned_story_bible_asset',
      propSystem: {
        propCategory: 'identity_token',
        secondaryRoles: 'memory_anchor',
        narrativeLevel: 'book',
        ownerOrFaction: 'Test owner',
        firstAppearanceSuggestion: 'Appears after approval as a planned book-level prop.',
        payoffPlan: 'Returns when the owner relationship is revealed.',
        constraints: 'It can reveal a clue only after a visible cost.',
        riskNotes: 'Do not treat it as already present in existing chapters.',
      },
    },
  });
  const { tool } = createTool(validLlmOutput({
    propSystem: {
      scope: 'book',
      allocationRationale: 'Allocate props across every required layer while preserving concise strings from the model.',
      bookLevelProps: [{
        ...planItem('Book String Prop', 'book', true),
        constraints: 'It can only be used after paying a visible cost.',
        riskNotes: 'Keep it compatible with locked facts.',
      }],
      volumeLevelProps: [planItem('Volume Prop', 'volume', true)],
      characterBoundProps: [planItem('Character Prop', 'character', true)],
      chapterPropGuidelines: [{
        ...guideline('Temporary String Tools'),
        constraints: 'Use only for local scene pressure.',
        riskNotes: 'Keep it out of Story Bible by default.',
      }],
    },
    storyBiblePreview: {
      candidates: [stringCandidate, candidate('Standard Relic', 1)],
    },
  }));

  const output = await tool.run({
    instruction: 'Design the book prop system.',
    scope: 'book',
    targetTotalCount: 4,
    maxStoryBibleCandidates: 2,
  }, toolContext);

  assert.deepEqual(output.propSystem.bookLevelProps[0].constraints, ['It can only be used after paying a visible cost.']);
  assert.deepEqual(output.propSystem.bookLevelProps[0].riskNotes, ['Keep it compatible with locked facts.']);
  assert.deepEqual(output.propSystem.chapterPropGuidelines[0].constraints, ['Use only for local scene pressure.']);
  assert.deepEqual(output.propSystem.chapterPropGuidelines[0].riskNotes, ['Keep it out of Story Bible by default.']);
  const propMetadata = output.storyBiblePreview.candidates[0].metadata.propSystem as any;
  assert.deepEqual(propMetadata.secondaryRoles, ['memory_anchor']);
  assert.deepEqual(propMetadata.constraints, ['It can reveal a clue only after a visible cost.']);
  assert.deepEqual(propMetadata.riskNotes, ['Do not treat it as already present in existing chapters.']);
});

test('generate_prop_system_preview accepts concise candidate content and scene-only narrativeUse shape', async () => {
  const conciseContent = 'Records a concrete staged clue.';
  const sceneNarrativeUse = 'This prop creates local rescue pressure without becoming a hard fact.';
  const { tool, llm } = createTool(validLlmOutput({
    storyBiblePreview: {
      candidates: [
        candidate('Concise Relic', 0, {
          content: conciseContent,
          impactAnalysis: 'Supports diplomacy.',
          lockedFactHandling: 'Does not overwrite facts.',
        }),
        candidate('Standard Relic', 1),
      ],
    },
    sceneOnlyCandidates: [
      {
        title: 'Temporary Rope',
        propCategory: 'survival_tool',
        narrativeUse: sceneNarrativeUse,
        constraints: ['It breaks after the local rescue beat.'],
        riskNotes: ['Keep it out of Story Bible by default.'],
      },
    ],
  }));

  const output = await tool.run({
    instruction: 'Design the book prop system.',
    scope: 'book',
    targetTotalCount: 4,
    maxStoryBibleCandidates: 2,
  }, toolContext);

  assert.equal(llm.calls.length, 1);
  assert.equal(output.storyBiblePreview.candidates[0].content, conciseContent);
  assert.equal(output.storyBiblePreview.candidates[0].impactAnalysis, 'Supports diplomacy.');
  assert.equal(output.storyBiblePreview.candidates[0].lockedFactHandling, 'Does not overwrite facts.');
  assert.equal(output.sceneOnlyCandidates[0].narrativeLevel, 'scene');
  assert.equal(output.sceneOnlyCandidates[0].summary, sceneNarrativeUse);
  assert.equal(output.sceneOnlyCandidates[0].shouldPersistToStoryBible, false);
});

test('generate_prop_system_preview throws when candidate impactAnalysis is missing', async () => {
  const badCandidate = candidate('Missing Impact Relic', 0, { impactAnalysis: '' });
  const { tool } = createTool(validLlmOutput({ storyBiblePreview: { candidates: [badCandidate, candidate('Standard Relic', 1)] } }));

  await assert.rejects(
    () => tool.run({ instruction: 'Design props.', scope: 'book', targetTotalCount: 4, maxStoryBibleCandidates: 2 }, toolContext),
    /impactAnalysis must be a non-empty string/,
  );
});

test('generate_prop_system_preview throws when candidates are empty for book scope', async () => {
  const { tool } = createTool(validLlmOutput({ storyBiblePreview: { candidates: [] } }));

  await assert.rejects(
    () => tool.run({ instruction: 'Design props.', scope: 'book', targetTotalCount: 4, maxStoryBibleCandidates: 2 }, toolContext),
    /at least 2 item Story Bible candidates/,
  );
});

test('generate_prop_system_preview throws when a Story Bible candidate is not item', async () => {
  const output = validLlmOutput({
    storyBiblePreview: {
      candidates: [candidate('旧盟玉佩', 0), candidate('盐桥组织', 1, { entryType: 'faction' })],
    },
  });
  const { tool } = createTool(output);

  await assert.rejects(
    () => tool.run({ instruction: 'Design props.', scope: 'book', targetTotalCount: 4, maxStoryBibleCandidates: 2 }, toolContext),
    /candidates\[1\]\.entryType must be item/,
  );
});

test('generate_prop_system_preview throws when a candidate lacks prop constraints', async () => {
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
  const { tool } = createTool(validLlmOutput({ storyBiblePreview: { candidates: [badCandidate, candidate('盐桥工牌', 1)] } }));

  await assert.rejects(
    () => tool.run({ instruction: 'Design props.', scope: 'book', targetTotalCount: 4, maxStoryBibleCandidates: 2 }, toolContext),
    /metadata\.propSystem\.constraints must be a non-empty string array/,
  );
});

test('generate_prop_system_preview throws when book scope lacks a required layer', async () => {
  const output = validLlmOutput({
    propSystem: {
      scope: 'book',
      allocationRationale: 'Allocate props across every required layer for the book.',
      bookLevelProps: [],
      volumeLevelProps: [planItem('盐桥工牌', 'volume', true)],
      characterBoundProps: [planItem('妹妹旧铃', 'character', true)],
      chapterPropGuidelines: [guideline('临时搜证工具')],
    },
  });
  const { tool } = createTool(output);

  await assert.rejects(
    () => tool.run({ instruction: 'Design props.', scope: 'book', targetTotalCount: 4, maxStoryBibleCandidates: 2 }, toolContext),
    /bookLevelProps must contain at least one item/,
  );
});

test('generate_prop_system_preview throws when total prop slots are insufficient', async () => {
  const output = validLlmOutput({
    sceneOnlyCandidates: [],
  });
  const { tool } = createTool(output);

  await assert.rejects(
    () => tool.run({ instruction: 'Design props.', scope: 'book', targetTotalCount: 5, maxStoryBibleCandidates: 2 }, toolContext),
    /planned 4 prop slots, fewer than required 5/,
  );
});

test('generate_prop_system_preview propagates LLM failure without fallback content', async () => {
  const { tool, llm } = createTool(new Error('LLM timeout'));

  await assert.rejects(
    () => tool.run({ instruction: 'Design props.', scope: 'book', targetTotalCount: 4, maxStoryBibleCandidates: 2 }, toolContext),
    /LLM timeout/,
  );
  assert.equal(llm.calls.length, 1);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`generate prop system preview tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
