import assert from 'node:assert/strict';
import {
  buildComparableWorkPayload,
  buildDeconstructionNotePayload,
  buildMarketSnapshotPayload,
  buildStoryMaterialPayload,
  comparableWorkToForm,
  marketSnapshotToForm,
  parseCsvList,
  parseJsonObject,
} from './marketStoryMaterialPanelModel';

type TestCase = { name: string; run: () => void };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

test('CSV parsing trims duplicates without inventing tags', () => {
  assert.deepEqual(parseCsvList('玄幻, 爽文，玄幻\n升级'), ['玄幻', '爽文', '升级']);
  assert.deepEqual(parseCsvList(''), []);
});

test('JSON object parsing rejects arrays and required empty structures', () => {
  assert.deepEqual(parseJsonObject('{"wordCountRange":"80w"}', '观察条件'), { wordCountRange: '80w' });
  assert.throws(() => parseJsonObject('[]', '观察条件'), /观察条件 必须是 JSON 对象/);
  assert.throws(() => parseJsonObject('{}', '抽象结构', false), /抽象结构 不能为空对象/);
});

test('market and comparable payloads write manual sourceTrace instead of crawler metadata', () => {
  const snapshot = buildMarketSnapshotPayload({
    platformTarget: '起点',
    genreTagsText: '玄幻,升级',
    queryScopeText: '{"wordCountRange":"80-150万"}',
    summary: '近期榜单偏好高压升级。',
    status: '',
  });
  const work = buildComparableWorkPayload({
    marketSnapshotId: 'snapshot-a',
    title: '参考作品',
    authorName: '',
    platform: '起点',
    genreTagsText: '玄幻',
    wordCountRange: '',
    heatSignalsText: '{}',
    userNotes: '只记录元信息和笔记。',
    status: 'active',
  });

  assert.equal(snapshot.sourceTrace?.sourceType, 'market_observation');
  assert.equal(work.sourceTrace?.sourceType, 'comparable_work_metadata');
  assert.equal(work.marketSnapshotId, 'snapshot-a');
});

test('market and comparable rows can be edited through stable form snapshots', () => {
  assert.deepEqual(marketSnapshotToForm({
    platformTarget: '起点',
    genreTags: ['玄幻', '升级'],
    queryScope: { wordCountRange: '80-150万' },
    summary: '高压升级。',
    status: 'active',
  }), {
    platformTarget: '起点',
    genreTagsText: '玄幻, 升级',
    queryScopeText: '{\n  "wordCountRange": "80-150万"\n}',
    summary: '高压升级。',
    status: 'active',
  });
  assert.equal(comparableWorkToForm({
    marketSnapshotId: 'snapshot-a',
    title: '参考作品',
    authorName: null,
    platform: '起点',
    genreTags: ['玄幻'],
    wordCountRange: '100万',
    heatSignals: { rank: 8 },
    userNotes: '只记录元信息。',
    status: 'active',
  }).marketSnapshotId, 'snapshot-a');
});

test('deconstruction note payload keeps user note separate from extracted signals', () => {
  const note = buildDeconstructionNotePayload({
    comparableWorkId: 'work-a',
    title: '前三章节奏笔记',
    noteType: 'pacing',
    chapterRangeText: '{"start":1,"end":3}',
    content: '用户自己的拆解笔记。',
    extractedSignalsText: '{"hook":"开局高压目标"}',
    status: '',
  });

  assert.equal(note.status, 'draft');
  assert.equal(note.content, '用户自己的拆解笔记。');
  assert.deepEqual(note.extractedSignals, { hook: '开局高压目标' });
});

test('story material payload requires abstract structure and traces source notes', () => {
  const material = buildStoryMaterialPayload({
    materialType: 'plot_unit',
    title: '压力升级单元',
    platformTarget: '起点',
    genreTagsText: '玄幻',
    summary: '局部目标被连续加压，最后转化为新状态。',
    structureText: '{"entryState":"blocked","escalationBeats":["visible pressure"],"stateDelta":{"risk":["higher"]}}',
    fitCriteriaText: '{"chapterPosition":"middle"}',
    risksText: '["避免复述竞品桥段"]',
    sourceNoteIdsText: 'note-a,note-b',
    status: '',
  });

  assert.equal(material.status, 'active');
  assert.deepEqual(material.sourceNoteIds, ['note-a', 'note-b']);
  assert.deepEqual(material.sourceTrace, { sourceType: 'deconstruction_note', sourceNoteIds: ['note-a', 'note-b'], capturedBy: 'web_panel' });
  assert.throws(
    () => buildStoryMaterialPayload({
      materialType: 'plot_unit',
      title: '空结构',
      platformTarget: '',
      genreTagsText: '',
      summary: '摘要',
      structureText: '{}',
      fitCriteriaText: '{}',
      risksText: '[]',
      sourceNoteIdsText: '',
      status: '',
    }),
    /抽象结构 不能为空对象/,
  );
});

for (const item of tests) {
  item.run();
  console.log(`ok - ${item.name}`);
}
