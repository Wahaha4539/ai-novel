import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import {
  GenerateProjectAssetUpdatePreviewTool,
  PersistProjectAssetUpdateTool,
  type ProjectAssetUpdatePreviewOutput,
  ValidateProjectAssetUpdateTool,
} from './project-asset-update.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const toolContext: ToolContext = {
  agentRunId: 'run-asset-update',
  projectId: 'project-1',
  mode: 'plan',
  approved: false,
  outputs: {},
  policy: {},
};

const baseCharacter = {
  id: 'char-1',
  name: 'Lin',
  alias: ['L'],
  roleType: 'lead',
  personalityCore: 'Careful investigator.',
  motivation: 'Find the old archive.',
  speechStyle: 'Short sentences.',
  backstory: 'Raised near the archive.',
  growthArc: 'Learns to trust allies.',
  isDead: false,
  scope: 'global',
  activeFromChapter: 1,
  activeToChapter: null,
  metadata: {},
};

function createPrisma(options: { lockedLorebook?: boolean } = {}) {
  const updates: Array<Record<string, unknown>> = [];
  const prisma = {
    updates,
    project: {
      async findUnique() {
        return { id: 'project-1' };
      },
    },
    character: {
      async findMany() {
        return [baseCharacter];
      },
      async findFirst(args: { where: { id?: string; projectId: string } }) {
        return args.where.projectId === 'project-1' && (!args.where.id || args.where.id === 'char-1') ? baseCharacter : null;
      },
      async update(args: { data: Record<string, unknown> }) {
        updates.push(args.data);
        return { ...baseCharacter, ...args.data };
      },
    },
    lorebookEntry: {
      async findMany() {
        return [];
      },
      async findFirst() {
        return {
          id: 'entry-1',
          title: 'Oathfire',
          entryType: 'power_system',
          content: 'Existing power system content.',
          summary: 'Existing summary.',
          tags: ['power'],
          priority: 70,
          triggerKeywords: ['Oathfire'],
          relatedEntityIds: [],
          status: options.lockedLorebook ? 'locked' : 'active',
          metadata: options.lockedLorebook ? { locked: true } : {},
        };
      },
    },
    writingRule: {
      async findMany() {
        return [];
      },
      async findFirst() {
        return null;
      },
    },
    chapter: { async findMany() { return []; } },
    volume: { async findMany() { return []; } },
    relationshipEdge: { async findMany() { return []; } },
    timelineEvent: { async findMany() { return []; } },
    async $transaction(callback: (tx: unknown) => Promise<unknown>) {
      return callback(prisma);
    },
  };
  return prisma;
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
        result: { text: JSON.stringify(response), model: 'mock-model', usage: { total_tokens: 12 }, elapsedMs: 1 },
      };
    },
  };
}

function characterPreview(): ProjectAssetUpdatePreviewOutput {
  return {
    candidates: [
      {
        candidateId: 'pau_character_1',
        assetType: 'character',
        assetId: 'char-1',
        label: 'Lin',
        before: baseCharacter,
        after: { ...baseCharacter, personalityCore: 'Sharper and more decisive.' },
        fieldDiff: { personalityCore: 'Sharper and more decisive.' },
        rationale: 'User asked to strengthen the character profile.',
        risks: [],
        sourceTrace: {
          sourceKind: 'planned_project_asset_update',
          originTool: 'generate_project_asset_update_preview',
          agentRunId: 'run-asset-update',
          assetType: 'character',
          assetId: 'char-1',
          instruction: 'Make Lin more decisive.',
        },
        metadata: {},
      },
    ],
    assumptions: [],
    risks: [],
    writePlan: {
      mode: 'preview_only',
      target: 'ProjectAsset',
      sourceKind: 'planned_project_asset_update',
      requiresValidation: true,
      requiresApprovalBeforePersist: true,
      supportedAssetTypes: ['character', 'lorebook_entry', 'writing_rule'],
    },
  };
}

