import assert from 'node:assert/strict';
import {
  buildChapterMicroBeatAgentRequest,
  buildMicroBeatDiagnostics,
  formatStateDelta,
  normalizeChapterMicroBeats,
} from './chapterMicroBeatPanelModel';

type TestCase = { name: string; run: () => void };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

test('normalizes microBeats from structured craftBrief fields', () => {
  const beats = normalizeChapterMicroBeats([
    {
      beatNo: 2,
      participants: ['沈烬', '陆岚'],
      visibleAction: '沈烬递出伪造通行牌',
      obstacle: '守门人要求核对暗号',
      immediateResult: '陆岚被迫接话拖延',
      stateDelta: { risk: ['身份暴露风险升高'], relationship: ['临时互信增加'] },
      proseFunction: 'dialogue',
      materialRefs: [{ storyMaterialId: 'material-1', role: 'pacing_reference' }],
    },
    {
      beatNo: 1,
      participants: ['沈烬'],
      visibleAction: '沈烬确认暗巷入口',
      obstacle: '巡逻队提前换岗',
      immediateResult: '原计划失效',
      stateDelta: { position: ['从街口转入暗巷'] },
      proseFunction: 'action',
    },
  ]);

  assert.equal(beats[0].beatNo, 1);
  assert.equal(beats[1].materialRefs[0].storyMaterialId, 'material-1');
  assert.equal(formatStateDelta(beats[1].stateDelta), 'risk: 身份暴露风险升高；relationship: 临时互信增加');
});

test('microBeat diagnostics report structural coverage gaps', () => {
  const diagnostics = buildMicroBeatDiagnostics(normalizeChapterMicroBeats([
    { beatNo: 1, participants: [], visibleAction: '', obstacle: '门禁', immediateResult: '受阻', stateDelta: {}, proseFunction: 'action' },
    { beatNo: 2, participants: ['沈烬'], visibleAction: '递牌', obstacle: '盘问', immediateResult: '拖延成功', stateDelta: { information: ['暗号被确认'] }, proseFunction: 'reveal' },
  ]));

  assert.equal(diagnostics.actionDensityLabel, '2 个情节点');
  assert.equal(diagnostics.stateDeltaCoverage, '1/2');
  assert.deepEqual(diagnostics.missingParticipants, [1]);
  assert.deepEqual(diagnostics.missingAction, [1]);
  assert.deepEqual(diagnostics.missingStateDelta, [1]);
});

test('microBeat agent request keeps persist behind approval', () => {
  const request = buildChapterMicroBeatAgentRequest({
    operation: 'persist',
    chapter: { id: 'chapter-3', chapterNo: 3, title: '暗巷交易' },
    volume: { id: 'volume-1', projectId: 'project-1', volumeNo: 1, title: '雾港卷', status: 'planned' },
    microBeatCount: 12,
  });

  assert.match(request.message, /审批/);
  assert.match(request.message, /不要修改正文草稿/);
  assert.equal(request.pageContext.selectionIntent, 'chapter_microbeats_persist');
  assert.equal(request.pageContext.currentChapterId, 'chapter-3');
  assert.equal(request.pageContext.microBeatCount, 12);
});

for (const item of tests) {
  item.run();
  console.log(`ok - ${item.name}`);
}
