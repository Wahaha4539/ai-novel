import assert from 'node:assert/strict';
import { PersistStoryBibleTool } from './persist-story-bible.tool';
import { ValidateStoryBibleTool } from './validate-story-bible.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const propSystemMetadata = {
  propCategory: 'foreshadow_clue',
  secondaryRoles: ['identity_token'],
  narrativeLevel: 'book',
  ownerOrFaction: '未揭示的旧案相关人',
  firstAppearanceSuggestion: '建议在第一卷中段以计划线索出现，不声明为已发生正文事实。',
  payoffPlan: '在中后期反转中回收，揭示持有者与旧案关系。',
  constraints: ['不能直接解决冲突，只能打开一个新问题。'],
  riskNotes: ['过早解释会削弱悬念。'],
};

function sourceTrace(index: number) {
  return {
    sourceKind: 'planned_story_bible_asset' as const,
    originTool: 'generate_prop_system_preview' as const,
    agentRunId: 'run-prop',
    candidateIndex: index,
    instruction: 'Design the book prop system.',
    focus: ['prop_system'],
    contextSources: [],
  };
}

function candidate(id: string, title: string, index: number) {
  return {
    candidateId: id,
    title,
    entryType: 'item',
    summary: `${title} is a long-term planned prop.`,
    content: `${title} is a complete Story Bible item candidate with ownership, limits, payoff, and recall keywords for later chapters.`,
    tags: ['道具', '线索物'],
    triggerKeywords: [title],
    relatedEntityIds: [],
    priority: 70,
    impactAnalysis: `${title} only affects later writing after approval and does not rewrite existing chapters.`,
    relatedExistingFacts: [],
    lockedFactHandling: `${title} adds compatible planned material and does not overwrite locked facts.`,
    sourceTrace: sourceTrace(index),
    metadata: {
      sourceKind: 'planned_story_bible_asset' as const,
      lifecycle: 'planned',
      sourceTool: 'generate_prop_system_preview',
      sourceTrace: sourceTrace(index),
      propSystem: propSystemMetadata,
    },
    diffKey: { title, entryType: 'item' },
    proposedFields: {
      title,
      entryType: 'item',
      summary: `${title} is a long-term planned prop.`,
      content: `${title} is a complete Story Bible item candidate with ownership, limits, payoff, and recall keywords for later chapters.`,
      tags: ['道具', '线索物'],
      triggerKeywords: [title],
      relatedEntityIds: [],
      priority: 70,
    },
  };
}

function preview() {
  return {
    candidates: [
      candidate('prop_1', '旧盏玉佩', 0),
      candidate('prop_2', '盐桥工牌', 1),
    ],
    assumptions: ['道具体系来自当前大纲。'],
    risks: ['写入前必须审批。'],
    writePlan: {
      mode: 'preview_only' as const,
      target: 'LorebookEntry' as const,
      sourceKind: 'planned_story_bible_asset' as const,
      requiresValidation: true,
      requiresApprovalBeforePersist: true,
    },
  };
}

function emptyReadPrisma() {
  return {
    lorebookEntry: { async findMany() { return []; } },
    character: { async findMany() { return []; } },
    chapter: { async findMany() { return []; } },
    volume: { async findMany() { return []; } },
    relationshipEdge: { async findMany() { return []; } },
    timelineEvent: { async findMany() { return []; } },
  };
}

test('ValidateStoryBibleTool preserves propSystem metadata in write preview', async () => {
  const tool = new ValidateStoryBibleTool(emptyReadPrisma() as never);
  const result = await tool.run(
    { preview: preview() as never },
    { agentRunId: 'run-prop', projectId: 'project-1', mode: 'plan', approved: false, outputs: {}, policy: {} },
  );

  assert.equal(result.valid, true);
  assert.deepEqual(result.accepted.map((item) => item.candidateId), ['prop_1', 'prop_2']);
  const metadata = result.writePreview.entries[0].after.metadata as Record<string, unknown>;
  assert.equal(metadata.sourceKind, 'planned_story_bible_asset');
  assert.deepEqual(metadata.propSystem, propSystemMetadata);
  assert.equal((metadata.sourceTrace as Record<string, unknown>).originTool, 'generate_prop_system_preview');
});

