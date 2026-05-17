import assert from 'node:assert/strict';
import type { ChapterPattern } from '../types/dashboard';
import {
  buildPlotMechanismArchiveRequest,
  buildPlotMechanismCreateRequest,
  buildPlotMechanismDeleteRequest,
  buildPlotMechanismPayload,
  buildPlotMechanismTrialFitRequest,
  buildPlotMechanismUpdateRequest,
  createEmptyPlotMechanismDraft,
  filterPlotMechanisms,
  isPlotMechanismPattern,
  plotMechanismCompleteness,
  plotMechanismCategoryLabel,
  plotMechanismDraftFromPattern,
  plotMechanismFilledParts,
  plotMechanismOutcomeLine,
  plotMechanismPositionLabel,
  plotMechanismPrimaryLine,
  plotMechanismStatusLabel,
} from './plotMechanismPanelModel';

type TestCase = { name: string; run: () => void };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function createPattern(input: Partial<ChapterPattern> = {}): ChapterPattern {
  return {
    id: 'pattern-1',
    projectId: 'project-a',
    patternType: 'plot_mystery',
    name: 'Fair clue reversal',
    applicableScenes: ['chapter-middle', 'clue'],
    structure: {
      premise: 'A visible clue changes meaning.',
      trigger: 'A witness contradicts the first reading.',
      payoff: 'The contradiction opens the next pursuit.',
      avoid: ['unfair hidden clue'],
    },
    pacingAdvice: { intensity: 4, bestPosition: ['middle'] },
    emotionalAdvice: { targetMood: ['suspense'], tonalRisk: 'Do not hide required facts.' },
    conflictAdvice: { pressureSource: 'conflicting testimony', avoid: ['fake clue'] },
    status: 'active',
    metadata: { plotMechanism: true, tags: ['clue', 'reversal'], notes: 'Keep it fair.' },
    createdAt: '2026-05-17T00:00:00.000Z',
    updatedAt: '2026-05-17T00:00:00.000Z',
    ...input,
  };
}

function validDraft() {
  return {
    ...createEmptyPlotMechanismDraft(),
    patternType: 'plot_burning',
    name: 'Public promise under pressure',
    status: 'active',
    applicableScenes: ['chapter-end', 'promise'],
    tags: ['burning', 'promise'],
    bestPosition: ['climax'],
    intensity: 5,
    premise: 'The protagonist makes a visible promise that raises the stakes.',
    trigger: 'The opponent forces a public answer.',
    escalation: 'Backing down would cost an ally.',
    turn: 'The protagonist accepts a harder condition.',
    payoff: 'The next chapter must honor the promise.',
    avoid: ['empty shouting'],
    targetMood: ['burning'],
    tonalRisk: 'Keep the cost concrete.',
    pressureSource: 'public challenge',
    notes: 'Works only when the promise changes the next action.',
  };
}

test('buildPlotMechanismPayload creates structured ChapterPattern data without raw JSON editing', () => {
  const payload = buildPlotMechanismPayload(validDraft());

  assert.equal(payload.patternType, 'plot_burning');
  assert.equal(payload.status, 'active');
  assert.deepEqual(payload.applicableScenes, ['chapter-end', 'promise']);
  assert.deepEqual(payload.structure, {
    premise: 'The protagonist makes a visible promise that raises the stakes.',
    trigger: 'The opponent forces a public answer.',
    escalation: 'Backing down would cost an ally.',
    turn: 'The protagonist accepts a harder condition.',
    payoff: 'The next chapter must honor the promise.',
    avoid: ['empty shouting'],
  });
  assert.deepEqual(payload.pacingAdvice, { intensity: 5, bestPosition: ['climax'] });
  assert.deepEqual(payload.emotionalAdvice, { targetMood: ['burning'], tonalRisk: 'Keep the cost concrete.' });
  assert.deepEqual(payload.conflictAdvice, { pressureSource: 'public challenge', avoid: ['empty shouting'] });
  assert.deepEqual(payload.metadata, { plotMechanism: true, tags: ['burning', 'promise'], notes: 'Works only when the promise changes the next action.' });
});

test('buildPlotMechanismPayload rejects invalid structure fields before submit', () => {
  assert.throws(() => buildPlotMechanismPayload({ ...validDraft(), name: '' }), /名称不能为空/);
  assert.throws(() => buildPlotMechanismPayload({ ...validDraft(), patternType: 'standard' }), /plot_/);
  assert.throws(() => buildPlotMechanismPayload({ ...validDraft(), applicableScenes: [] }), /适用场景/);
  assert.throws(() => buildPlotMechanismPayload({ ...validDraft(), premise: '' }), /premise/);
  assert.throws(() => buildPlotMechanismPayload({ ...validDraft(), intensity: 6 }), /强度/);
  assert.throws(() => buildPlotMechanismPayload({ ...validDraft(), tags: [1] as unknown as string[] }), /标签必须是字符串数组/);
});

