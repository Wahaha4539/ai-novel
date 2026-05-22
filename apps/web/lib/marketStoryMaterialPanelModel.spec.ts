import assert from 'node:assert/strict';
import {
  buildAutoDeconstructionAgentRequest,
  buildComparableWorkPayload,
  buildDeconstructionNotePayload,
  buildMarketSnapshotPayload,
  buildStoryMaterialPayload,
  buildStoryMaterialAdaptAgentRequest,
  buildStoryMaterialFilterOptions,
  buildStoryMaterialPreviewAgentRequest,
  comparableWorkToForm,
  extractDeconstructionReviewState,
  filterStoryMaterials,
  marketSnapshotToForm,
  parseCsvList,
  parseJsonObject,
  summarizeStoryMaterialStructure,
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

test('deconstruction review state reads only structured rubric fields', () => {
  const review = extractDeconstructionReviewState({
    status: 'draft',
    extractedSignals: {
      qualityReview: {
        valid: false,
        issues: [{ severity: 'error', code: 'TOO_CLOSE', message: '抽象层不足', targetRef: 'note-1' }],
        riskNotes: ['需要继续抽象'],
      },
      candidates: [
        { candidateId: 'candidate-a', title: '可迁移节奏', accepted: true },
        { candidateId: 'candidate-b', title: '过近桥段', accepted: false, reason: '未通过 LLM rubric' },
      ],
    },
  });

  assert.equal(review.rejected, true);
  assert.equal(review.valid, false);
  assert.deepEqual(review.issues, [{ severity: 'error', code: 'TOO_CLOSE', message: '抽象层不足', targetRef: 'note-1' }]);
  assert.deepEqual(review.risks, ['需要继续抽象']);
  assert.deepEqual(review.rejectedCandidates, [{ id: 'candidate-b', title: '过近桥段', reason: '未通过 LLM rubric' }]);
});

test('story material preview agent request carries explicit note context without writing', () => {
  const request = buildStoryMaterialPreviewAgentRequest({
    id: 'note-123',
    title: '三章节奏拆解',
    noteType: 'pacing',
  });

  assert.match(request.message, /StoryMaterial 预览/);
  assert.match(request.message, /不要直接写入/);
  assert.deepEqual(request.pageContext, {
    sourcePage: 'market_materials',
    selectionIntent: 'story_material_preview_from_deconstruction_note',
    selectedDeconstructionNoteId: 'note-123',
    selectedDeconstructionNoteTitle: '三章节奏拆解',
    selectedDeconstructionNoteType: 'pacing',
  });
});

test('auto deconstruction agent request sends pasted text without manual source steps', () => {
  const request = buildAutoDeconstructionAgentRequest({
    comparableWorkId: 'work-123',
    title: '前三章节奏样本',
    noteType: 'pacing',
    chapterRangeText: '{"start":1,"end":3}',
    content: '主角在压力下连续失去选择，但每一段都换来新的可行动线索。',
  });

  assert.match(request.message, /自动拆成 DeconstructionNote 预览/);
  assert.match(request.message, /generate_deconstruction_note_preview -> validate_deconstruction_note/);
  assert.doesNotMatch(request.message, /显式审批|风险确认|来源确认/);
  assert.equal(request.pageContext.selectionIntent, 'auto_deconstruction_from_text');
  assert.equal(request.pageContext.selectedText, '主角在压力下连续失去选择，但每一段都换来新的可行动线索。');
  assert.equal(request.pageContext.selectedComparableWorkId, 'work-123');
  assert.equal(request.pageContext.selectedDeconstructionNoteType, 'pacing');
  assert.equal(request.pageContext.selectedChapterRangeText, '{"start":1,"end":3}');
});

test('auto deconstruction agent request carries uploaded text attachment', () => {
  const request = buildAutoDeconstructionAgentRequest({
    comparableWorkId: '',
    title: '上传拆文章节',
    noteType: 'plot_unit',
    chapterRangeText: '',
    content: '',
  }, {
    id: 'att-1',
    kind: 'creative_document',
    provider: 'tmpfile.link',
    fileName: 'sample.md',
    extension: 'md',
    size: 1024,
    url: 'https://tmpfile.link/sample.md',
    uploadedAt: '2026-05-22T00:00:00.000Z',
  });

  assert.match(request.message, /read_source_document -> generate_deconstruction_note_preview/);
  assert.equal(request.pageContext.selectionIntent, 'auto_deconstruction_from_file');
  assert.equal(request.pageContext.selectedDocumentFileName, 'sample.md');
  assert.deepEqual(request.attachments?.map((item) => item.id), ['att-1']);
});

test('story material filters use structured resource fields', () => {
  const materials = [
    { id: 'm1', materialType: 'plot_unit', platformTarget: '起点', genreTags: ['玄幻', '升级'], status: 'active' },
    { id: 'm2', materialType: 'pacing_pattern', platformTarget: '番茄', genreTags: ['都市'], status: 'archived' },
  ];

  assert.deepEqual(buildStoryMaterialFilterOptions(materials), {
    materialTypes: ['pacing_pattern', 'plot_unit'],
    platformTargets: ['番茄', '起点'],
    genreTags: ['升级', '玄幻', '都市'],
    statuses: ['active', 'archived'],
  });
  assert.deepEqual(filterStoryMaterials(materials, { materialType: 'plot_unit', genreTag: '升级' }).map((item) => item.id), ['m1']);
  assert.deepEqual(filterStoryMaterials(materials, { status: 'active', platformTarget: '番茄' }).map((item) => item.id), []);
});

test('story material cards summarize structure without prose fallback', () => {
  assert.deepEqual(summarizeStoryMaterialStructure({
    entryState: '主角被资源限制卡住',
    localGoal: '拿到进入禁区的凭证',
    obstacles: ['看守不信任', '竞争者抢先'],
    stateDelta: { risk: ['暴露身份'], relationship: ['临时同盟成形'] },
  }), [
    { label: '入口状态', value: '主角被资源限制卡住' },
    { label: '局部目标', value: '拿到进入禁区的凭证' },
    { label: '阻力', value: '看守不信任 / 竞争者抢先' },
    { label: '状态变化', value: 'risk: 暴露身份；relationship: 临时同盟成形' },
  ]);
});

test('story material adapt request is read-only and carries selected material context', () => {
  const request = buildStoryMaterialAdaptAgentRequest(
    { id: 'material-1', title: '压迫升级单元', materialType: 'plot_unit' },
    { volumeId: 'volume-1', volumeNo: 1, chapterId: 'chapter-3', chapterNo: 3, chapterTitle: '暗巷交易' },
  );

  assert.match(request.message, /只读试配/);
  assert.match(request.message, /不要写入数据库/);
  assert.equal(request.pageContext.selectionIntent, 'story_material_readonly_adaptation');
  assert.deepEqual(request.pageContext.selectedStoryMaterialIds, ['material-1']);
  assert.equal(request.pageContext.currentChapterId, 'chapter-3');
});

for (const item of tests) {
  item.run();
  console.log(`ok - ${item.name}`);
}
