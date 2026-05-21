import assert from 'node:assert/strict';
import type { ToolContext } from '../base-tool';
import { buildChapterOutlineQualityRubric } from './chapter-outline-quality-review';
import { GenerateChapterOutlinePreviewTool } from './chapter-outline-preview-tools.tool';
import type { PlotMechanismCandidate } from '../../plot-mechanisms/plot-mechanisms.service';

type TestCase = { name: string; run: () => void | Promise<void> };

const tests: TestCase[] = [];

function test(name: string, run: TestCase['run']) {
  tests.push({ name, run });
}

function candidate(index: number, overrides: Partial<PlotMechanismCandidate> = {}): PlotMechanismCandidate {
  return {
    id: `candidate-${index}`,
    patternType: 'plot_mystery',
    name: `公平线索翻转 ${index}`,
    applicableScenes: ['clue', 'chapter-middle'],
    structure: { mechanism: `第 ${index} 个机制：可见线索在阻力升级后改变含义。` },
    pacingAdvice: { intensity: 3, bestPosition: ['middle'] },
    emotionalAdvice: { targetMood: ['suspense'], tonalRisk: '不要靠藏信息制造反转。' },
    conflictAdvice: { avoid: ['unfair hidden clue'], pressureSource: '证词矛盾' },
    sourceTrace: { sourceType: 'built_in_seed', sourceId: `candidate-${index}`, scope: 'global' },
    ...overrides,
  };
}

function storyMaterialCandidate(index: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `material-${index}`,
    materialType: 'plot_unit',
    title: `Abstract pressure unit ${index}`,
    summary: 'Entry state, local goal, obstacle, escalation, turn, payoff, and state delta for adaptation.',
    structure: {
      entryState: 'stable but exposed',
      localGoal: 'secure a public permit',
      obstacles: ['institutional denial'],
      escalationBeats: ['proof is challenged', 'ally must take risk'],
      turningPoint: 'public proof becomes personal liability',
      payoff: 'the protagonist gains proof but loses safety',
      stateDelta: 'risk and relationship both change',
    },
    fitCriteria: { chapterRole: ['escalation'] },
    risks: ['Do not copy source names or scenes.'],
    sourceTrace: { sourceType: 'story_material', sourceId: `material-${index}` },
    usage: 'Adapt as this chapter irreversible pressure turn.',
    reason: 'Matches the chapter objective.',
    ...overrides,
  };
}

function createToolHarness(input: {
  candidates?: PlotMechanismCandidate[];
  chapterResponses?: unknown[];
  qualityResponses?: unknown[];
}) {
  const generationPrompts: string[] = [];
  const qualityPrompts: string[] = [];
  const generationSchemas: Array<Record<string, unknown>> = [];
  const chapterResponses = [...(input.chapterResponses ?? [{ chapter: createOutlineChapter(1), risks: [] }])];
  const qualityResponses = [...(input.qualityResponses ?? [passingQualityReview()])];
  const llm = {
    async chatJson(messages: Array<{ role: string; content: string }>, options: Record<string, unknown>) {
      const schema = options.jsonSchema as Record<string, unknown> | undefined;
      if (schema?.name === 'chapter_outline_quality_review') {
        qualityPrompts.push(messages[1]?.content ?? '');
        return { data: qualityResponses.shift() ?? passingQualityReview(), result: { model: 'mock-quality' } };
      }
      if (schema) generationSchemas.push(schema);
      generationPrompts.push(messages[1]?.content ?? '');
      return {
        data: chapterResponses.shift() ?? { chapter: createOutlineChapter(1), risks: [] },
        result: { model: 'mock-generation', usage: { total_tokens: 88 }, rawPayloadSummary: { finishReason: 'stop' } },
      };
    },
  };
  return {
    tool: new GenerateChapterOutlinePreviewTool(llm as never),
    generationPrompts,
    qualityPrompts,
    generationSchemas,
  };
}

