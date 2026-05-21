import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

type TestCase = { name: string; run: () => void };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function repoPath(...segments: string[]) {
  const candidates = [
    path.resolve(process.cwd(), '..', '..', ...segments),
    path.resolve(process.cwd(), ...segments),
  ];
  const resolved = candidates.find((candidate) => existsSync(candidate));
  if (!resolved) {
    throw new Error(`Unable to resolve path: ${segments.join('/')}`);
  }
  return resolved;
}

const schema = readFileSync(repoPath('apps', 'api', 'prisma', 'schema.prisma'), 'utf8');
const migration = readFileSync(
  repoPath('apps', 'api', 'prisma', 'migrations', '202605220001_mdsm_story_material_resources', 'migration.sql'),
  'utf8',
);

function modelBlock(modelName: string) {
  const match = schema.match(new RegExp(`model ${modelName} \\{([\\s\\S]*?)\\n\\}`));
  assert.ok(match, `Missing Prisma model ${modelName}`);
  return match[1];
}

test('MDSM resource models keep project ownership and traceability fields', () => {
  for (const modelName of ['MarketSnapshot', 'ComparableWork', 'DeconstructionNote', 'StoryMaterial']) {
    const block = modelBlock(modelName);
    assert.match(block, /projectId\s+String\s+@db\.Uuid/, `${modelName} must require projectId`);
    assert.match(block, /sourceTrace\s+Json\s+@default\("\{}"\)/, `${modelName} must keep sourceTrace JSON`);
    assert.match(block, /status\s+String\s+@default\("[^"]+"\)\s+@db\.VarChar\(50\)/, `${modelName} must keep status`);
    assert.match(block, /createdAt\s+DateTime\s+@default\(now\(\)\)/, `${modelName} must keep createdAt`);
    assert.match(block, /updatedAt\s+DateTime\s+@updatedAt/, `${modelName} must keep updatedAt`);
  }
});

test('StoryMaterial stores abstract JSONB structure instead of prose text fields', () => {
  const block = modelBlock('StoryMaterial');
  assert.match(block, /structure\s+Json\s+@default\("\{}"\)/);
  assert.match(block, /sourceNoteIds\s+Json\s+@default\("\[]"\)/);
  assert.doesNotMatch(block, /fullText|excerpt|passage|chapterText|proseDraft/i);
  assert.match(migration, /"structure" JSONB NOT NULL DEFAULT '\{\}'::jsonb/);
});

test('MDSM migration creates deployable tables, project foreign keys, and project-scoped indexes', () => {
  for (const tableName of ['MarketSnapshot', 'ComparableWork', 'DeconstructionNote', 'StoryMaterial']) {
    assert.match(migration, new RegExp(`CREATE TABLE "${tableName}"`), `${tableName} table must be created`);
    assert.match(
      migration,
      new RegExp(`ALTER TABLE "${tableName}" ADD CONSTRAINT "${tableName}_projectId_fkey"`),
      `${tableName} must have a project foreign key`,
    );
  }
  assert.match(migration, /ON DELETE CASCADE ON UPDATE CASCADE/);
  assert.match(migration, /"StoryMaterial_project_type_status_idx"/);
  assert.match(migration, /"DeconstructionNote_project_note_status_idx"/);
});

function main() {
  for (const item of tests) {
    item.run();
    console.log(`ok - ${item.name}`);
  }
}

main();