test('plot mechanism option labels display Chinese without changing stored enum values', () => {
  assert.equal(plotMechanismCategoryLabel('plot_funny'), '搞笑');
  assert.equal(plotMechanismCategoryLabel('plot_power'), '权谋/博弈');
  assert.equal(plotMechanismStatusLabel('draft'), '草稿');
  assert.equal(plotMechanismStatusLabel('active'), '已启用');
  assert.equal(plotMechanismPositionLabel('handoff'), '章末交接');
  assert.equal(plotMechanismCategoryLabel('custom-tag'), 'custom-tag');
});

test('plot mechanism editor derives structured fields from existing ChapterPattern rows', () => {
  const draft = plotMechanismDraftFromPattern(createPattern());

  assert.equal(draft.patternType, 'plot_mystery');
  assert.equal(draft.premise, 'A visible clue changes meaning.');
  assert.deepEqual(draft.avoid, ['unfair hidden clue', 'fake clue']);
  assert.deepEqual(draft.tags, ['clue', 'reversal']);
  assert.deepEqual(draft.bestPosition, ['middle']);
  assert.equal(draft.intensity, 4);
});

test('plot mechanism display helpers expose mechanism clarity without inventing missing fields', () => {
  const draft = {
    ...createEmptyPlotMechanismDraft(),
    premise: '队伍被迫扎营，夜间事件推动关系、恐惧和线索。',
    payoff: '下一章必须处理营地留下的失踪痕迹。',
    avoid: ['不要把营地写成单纯休息'],
  };

  assert.equal(plotMechanismPrimaryLine(draft), '队伍被迫扎营，夜间事件推动关系、恐惧和线索。');
  assert.equal(plotMechanismOutcomeLine(draft), '下一章必须处理营地留下的失踪痕迹。');
  assert.deepEqual(plotMechanismFilledParts(draft), ['premise', 'payoff', 'avoid']);
  assert.deepEqual(plotMechanismCompleteness(draft), { filled: 3, total: 6 });
  assert.equal(plotMechanismPrimaryLine(createEmptyPlotMechanismDraft()), '未填写机制概况');
});

test('plot mechanism outcome helper falls back to turn or escalation for older sparse cards', () => {
  assert.equal(plotMechanismOutcomeLine({ payoff: '', turn: '线索含义翻转。', escalation: '怀疑扩大。' }), '线索含义翻转。');
  assert.equal(plotMechanismOutcomeLine({ payoff: '', turn: '', escalation: '怀疑扩大。' }), '怀疑扩大。');
});

test('filterPlotMechanisms applies category, tag, scene, position, intensity, risk, and status filters', () => {
  const patterns = [
    createPattern({ id: 'active-match' }),
    createPattern({
      id: 'draft-other',
      patternType: 'plot_funny',
      status: 'draft',
      applicableScenes: ['opening'],
      pacingAdvice: { intensity: 2, bestPosition: ['opening'] },
      metadata: { plotMechanism: true, tags: ['comedy'] },
      emotionalAdvice: { tonalRisk: 'Do not deflate danger.' },
    }),
    createPattern({ id: 'not-mechanism', patternType: 'standard', metadata: {} }),
  ];

  assert.equal(filterPlotMechanisms(patterns, { status: 'active', category: 'plot_mystery', tag: 'clue', scene: 'clue', position: 'middle', minIntensity: 3, maxIntensity: 5, risk: 'hidden' }).length, 1);
  assert.equal(filterPlotMechanisms(patterns, { query: 'comedy' })[0]?.id, 'draft-other');
  assert.equal(isPlotMechanismPattern(patterns[2]), false);
});

test('CRUD requests always include projectId and use ChapterPattern endpoints', () => {
  const draft = validDraft();

  assert.deepEqual(buildPlotMechanismCreateRequest('project-a', draft), {
    method: 'POST',
    path: '/projects/project-a/chapter-patterns',
    body: buildPlotMechanismPayload(draft),
  });
  assert.deepEqual(buildPlotMechanismUpdateRequest('project-a', 'pattern-1', draft), {
    method: 'PATCH',
    path: '/projects/project-a/chapter-patterns/pattern-1',
    body: buildPlotMechanismPayload(draft),
  });
  assert.deepEqual(buildPlotMechanismArchiveRequest('project-a', 'pattern-1'), {
    method: 'PATCH',
    path: '/projects/project-a/chapter-patterns/pattern-1',
    body: { status: 'archived' },
  });
  assert.deepEqual(buildPlotMechanismDeleteRequest('project-a', 'pattern-1'), {
    method: 'DELETE',
    path: '/projects/project-a/chapter-patterns/pattern-1',
  });
  assert.throws(() => buildPlotMechanismCreateRequest('', draft), /projectId/);
});

test('trial fit request is read-only and scoped to the selected project', () => {
  assert.deepEqual(buildPlotMechanismTrialFitRequest('project-a', { category: 'plot_mystery', limit: 12 }), {
    method: 'GET',
    path: '/projects/project-a/plot-mechanisms/candidates?requestedCategories=plot_mystery&limit=12',
  });
  assert.throws(() => buildPlotMechanismTrialFitRequest('project-a', { category: 'standard' }), /剧情机制类型/);
  assert.throws(() => buildPlotMechanismTrialFitRequest('', { limit: 12 }), /projectId/);
});

for (const item of tests) {
  item.run();
  console.log(`ok - ${item.name}`);
}
