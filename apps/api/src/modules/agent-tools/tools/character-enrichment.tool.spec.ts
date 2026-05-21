import assert from 'node:assert/strict';
import { AgentExecutorService } from '../../agent-runs/agent-executor.service';
import type { ToolContext } from '../base-tool';
import {
  GenerateCharacterEnrichmentPreviewTool,
  PersistCharacterEnrichmentTool,
  type CharacterEnrichmentPreviewOutput,
  ValidateCharacterEnrichmentPreviewTool,
} from './character-enrichment.tool';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

const toolContext: ToolContext = {
  agentRunId: 'run-character-enrichment',
  projectId: 'project-1',
  mode: 'plan',
  approved: false,
  outputs: {},
  policy: {},
};

const baseCharacter = {
  id: 'char-1',
  projectId: 'project-1',
  name: 'Lin',
  alias: [],
  roleType: 'lead',
  personalityCore: 'Quiet and careful.',
  motivation: 'Find the old archive.',
  speechStyle: null,
  backstory: null,
  growthArc: null,
  isDead: false,
  scope: 'global',
  activeFromChapter: 1,
  activeToChapter: null,
  source: 'auto_extracted',
  metadata: {},
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

function createPrisma() {
  const updates: Array<Record<string, unknown>> = [];
  const prisma = {
    updates,
    project: {
      async findUnique() {
        return { id: 'project-1', title: 'Archive Case', genre: 'mystery', theme: 'memory', tone: 'tense', logline: 'An investigator opens a sealed archive.', synopsis: 'A city hides a record of vanished names.', outline: 'Lin follows clues through the archive.' };
      },
    },
    character: {
      async findMany(args: { where?: { projectId?: string; id?: { in: string[] }; source?: { in: string[] } }; take?: number }) {
        if (args.where?.projectId && args.where.projectId !== 'project-1') return [];
        if (args.where?.id?.in && !args.where.id.in.includes(baseCharacter.id)) return [];
        if (args.where?.source?.in && !args.where.source.in.includes(baseCharacter.source)) return [];
        return [baseCharacter].slice(0, args.take ?? 1);
      },
      async findFirst(args: { where: { id?: string; projectId: string } }) {
        return args.where.projectId === 'project-1' && args.where.id === 'char-1' ? baseCharacter : null;
      },
      async update(args: { data: Record<string, unknown> }) {
        updates.push(args.data);
        return { ...baseCharacter, ...args.data, updatedAt: new Date('2026-01-02T00:00:00Z') };
      },
    },
    volume: { async findMany() { return [{ volumeNo: 1, title: 'First', synopsis: 'Archive hunt.', objective: 'Open the file.', chapterCount: 12 }]; } },
    chapter: { async findMany() { return [{ chapterNo: 1, title: 'Door', objective: 'Find the key.', conflict: 'Locked records.', outline: 'Lin enters the archive.' }]; } },
    lorebookEntry: { async findMany() { return []; } },
    relationshipEdge: { async findMany() { return []; } },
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

function completeChanges() {
  return {
    roleType: 'lead investigator',
    personalityCore: 'Careful, guilt-driven, and quietly defiant when institutions hide the truth.',
    motivation: 'She needs to expose why the archive erased her family record and who benefits from the silence.',
    speechStyle: 'Low, economical sentences with precise questions and rare flashes of dry anger.',
    backstory: 'She grew up near the archive after her mother vanished from public records, learning to distrust official histories.',
    growthArc: 'Moves from cautious evidence collector to someone willing to risk public betrayal for a living witness.',
    alias: ['L'],
    metadata: { enrichmentNotes: 'Keep her archive wound active in dialogue and choices.' },
  };
}

function characterPreview(): CharacterEnrichmentPreviewOutput {
  const trace = {
    sourceKind: 'planned_character_enrichment' as const,
    originTool: 'generate_character_enrichment_preview' as const,
    agentRunId: 'run-character-enrichment',
    characterId: 'char-1',
    instruction: 'Enrich imported characters.',
  };
  return {
    candidates: [
      {
        candidateId: 'ce_character_1',
        characterId: 'char-1',
        name: 'Lin',
        before: baseCharacter,
        after: { ...baseCharacter, ...completeChanges(), metadata: { sourceKind: 'planned_character_enrichment', sourceTrace: trace } },
        fieldDiff: completeChanges(),
        rationale: 'The imported role lacked reusable writing anchors.',
        risks: [],
        sourceTrace: trace,
        metadata: {},
      },
    ],
    assumptions: [],
    risks: [],
    writePlan: {
      mode: 'preview_only',
      target: 'Character',
      sourceKind: 'planned_character_enrichment',
      requiresValidation: true,
      requiresApprovalBeforePersist: true,
      allowedFields: ['roleType', 'personalityCore', 'motivation', 'speechStyle', 'backstory', 'growthArc'],
    },
  };
}

test('generate_character_enrichment_preview returns traced batch candidates', async () => {
  const llm = createLlm({
    candidates: [
      {
        characterId: 'char-1',
        changes: completeChanges(),
        rationale: 'Turn the extracted role into a usable long-form profile.',
        risks: ['Inference from outline context.'],
      },
    ],
    assumptions: ['Lin is the lead because the existing roleType says lead.'],
    risks: [],
  });
  const tool = new GenerateCharacterEnrichmentPreviewTool(llm as never, createPrisma() as never);

  const output = await tool.run(
    { instruction: 'Enrich imported characters.', sourceFilter: ['auto_extracted'], selectionMode: 'by_source' },
    toolContext,
  );

  assert.equal(output.candidates.length, 1);
  assert.equal(output.candidates[0].characterId, 'char-1');
  assert.equal(output.candidates[0].fieldDiff.growthArc, completeChanges().growthArc);
  assert.equal(output.candidates[0].sourceTrace.agentRunId, 'run-character-enrichment');
  assert.equal(llm.calls[0].options.appStep, 'generate_character_enrichment_preview');

  const executor = new AgentExecutorService({} as never, {} as never, {} as never, {} as never) as unknown as { assertSchema: (schema: unknown, value: unknown, path: string) => void };
  assert.doesNotThrow(() => executor.assertSchema(tool.outputSchema, output, 'generate_character_enrichment_preview.output'));
});

test('generate_character_enrichment_preview normalizes longline scope aliases', async () => {
  const llm = createLlm({
    candidates: [
      {
        characterId: 'char-1',
        changes: { ...completeChanges(), scope: 'series_recurring' },
        rationale: 'Turn the extracted role into a whole-book recurring profile.',
        risks: [],
      },
    ],
    assumptions: [],
    risks: [],
  });
  const tool = new GenerateCharacterEnrichmentPreviewTool(llm as never, createPrisma() as never);

  const output = await tool.run({ instruction: 'Enrich longline characters.' }, toolContext);

  assert.equal(output.candidates[0].fieldDiff.scope, 'global');
  assert.equal(output.candidates[0].after.scope, 'global');
});

test('generate_character_enrichment_preview fails when reusable profile remains incomplete', async () => {
  const changes = completeChanges();
  delete (changes as Record<string, unknown>).growthArc;
  const tool = new GenerateCharacterEnrichmentPreviewTool(createLlm({ candidates: [{ characterId: 'char-1', changes }] }) as never, createPrisma() as never);

  await assert.rejects(
    () => tool.run({ instruction: 'Enrich imported characters.' }, toolContext),
    /growthArc/,
  );
});

test('validate_character_enrichment_preview rejects unknown character ids', async () => {
  const preview = characterPreview();
  preview.candidates[0].characterId = 'missing-char';
  preview.candidates[0].sourceTrace.characterId = 'missing-char';
  const tool = new ValidateCharacterEnrichmentPreviewTool(createPrisma() as never);

  const output = await tool.run({ preview }, toolContext);

  assert.equal(output.valid, false);
  assert.equal(output.accepted.length, 0);
  assert.match(output.rejected[0].reasons.join('\n'), /Character not found/);
});

test('persist_character_enrichment requires approval and writes accepted updates', async () => {
  const prisma = createPrisma();
  const validateTool = new ValidateCharacterEnrichmentPreviewTool(prisma as never);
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
  const persistTool = new PersistCharacterEnrichmentTool(prisma as never, cache as never);

  await assert.rejects(
    () => persistTool.run({ preview: characterPreview(), validation }, { ...toolContext, mode: 'act', approved: false }),
    /requires explicit user approval/,
  );

  const result = await persistTool.run(
    { preview: characterPreview(), validation },
    { ...toolContext, mode: 'act', approved: true },
  );

  assert.equal(result.updatedCount, 1);
  assert.equal(prisma.updates[0].growthArc, completeChanges().growthArc);
  assert.deepEqual(invalidatedChapterContexts, ['project-1']);
  assert.deepEqual(invalidatedRecall, ['project-1']);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
  console.log(`character enrichment tool tests passed: ${tests.length}/${tests.length}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