function assertStrictObjectRequiredProperties(value: unknown, path: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const record = value as Record<string, unknown>;
  const properties = !Array.isArray(record.properties) && record.properties && typeof record.properties === 'object'
    ? record.properties as Record<string, unknown>
    : {};
  if (record.type === 'object' && Object.keys(properties).length) {
    const required = Array.isArray(record.required) ? new Set(record.required) : new Set();
    for (const key of Object.keys(properties)) {
      assert.ok(required.has(key), `${path}.required missing ${key}`);
    }
  }
  for (const [key, child] of Object.entries(properties)) {
    assertStrictObjectRequiredProperties(child, `${path}.properties.${key}`);
  }
  const defs = !Array.isArray(record.$defs) && record.$defs && typeof record.$defs === 'object'
    ? record.$defs as Record<string, unknown>
    : {};
  for (const [key, child] of Object.entries(defs)) {
    assertStrictObjectRequiredProperties(child, `${path}.$defs.${key}`);
  }
  assertStrictObjectRequiredProperties(record.items, `${path}.items`);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function context(): ToolContext {
  return {
    agentRunId: 'run-plot-mechanism-outline',
    projectId: 'project-a',
    mode: 'plan',
    approved: false,
    outputs: {},
    policy: {},
  };
}

function outlineArgs(chapterNo = 1) {
  return {
    context: {
      project: { title: '逆潮脊梁', genre: '悬疑', tone: '克制' },
      characters: [{ name: '林澈' }, { name: '沈栖' }],
    },
    volumeOutline: createVolumeOutline(4),
    instruction: '生成单章细纲',
    volumeNo: 1,
    chapterNo,
    chapterCount: 4,
  };
}

function createVolumeOutline(chapterCount: number) {
  return {
    volumeNo: 1,
    title: '旧闸棚账册',
    synopsis: '林澈追查旧闸棚账册缺页。',
    objective: '拿到可公开的账册证据。',
    chapterCount,
    narrativePlan: createNarrativePlan(chapterCount),
  };
}

function createNarrativePlan(chapterCount: number) {
  return {
    storyUnits: [{
      unitId: 'v1_unit_01',
      title: '旧闸棚账册',
      chapterRange: { start: 1, end: chapterCount },
      localGoal: '拿到账册被改的第一份证据',
      localConflict: '巡检处封锁账房并登记所有靠近者',
      serviceFunctions: ['mainline', 'relationship_shift', 'foreshadow'],
      payoff: '林澈带走半页账纸但名字进入临检记录',
      stateChangeAfterUnit: '调查从传闻变成可追查证据',
    }],
    characterPlan: createCharacterPlan(chapterCount),
  };
}

function createCharacterPlan(chapterCount: number) {
  return {
    existingCharacterArcs: [
      {
        characterName: '林澈',
        roleInVolume: '追查账册缺页的人',
        entryState: '只握有传闻和一枚铜扣',
        volumeGoal: '查清东闸封锁背后的真实名单',
        pressure: '巡检处持续封锁账册',
        keyChoices: ['是否公开半页账纸'],
        firstActiveChapter: 1,
        lastActiveChapter: chapterCount,
        endState: '确认东闸名单与失踪案直接相关',
      },
      {
        characterName: '沈栖',
        roleInVolume: '在制度内协助主角的人',
        entryState: '只愿在规则边界内提供有限帮助',
        volumeGoal: '保护同僚并避免无辜者被牵连',
        pressure: '巡检处要求她交出调阅记录',
        keyChoices: ['是否隐瞒半页账纸去向'],
        firstActiveChapter: 1,
        lastActiveChapter: chapterCount,
        endState: '愿意为林澈承担一次记录风险',
      },
    ],
    newCharacterCandidates: [],
    relationshipArcs: [{
      participants: ['林澈', '沈栖'],
      startState: '互相试探',
      turnChapterNos: [1],
      endState: '建立有限信任',
    }],
    roleCoverage: {
      mainlineDrivers: ['林澈'],
      antagonistPressure: ['沈栖'],
      emotionalCounterweights: ['沈栖'],
      expositionCarriers: ['沈栖'],
    },
  };
}

function createOutlineChapter(chapterNo: number, overrides: Record<string, unknown> = {}) {
  return {
    chapterNo,
    volumeNo: 1,
    title: `第 ${chapterNo} 章`,
    objective: '核对半页账纸的真实来源',
    conflict: '巡检处登记表和沈栖证词互相冲突',
    hook: '半页账纸背面的旧签名指向下一章压力',
    outline: '1. 林澈在旧闸棚核对半页账纸。\n2. 沈栖阻止他公开证据。\n3. 两人发现签名顺序被改。',
    expectedWordCount: 2600,
    craftBrief: createCraftBrief(chapterNo),
    ...overrides,
  };
}

function createCraftBrief(chapterNo: number) {
  return {
    visibleGoal: '核对半页账纸的真实来源',
    hiddenEmotion: '林澈害怕证据再次被制度抹掉',
    coreConflict: '公开证据会暴露沈栖的调阅风险',
    mainlineTask: '确认旧闸棚账册缺页与东闸名单有关',
    subplotTasks: ['推进林澈和沈栖的有限信任'],
    storyUnit: {
      unitId: 'v1_unit_01',
      title: '旧闸棚账册',
      chapterRange: { start: 1, end: 4 },
      chapterRole: '入局',
      localGoal: '拿到账册被改的第一份证据',
      localConflict: '巡检处封锁账房并登记所有靠近者',
      serviceFunctions: ['mainline', 'relationship_shift', 'foreshadow'],
      mainlineContribution: '半页账纸从传闻变成可核对证据',
      characterContribution: '林澈从冲动公开转向先保护证据链',
      relationshipContribution: '沈栖用一次冒险调阅换取有限信任',
      worldOrThemeContribution: '展示旧闸棚调阅制度如何制造沉默',
      unitPayoff: '林澈带走半页账纸但名字进入临检记录',
      stateChangeAfterUnit: '调查从传闻变成可追查证据',
    },
    actionBeats: [
      '林澈在旧闸棚灯下核对半页账纸，发现签名缺口和登记时辰对不上。',
      '沈栖拦住他公开证据，指出巡检处会立刻追查调阅人。',
      '两人改为复制签名顺序，确认旧签名会把下一章压力引向东闸名单。',
    ],
    sceneBeats: [
      sceneBeat('arc-1', '1/3', '旧闸棚账房', '林澈核对半页账纸', '登记表缺页挡住证据链', '沈栖认出签名缺口', '证据从传闻变成可核对对象'),
      sceneBeat('arc-2', '2/3', '账房后门', '沈栖阻止林澈公开证据', '巡检处脚步逼近', '林澈同意先保护调阅记录', '两人关系从互疑转为临时协作'),
      sceneBeat('arc-3', '3/3', '旧闸棚外廊', '两人复制签名顺序', '雨水开始泡开账纸墨迹', '旧签名露出东闸名单缩写', '下一章必须追查名单原件'),
    ],
    characterExecution: {
      povCharacter: '林澈',
      cast: [
        castMember('林澈', [1, 3], ['arc-1', 'arc-3']),
        castMember('沈栖', [2, 3], ['arc-2', 'arc-3']),
      ],
      relationshipBeats: [{
        participants: ['林澈', '沈栖'],
        publicStateBefore: '互相试探',
        trigger: '沈栖冒险指出签名缺口',
        shift: '林澈承认她是在保护证据链',
        publicStateAfter: '临时协作',
      }],
      newMinorCharacters: [],
    },
    concreteClues: [{ name: '半页账纸旧签名', sensoryDetail: '雨水泡开墨迹后露出东闸缩写', laterUse: '下一章追查东闸名单原件' }],
    dialogueSubtext: '两人都在试探对方是否愿意承担记录风险',
    characterShift: '林澈从急于公开转为先保护证据链',
    irreversibleConsequence: '林澈名字进入临检记录，巡检处下一章会追查他',
    progressTypes: ['info', 'relationship_shift'],
    entryState: '林澈只握有半页账纸和传闻',
    exitState: '林澈掌握东闸缩写但暴露在临检记录中',
    openLoops: ['东闸名单原件在哪里'],
    closedLoops: ['半页账纸确实来自旧闸棚账册'],
    handoffToNextChapter: '下一章必须在巡检处追查临检记录前找到东闸名单原件',
    continuityState: {
      characterPositions: ['林澈和沈栖离开旧闸棚外廊'],
      activeThreats: ['巡检处追查调阅记录'],
      ownedClues: ['半页账纸旧签名'],
      relationshipChanges: ['林澈和沈栖建立临时协作'],
      nextImmediatePressure: '巡检处会沿临检记录追到林澈',
    },
  };
}

function sceneBeat(sceneArcId: string, scenePart: string, location: string, visibleAction: string, obstacle: string, turningPoint: string, partResult: string) {
  return {
    sceneArcId,
    scenePart,
    continuesFromChapterNo: null,
    continuesToChapterNo: null,
    location,
    participants: ['林澈', '沈栖'],
    localGoal: '确认半页账纸来源',
    visibleAction,
    obstacle,
    turningPoint,
    partResult,
    sensoryAnchor: '潮湿账纸和旧墨味',
  };
}

function castMember(characterName: string, actionBeatRefs: number[], sceneBeatRefs: string[]) {
  return {
    characterName,
    source: 'existing',
    functionInChapter: '推动账纸证据链',
    visibleGoal: '保护可核对证据',
    pressure: '巡检处追查调阅记录',
    actionBeatRefs,
    sceneBeatRefs,
    entryState: '谨慎试探',
    exitState: '承担临检压力',
  };
}

function passingQualityReview() {
  return { valid: true, summary: 'Chapter outline is draftable.', issues: [] };
}

function failingQualityReview() {
  return {
    valid: false,
    summary: 'Plot mechanism was pasted without irreversible consequence.',
    issues: [{
      severity: 'error',
      chapterNo: 1,
      path: 'chapter.craftBrief.irreversibleConsequence',
      message: 'The used plot mechanism does not create an irreversible chapter result.',
      suggestion: 'Regenerate the chapter so the mechanism changes evidence, relationship, risk, or next pressure.',
      evidence: 'No concrete consequence is visible.',
    }],
  };
}

function failingPlatformQualityReview() {
  return {
    valid: false,
    summary: 'Platform pacing rubric failed.',
    issues: [{
      severity: 'error',
      chapterNo: 1,
      path: 'chapter.hook',
      message: 'The chapter does not deliver the selected platform pacing profile.',
      suggestion: 'Regenerate the chapter so objective, conflict, hook, actionBeats, and handoff carry the platform pacing requirement.',
      evidence: 'The hook is generic and does not create a concrete next pressure.',
    }],
  };
}

test('generate_chapter_outline_preview prompt includes plot mechanism candidates and sourceTrace', async () => {
  const harness = createToolHarness({ candidates: [candidate(1, { name: '证词互相打架' })] });

  const result = await harness.tool.run({ ...outlineArgs(), plotMechanismCandidates: [candidate(1, { name: '证词互相打架' })] }, context());

  assert.equal(result.chapter.chapterNo, 1);
  assert.match(harness.generationPrompts[0], /候选剧情机制/);
  assert.match(harness.generationPrompts[0], /证词互相打架/);
  assert.match(harness.generationPrompts[0], /sourceTrace/);
  assert.match(harness.generationPrompts[0], /最多选 1-3 个/);
  assert.match(harness.qualityPrompts[0], /plotMechanismCandidates/);
  assert.match(harness.qualityPrompts[0], /Plot mechanisms/);
});

test('generate_chapter_outline_preview uses selected candidates from upstream select tool without auto recall', async () => {
  const harness = createToolHarness({ candidates: [candidate(1, { name: 'Should not be auto-loaded' })] });
  const selected = [candidate(7, { id: 'selected-7', name: 'Selected mechanism from LLM tool', sourceTrace: { sourceType: 'built_in_seed', sourceId: 'selected-7', scope: 'global' } })];

  await harness.tool.run({ ...outlineArgs(), plotMechanismCandidates: selected }, context());

  assert.match(harness.generationPrompts[0], /Selected mechanism from LLM tool/);
  assert.doesNotMatch(harness.generationPrompts[0], /Should not be auto-loaded/);
});

test('generate_chapter_outline_preview does not auto-recall plot mechanisms when upstream selection is omitted', async () => {
  const harness = createToolHarness({ candidates: [candidate(1, { name: 'Should not be auto-loaded' })] });

  await harness.tool.run(outlineArgs(), context());

  assert.match(harness.generationPrompts[0], /候选剧情机制/);
  assert.match(harness.generationPrompts[0], /\[\]/);
  assert.doesNotMatch(harness.generationPrompts[0], /Should not be auto-loaded/);
});

test('generate_chapter_outline_preview rejects project-scoped plot mechanism sourceTrace', async () => {
  const harness = createToolHarness({ candidates: [] });
  const selected = [candidate(8, { id: 'selected-8', sourceTrace: { sourceType: 'chapter_pattern', sourceId: 'selected-8', scope: 'global' } as never })];

  await assert.rejects(
    () => harness.tool.run({ ...outlineArgs(), plotMechanismCandidates: selected }, context()),
    /sourceTrace must point to the global built-in plot mechanism seed/,
  );
});

test('generate_chapter_outline_preview runs normally when plot mechanism candidates are empty', async () => {
  const harness = createToolHarness({ candidates: [] });

  const result = await harness.tool.run({ ...outlineArgs(), plotMechanismCandidates: [candidate(1)] }, context());

  assert.equal(result.chapter.craftBrief?.irreversibleConsequence, '林澈名字进入临检记录，巡检处下一章会追查他');
  assert.match(harness.generationPrompts[0], /候选剧情机制/);
  assert.match(harness.generationPrompts[0], /\[\]/);
});

test('generate_chapter_outline_preview truncates excessive plot mechanism candidates in prompt', async () => {
  const harness = createToolHarness({ candidates: Array.from({ length: 15 }, (_, index) => candidate(index + 1)) });

  await harness.tool.run({ ...outlineArgs(), plotMechanismCandidates: Array.from({ length: 15 }, (_, index) => candidate(index + 1)) }, context());

  assert.match(harness.generationPrompts[0], /candidate-12/);
  assert.doesNotMatch(harness.generationPrompts[0], /candidate-13/);
});

test('generate_chapter_outline_preview regenerates once after plot mechanism quality failure', async () => {
  const harness = createToolHarness({
    candidates: [candidate(1)],
    chapterResponses: [
      { chapter: createOutlineChapter(1, { title: '初版细纲' }), risks: [] },
      { chapter: createOutlineChapter(1, { title: '重生细纲' }), risks: [] },
    ],
    qualityResponses: [failingQualityReview(), passingQualityReview()],
  });

  const result = await harness.tool.run({ ...outlineArgs(), plotMechanismCandidates: [candidate(1)] }, context());

  assert.equal(result.chapter.title, '重生细纲');
  assert.equal(harness.generationPrompts.length, 2);
  assert.equal(harness.qualityPrompts.length, 2);
  assert.match(result.risks.join('\n'), /requested one regeneration/);
});

test('generate_chapter_outline_preview throws when plot mechanism quality retry still fails', async () => {
  const harness = createToolHarness({
    candidates: [candidate(1)],
    chapterResponses: [
      { chapter: createOutlineChapter(1, { title: '初版细纲' }), risks: [] },
      { chapter: createOutlineChapter(1, { title: '重试细纲' }), risks: [] },
    ],
    qualityResponses: [failingQualityReview(), failingQualityReview()],
  });

  await assert.rejects(
    () => harness.tool.run({ ...outlineArgs(), plotMechanismCandidates: [candidate(1)] }, context()),
    /quality validation failed after retry/,
  );
  assert.equal(harness.generationPrompts.length, 2);
  assert.equal(harness.qualityPrompts.length, 2);
});

test('generate_chapter_outline_preview regenerates once after platform quality failure', async () => {
  const harness = createToolHarness({
    chapterResponses: [
      { chapter: createOutlineChapter(1, { title: '平台初版细纲' }), risks: [] },
      { chapter: createOutlineChapter(1, { title: '平台重生细纲' }), risks: [] },
    ],
    qualityResponses: [failingPlatformQualityReview(), passingQualityReview()],
  });

  const result = await harness.tool.run({
    ...outlineArgs(),
    platformPlanningProfileKey: 'fanqie_like',
  }, context());

  assert.equal(result.chapter.title, '平台重生细纲');
  assert.equal(harness.generationPrompts.length, 2);
  assert.equal(harness.qualityPrompts.length, 2);
  assert.match(harness.qualityPrompts[0], /fanqie_like/);
  assert.match(harness.qualityPrompts[0], /短周期回报/);
});

test('generate_chapter_outline_preview throws when platform quality retry still fails', async () => {
  const harness = createToolHarness({
    chapterResponses: [
      { chapter: createOutlineChapter(1, { title: '平台初版细纲' }), risks: [] },
      { chapter: createOutlineChapter(1, { title: '平台重试细纲' }), risks: [] },
    ],
    qualityResponses: [failingPlatformQualityReview(), failingPlatformQualityReview()],
  });

  await assert.rejects(
    () => harness.tool.run({
      ...outlineArgs(),
      platformPlanningProfileKey: 'fanqie_like',
    }, context()),
    /quality validation failed after retry/,
  );
  assert.equal(harness.generationPrompts.length, 2);
  assert.equal(harness.qualityPrompts.length, 2);
});

test('generate_chapter_outline_preview prompt and quality review include story material candidates', async () => {
  const harness = createToolHarness({});

  const result = await harness.tool.run({
    ...outlineArgs(),
    storyMaterialCandidates: [storyMaterialCandidate(1)],
    storyMaterialSourceTrace: [{ sourceType: 'story_material', sourceId: 'material-1' }],
  }, context());
  const materialRefs = ((result.chapter.craftBrief ?? {}) as Record<string, unknown>).materialRefs as Array<Record<string, unknown>>;

  assert.match(harness.generationPrompts[0], /Selected StoryMaterial candidates/);
  assert.match(harness.generationPrompts[0], /material-1/);
  assert.match(harness.generationPrompts[0], /craftBrief\.materialRefs/);
  assert.match(harness.qualityPrompts[0], /storyMaterialCandidates/);
  assert.match(harness.qualityPrompts[0], /Story materials/);
  assert.equal(materialRefs[0].storyMaterialId, 'material-1');
});

test('generate_chapter_outline_preview keeps old no-material path without material refs', async () => {
  const harness = createToolHarness({});

  const result = await harness.tool.run(outlineArgs(), context());

  assert.equal(Object.prototype.hasOwnProperty.call(result.chapter.craftBrief ?? {}, 'materialRefs'), false);
});

test('generate_chapter_outline_preview response schema keeps strict required fields in sync', async () => {
  const harness = createToolHarness({});

  await harness.tool.run(outlineArgs(), context());

  const jsonSchema = asRecord(harness.generationSchemas[0]);
  assert.equal(jsonSchema.name, 'chapter_outline_preview');
  assertStrictObjectRequiredProperties(jsonSchema.schema, 'chapter_outline_preview.schema');

  const defs = asRecord(asRecord(jsonSchema.schema).$defs);
  const craftBrief = asRecord(defs.craftBrief);
  assert.ok((craftBrief.required as unknown[]).includes('materialRefs'));
});

test('generate_chapter_outline_preview rejects explicit material mode without candidates', async () => {
  const harness = createToolHarness({});

  await assert.rejects(
    () => harness.tool.run({ ...outlineArgs(), requireStoryMaterialCandidates: true, storyMaterialCandidates: [] }, context()),
    /requires storyMaterialCandidates/,
  );
});

test('generate_chapter_outline_preview rejects invented material refs without upstream candidates', async () => {
  const inventedCraftBrief = {
    ...createCraftBrief(1),
    materialRefs: [{ storyMaterialId: 'invented-material', role: 'adapted_plot_unit', usage: 'bad' }],
  };
  const harness = createToolHarness({
    chapterResponses: [{ chapter: createOutlineChapter(1, { craftBrief: inventedCraftBrief }), risks: [] }],
  });

  await assert.rejects(
    () => harness.tool.run(outlineArgs(), context()),
    /materialRefs requires upstream storyMaterialCandidates/,
  );
});

test('chapter outline quality rubric keeps plot mechanism checks in LLM rubric', () => {
  const rubric = buildChapterOutlineQualityRubric().join('\n');

  assert.match(rubric, /Plot mechanisms/);
  assert.match(rubric, /Do not reject merely because no mechanism is used/);
});

async function main() {
  for (const item of tests) {
    await item.run();
    console.log(`ok - ${item.name}`);
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
