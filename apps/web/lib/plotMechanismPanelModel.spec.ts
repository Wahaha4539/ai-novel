import assert from 'node:assert/strict';
import {
  buildPlotMechanismSummaryPath,
  buildPlotMechanismTrialFitRequest,
  createEmptyPlotMechanismDraft,
  filterPlotMechanismSummaries,
  plotMechanismCategoryLabel,
  plotMechanismCompleteness,
  plotMechanismDraftFromCandidate,
  plotMechanismDraftFromSummary,
  plotMechanismFilledParts,
  plotMechanismOutcomeLine,
  plotMechanismPositionLabel,
  plotMechanismPrimaryLine,
} from './plotMechanismPanelModel';
import type { PlotMechanismCandidate, PlotMechanismSummary } from './plotMechanismPanelModel';

type TestCase = { name: string; run: () => void };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function createSummary(input: Partial<PlotMechanismSummary> = {}): PlotMechanismSummary {
  return {
    id: 'plot_mystery:MYS001',
    patternType: 'plot_mystery',
    name: '同一物证两次变义',
    applicableScenes: ['线索', '审问'],
    overview: {
      premise: '可见物证先支持错误结论，二次校验后指向真正行动者。',
      trigger: '角色拿到人人都能看见的物证。',
      turn: '物证痕迹与证词冲突。',
      payoff: '主角获得追查真凶的合法入口。',
    },
    fitHints: {
      bestPosition: ['middle', 'late'],
      intensity: 4,
      targetMood: ['悬疑', '紧张'],
      avoid: ['不要靠突然出现的新证据翻盘。'],
    },
    sourceTrace: { sourceType: 'built_in_seed', sourceId: 'plot_mystery:MYS001', scope: 'global' },
    ...input,
  };
}

function createCandidate(input: Partial<PlotMechanismCandidate> = {}): PlotMechanismCandidate {
  return {
    id: 'plot_burning:B001',
    patternType: 'plot_burning',
    name: '败局换承诺',
    applicableScenes: ['反击', '团队'],
    structure: {
      premise: '主角把必输局改成公开承诺兑现。',
      trigger: '队友即将放弃。',
      escalation: '敌人要求主角承认失败。',
      turn: '主角公开承诺承担代价。',
      payoff: '队伍获得继续行动的合法士气。',
    },
    pacingAdvice: { bestPosition: ['late'], intensity: 5 },
    emotionalAdvice: { targetMood: ['燃', '振奋'] },
    conflictAdvice: { avoid: ['不要写成空喊口号。'], pressureSource: '公开挑战' },
    sourceTrace: { sourceType: 'built_in_seed', sourceId: 'plot_burning:B001', scope: 'global' },
    ...input,
  };
}

test('plot mechanism option labels display Chinese without changing stored enum values', () => {
  assert.equal(plotMechanismCategoryLabel('plot_funny'), '搞笑');
  assert.equal(plotMechanismCategoryLabel('plot_power'), '权谋/博弈');
  assert.equal(plotMechanismPositionLabel('handoff'), '章末交接');
  assert.equal(plotMechanismCategoryLabel('custom-tag'), 'custom-tag');
});

test('plot mechanism summary maps global built-in fields into display draft', () => {
  const draft = plotMechanismDraftFromSummary(createSummary());

  assert.equal(draft.patternType, 'plot_mystery');
  assert.equal(draft.premise, '可见物证先支持错误结论，二次校验后指向真正行动者。');
  assert.equal(draft.trigger, '角色拿到人人都能看见的物证。');
  assert.deepEqual(draft.bestPosition, ['middle', 'late']);
  assert.deepEqual(draft.avoid, ['不要靠突然出现的新证据翻盘。']);
  assert.deepEqual(draft.metadata.sourceTrace, { sourceType: 'built_in_seed', sourceId: 'plot_mystery:MYS001', scope: 'global' });
});

test('plot mechanism candidate maps detailed fields for trial fit cards', () => {
  const draft = plotMechanismDraftFromCandidate(createCandidate());

  assert.equal(draft.patternType, 'plot_burning');
  assert.equal(draft.escalation, '敌人要求主角承认失败。');
  assert.equal(draft.pressureSource, '公开挑战');
  assert.deepEqual(draft.targetMood, ['燃', '振奋']);
  assert.deepEqual(draft.avoid, ['不要写成空喊口号。']);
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

test('plot mechanism outcome helper falls back to turn or escalation for sparse cards', () => {
  assert.equal(plotMechanismOutcomeLine({ payoff: '', turn: '线索含义翻转。', escalation: '怀疑扩大。' }), '线索含义翻转。');
  assert.equal(plotMechanismOutcomeLine({ payoff: '', turn: '', escalation: '怀疑扩大。' }), '怀疑扩大。');
});

test('filterPlotMechanismSummaries applies category, scene, position, intensity, risk, and query filters', () => {
  const summaries = [
    createSummary({ id: 'plot_mystery:MYS001' }),
    createSummary({
      id: 'plot_funny:F001',
      patternType: 'plot_funny',
      name: '错把权限当客套',
      applicableScenes: ['误会', '关系互动'],
      fitHints: { bestPosition: ['early'], intensity: 3, targetMood: ['轻松'], avoid: ['不要写成段子合集。'] },
    }),
  ];

  assert.equal(filterPlotMechanismSummaries(summaries, { category: 'plot_mystery', scene: '线索', position: 'middle', minIntensity: 4, maxIntensity: 4, risk: '证据' }).length, 1);
  assert.equal(filterPlotMechanismSummaries(summaries, { query: '权限' })[0]?.id, 'plot_funny:F001');
});

test('summary and trial fit requests are read-only and keep project context only as route context', () => {
  assert.equal(
    buildPlotMechanismSummaryPath('project-a', { category: 'plot_mystery', limitPerCategory: 50, maxTotal: 500 }),
    '/projects/project-a/plot-mechanisms/summaries?requestedCategories=plot_mystery&limitPerCategory=50&maxTotal=500',
  );
  assert.deepEqual(buildPlotMechanismTrialFitRequest('project-a', { category: 'plot_mystery', limit: 12 }), {
    method: 'GET',
    path: '/projects/project-a/plot-mechanisms/candidates?requestedCategories=plot_mystery&limit=12',
  });
  assert.throws(() => buildPlotMechanismSummaryPath('project-a', { category: 'standard' }), /剧情机制类型/);
  assert.throws(() => buildPlotMechanismTrialFitRequest('', { limit: 12 }), /projectId/);
});

for (const item of tests) {
  item.run();
  console.log(`ok - ${item.name}`);
}