test('PersistStoryBibleTool writes selected prop item candidates and keeps scene-only out by selection', async () => {
  const createdData: Array<Record<string, unknown>> = [];
  const invalidatedProjectIds: string[] = [];
  const prisma = {
    async $transaction(callback: (tx: unknown) => Promise<unknown>) {
      return callback({
        lorebookEntry: {
          async findMany() { return []; },
          async create(args: { data: Record<string, unknown> }) {
            createdData.push(args.data);
            return { id: 'entry-1', title: args.data.title, entryType: args.data.entryType };
          },
          async update() {
            throw new Error('should not update');
          },
        },
        character: { async findMany() { return []; } },
        chapter: { async findMany() { return []; } },
        volume: { async findMany() { return []; } },
        relationshipEdge: { async findMany() { return []; } },
        timelineEvent: { async findMany() { return []; } },
      });
    },
  };
  const cache = {
    async deleteProjectRecallResults(projectId: string) {
      invalidatedProjectIds.push(projectId);
    },
  };
  const storyBiblePreview = preview();
  const validation = {
    valid: true,
    issueCount: 0,
    issues: [],
    accepted: [
      { candidateId: 'prop_1', title: '旧盏玉佩', entryType: 'item', action: 'create' as const, existingEntryId: null, sourceTrace: storyBiblePreview.candidates[0].sourceTrace },
      { candidateId: 'prop_2', title: '盐桥工牌', entryType: 'item', action: 'create' as const, existingEntryId: null, sourceTrace: storyBiblePreview.candidates[1].sourceTrace },
    ],
    rejected: [],
    writePreview: {
      target: 'LorebookEntry' as const,
      projectScope: 'context.projectId' as const,
      sourceKind: 'planned_story_bible_asset' as const,
      summary: { createCount: 2, updateCount: 0, rejectCount: 0 },
      entries: [
        { candidateId: 'prop_1', title: '旧盏玉佩', entryType: 'item', action: 'create' as const, existingEntryId: null, existingStatus: null, before: null, after: {}, fieldDiff: {}, sourceTrace: storyBiblePreview.candidates[0].sourceTrace },
        { candidateId: 'prop_2', title: '盐桥工牌', entryType: 'item', action: 'create' as const, existingEntryId: null, existingStatus: null, before: null, after: {}, fieldDiff: {}, sourceTrace: storyBiblePreview.candidates[1].sourceTrace },
      ],
      approvalMessage: 'ok',
    },
  };
  const tool = new PersistStoryBibleTool(prisma as never, cache as never);

  const result = await tool.run(
    { preview: storyBiblePreview as never, validation: validation as never, selectedCandidateIds: ['prop_1'] },
    { agentRunId: 'run-prop', projectId: 'project-1', mode: 'act', approved: true, outputs: {}, policy: {} },
  );

  assert.equal(result.createdCount, 1);
  assert.equal(result.skippedUnselectedCount, 1);
  assert.deepEqual(result.skippedUnselectedCandidates, [{ candidateId: 'prop_2', title: '盐桥工牌' }]);
  assert.equal(createdData[0].entryType, 'item');
  assert.equal(createdData[0].sourceType, 'agent_story_bible');
  const metadata = createdData[0].metadata as Record<string, unknown>;
  assert.equal(metadata.sourceKind, 'planned_story_bible_asset');
  assert.deepEqual(metadata.propSystem, propSystemMetadata);
  assert.equal((metadata.sourceTrace as Record<string, unknown>).originTool, 'generate_prop_system_preview');
  assert.deepEqual(invalidatedProjectIds, ['project-1']);
});

test('PersistStoryBibleTool rejects selected prop candidates that validate_story_bible did not accept', async () => {
  const tool = new PersistStoryBibleTool({
    async $transaction() {
      throw new Error('should not write');
    },
  } as never, { async deleteProjectRecallResults() {} } as never);
  const storyBiblePreview = preview();
  const validation = {
    valid: true,
    issueCount: 0,
    issues: [],
    accepted: [
      { candidateId: 'prop_1', title: '旧盏玉佩', entryType: 'item', action: 'create' as const, existingEntryId: null, sourceTrace: storyBiblePreview.candidates[0].sourceTrace },
    ],
    rejected: [],
    writePreview: {
      target: 'LorebookEntry' as const,
      projectScope: 'context.projectId' as const,
      sourceKind: 'planned_story_bible_asset' as const,
      summary: { createCount: 1, updateCount: 0, rejectCount: 0 },
      entries: [
        { candidateId: 'prop_1', title: '旧盏玉佩', entryType: 'item', action: 'create' as const, existingEntryId: null, existingStatus: null, before: null, after: {}, fieldDiff: {}, sourceTrace: storyBiblePreview.candidates[0].sourceTrace },
      ],
      approvalMessage: 'ok',
    },
  };

  await assert.rejects(
    () => tool.run(
      { preview: storyBiblePreview as never, validation: validation as never, selectedCandidateIds: ['prop_2'] },
      { agentRunId: 'run-prop', projectId: 'project-1', mode: 'act', approved: true, outputs: {}, policy: {} },
    ),
    /does not approve selected candidates/,
  );
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`story bible prop write tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