function lorebookPreview(): ProjectAssetUpdatePreviewOutput {
  const preview = characterPreview();
  preview.candidates = [{
    ...preview.candidates[0],
    candidateId: 'pau_lorebook_1',
    assetType: 'lorebook_entry',
    assetId: 'entry-1',
    label: 'Oathfire',
    before: {},
    after: { content: 'Revised content.' },
    fieldDiff: { content: 'Revised content.' },
    sourceTrace: {
      sourceKind: 'planned_project_asset_update',
      originTool: 'generate_project_asset_update_preview',
      agentRunId: 'run-asset-update',
      assetType: 'lorebook_entry',
      assetId: 'entry-1',
      instruction: 'Update Oathfire.',
    },
  }];
  return preview;
}

test('generate_project_asset_update_preview returns a traced character update candidate', async () => {
  const llm = createLlm({
    changes: { personalityCore: 'Sharper and more decisive.', motivation: 'Expose the archive conspiracy.' },
    rationale: 'Strengthens the character asset without creating a new one.',
    assumptions: ['Target is the existing character.'],
    risks: ['Needs approval.'],
  });
  const tool = new GenerateProjectAssetUpdatePreviewTool(llm as never, createPrisma() as never);

  const output = await tool.run(
    { assetType: 'character', name: 'L', instruction: 'Make Lin more decisive.' },
    toolContext,
  );

  assert.equal(output.candidates.length, 1);
  assert.equal(output.candidates[0].assetId, 'char-1');
  assert.equal(output.candidates[0].fieldDiff.personalityCore, 'Sharper and more decisive.');
  assert.equal(output.candidates[0].sourceTrace.agentRunId, 'run-asset-update');
  assert.equal(llm.calls[0].options.appStep, 'generate_project_asset_update_preview');
});

test('generate_project_asset_update_preview fails when LLM returns no changes', async () => {
  const tool = new GenerateProjectAssetUpdatePreviewTool(createLlm({ changes: {}, risks: ['Cannot resolve edit.'] }) as never, createPrisma() as never);
  await assert.rejects(
    () => tool.run({ assetType: 'character', name: 'Lin', instruction: 'Change the asset.' }, toolContext),
    /non-empty changes object/,
  );
});

test('validate_project_asset_update rejects locked lorebook entries', async () => {
  const tool = new ValidateProjectAssetUpdateTool(createPrisma({ lockedLorebook: true }) as never);

  const output = await tool.run({ preview: lorebookPreview() }, toolContext);

  assert.equal(output.valid, false);
  assert.equal(output.accepted.length, 0);
  assert.match(output.rejected[0].reasons.join('\n'), /Locked LorebookEntry/);
});

test('persist_project_asset_update requires approval and writes accepted character updates', async () => {
  const prisma = createPrisma();
  const validateTool = new ValidateProjectAssetUpdateTool(prisma as never);
  const validation = await validateTool.run({ preview: characterPreview() }, toolContext);
  assert.equal(validation.valid, true);

  const invalidatedChapterContexts: string[] = [];
  const invalidatedRecall: string[] = [];
  const cache = {
    async deleteProjectChapterContexts(projectId: string) {
      invalidatedChapterContexts.push(projectId);
    },
    async deleteProjectRecallResults(projectId: string) {
      invalidatedRecall.push(projectId);
    },
  };
  const persistTool = new PersistProjectAssetUpdateTool(prisma as never, cache as never);

  await assert.rejects(
    () => persistTool.run({ preview: characterPreview(), validation }, { ...toolContext, mode: 'act', approved: false }),
    /requires explicit user approval/,
  );

  const result = await persistTool.run(
    { preview: characterPreview(), validation },
    { ...toolContext, mode: 'act', approved: true },
  );

  assert.equal(result.updatedCount, 1);
  assert.equal(prisma.updates[0].personalityCore, 'Sharper and more decisive.');
  assert.deepEqual(invalidatedChapterContexts, ['project-1']);
  assert.deepEqual(invalidatedRecall, ['project-1']);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`project asset update tool tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
