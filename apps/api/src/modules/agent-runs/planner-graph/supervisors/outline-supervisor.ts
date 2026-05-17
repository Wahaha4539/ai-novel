import type { AgentContextV2 } from '../../agent-context-builder.service';
import { PLATFORM_PLANNING_PROFILE_KEYS } from '../../../agent-tools/tools/platform-planning-profiles';
import type { RouteDecision } from '../planner-graph.state';

export type OutlineSupervisorIntent = 'volume_outline' | 'story_units' | 'chapter_outline' | 'craft_brief' | 'scene_card';

export type OutlineRouteDecision = RouteDecision & {
  domain: 'outline';
  outlineIntent: OutlineSupervisorIntent;
};

export const PLATFORM_PLANNING_PROFILE_PLANNER_GUIDANCE = [
  `Platform pacing targets must be expressed as structured platformPlanningProfileKey tool args, using one of: ${PLATFORM_PLANNING_PROFILE_KEYS.join(', ')}.`,
  'When the user asks for a platform style such as 番茄向, 起点向, 晋江向, 七猫向, 飞卢向, 纵横向, 红袖/潇湘向, 知乎故事向, 出版文学向, or custom, the LLM Planner should choose the matching key and pass it to generate_volume_outline_preview, generate_story_units_preview, and every generate_chapter_outline_preview step.',
  'Examples: 按番茄节奏规划 -> fanqie_like; 按起点节奏 -> qidian_like; 按晋江向强化关系递进 -> jinjiang_like; 按知乎故事反转节奏 -> zhihu_story_like.',
  'Do not invent backend keyword parsing for platform aliases. If the intended platform is unclear, omit platformPlanningProfileKey and let project creativeProfile/platformPlanningProfile default apply, or ask for clarification when the ambiguity blocks planning.',
];

export interface OutlineSupervisorInput {
  goal: string;
  context?: AgentContextV2;
}

export class OutlineSupervisor {
  classify(input: OutlineSupervisorInput): OutlineRouteDecision {
    const goal = input.goal.trim();
    const normalized = normalizeGoal(goal);
    const volumeNo = extractNumberBefore(goal, /[卷卷部]/);
    const chapterNo = extractNumberBefore(goal, /[章章节]/);
    const contextChapterCount = inferVolumeChapterCount(input.context, volumeNo);
    const routeHints = contextChapterCount
      ? { contextChapterCount, chapterCountSource: 'context_volume' as const }
      : { chapterCountSource: 'planner_unspecified' as const };

    if (includesAny(normalized, ['推进卡', '执行卡', 'craftbrief', 'craft brief', '行动链'])) {
      return route('craft_brief', 'chapter_craft_brief', 0.88, ['目标是章节推进卡或 Chapter.craftBrief。'], { chapterNo, needsApproval: true, needsPersistence: true });
    }

    if (includesAny(normalized, ['场景卡', 'scenecard', 'scene card', '拆成场景']) || (normalized.includes('拆成') && normalized.includes('场景'))) {
      return route('scene_card', 'scene_card_planning', 0.86, ['目标是场景卡规划或更新。'], { chapterNo, needsApproval: true, needsPersistence: true });
    }

    if (isStoryUnitsGoal(normalized)) {
      return route('story_units', 'story_units', 0.88, ['目标是生成或丰富卷级单元故事/支线故事计划。'], { volumeNo, routeHints, needsApproval: true, needsPersistence: true });
    }

    if (isChapterOutlineGoal(normalized)) {
      return route('chapter_outline', 'split_volume_to_chapters', 0.9, ['目标明确要求章节细纲、卷细纲或拆分成多章。'], { volumeNo, routeHints, needsApproval: true, needsPersistence: true });
    }

    if (isRoleExpansionGoal(normalized)) {
      return route('volume_outline', 'generate_volume_outline', 0.9, ['目标是扩充卷级角色规划或新增角色候选。'], { volumeNo, routeHints, needsApproval: true, needsPersistence: true });
    }

    if (isVolumeOutlineGoal(normalized)) {
      return route('volume_outline', 'generate_volume_outline', 0.9, ['目标只要求卷级大纲，没有要求章节细纲或正文。'], { volumeNo, routeHints, needsApproval: true, needsPersistence: true });
    }

    return {
      domain: 'outline',
      intent: 'outline_clarify',
      outlineIntent: 'volume_outline',
      confidence: 0.35,
      reasons: ['目标不足以安全判断 outline 子意图。'],
      ambiguity: {
        needsClarification: true,
        questions: ['请说明要生成卷级大纲、章节细纲、Chapter.craftBrief 还是场景卡。'],
      },
    };
  }
}

export const outlineSupervisor = new OutlineSupervisor();

export function classifyOutlineIntent(input: OutlineSupervisorInput): OutlineRouteDecision {
  return outlineSupervisor.classify(input);
}

function route(
  outlineIntent: OutlineSupervisorIntent,
  intent: string,
  confidence: number,
  reasons: string[],
  extra: Partial<Omit<OutlineRouteDecision, 'domain' | 'intent' | 'outlineIntent' | 'confidence' | 'reasons'>> = {},
): OutlineRouteDecision {
  return { domain: 'outline', intent, outlineIntent, confidence, reasons, ...extra };
}

function normalizeGoal(goal: string): string {
  return goal.toLowerCase().replace(/\s+/g, ' ');
}

function includesAny(value: string, keywords: string[]): boolean {
  return keywords.some((keyword) => value.includes(keyword));
}

function isChapterOutlineGoal(goal: string): boolean {
  if (hasNegatedChapterOutlineGoal(goal)) return false;
  return includesAny(goal, ['章节细纲', '卷细纲', '章节规划', '等长细纲', '拆成'])
    || /[0-9０-９一二三四五六七八九十百]+ ?章/.test(goal) && includesAny(goal, ['细纲', '大纲', '规划']);
}

function isStoryUnitsGoal(goal: string): boolean {
  if (hasNegatedStoryUnitsGoal(goal)) return false;
  return includesAny(goal, ['单元故事', '故事单元', '支线故事', '人物登场', '人物情感', '人物刻画', '背景故事', '丰富单元', '单元分类', 'storyunit', 'story unit'])
    && !isChapterOutlineGoal(goal);
}

function isRoleExpansionGoal(goal: string): boolean {
  if (includesAny(goal, ['检查', '审稿', '一致性', '人设崩', '质量'])) return false;
  return includesAny(goal, [
    '增加角色',
    '新增角色',
    '添加角色',
    '补充角色',
    '扩充角色',
    '扩展角色',
    '丰富角色',
    '加角色',
    '增加人物',
    '新增人物',
    '添加人物',
    '补充人物',
    '扩充人物',
    '扩展人物',
    '丰富人物',
    '加人物',
    '角色太少',
    '人物太少',
    '角色不够',
    '人物不够',
    '缺角色',
    '缺人物',
    '角色撑不起',
    '人物撑不起',
    '撑不起整本书',
    '撑不起全书',
    '撑不起长篇',
    '扩充角色阵容',
    '丰富角色阵容',
    '补充角色阵容',
    '扩充人物阵容',
    '丰富人物阵容',
    '补充人物阵容',
  ]) || (includesAny(goal, ['角色', '人物']) && includesAny(goal, ['增加', '新增', '添加', '补充', '扩充', '扩展']));
}

function hasNegatedStoryUnitsGoal(goal: string): boolean {
  return includesAny(goal, [
    '不生成单元故事',
    '不要生成单元故事',
    '不需要单元故事',
    '无需单元故事',
    '不用单元故事',
    '不要单元故事',
    '不生成故事单元',
    '不要生成故事单元',
    '不需要故事单元',
    '无需故事单元',
    '不用故事单元',
    '不要故事单元',
    '不生成 storyunit',
    '不要生成 storyunit',
    '不需要 storyunit',
    '无需 storyunit',
    '不用 storyunit',
    '不要 storyunit',
  ]);
}

function hasNegatedChapterOutlineGoal(goal: string): boolean {
  return includesAny(goal, ['不生成章节细纲', '不要生成章节细纲', '不需要章节细纲', '无需章节细纲', '不用章节细纲', '不要章节细纲', '不拆成章节']);
}

function isVolumeOutlineGoal(goal: string): boolean {
  return includesAny(goal, ['卷大纲', '第1卷大纲', '第一卷大纲', '第 1 卷大纲'])
    || includesAny(goal, ['大纲', 'outline']) && includesAny(goal, ['卷', 'volume']) && !isChapterOutlineGoal(goal) && !isWritingGoal(goal);
}

function isWritingGoal(goal: string): boolean {
  return includesAny(goal, ['写正文', '生成正文', '续写正文', '写第', '帮我写', '继续写下一章']);
}

function extractNumberBefore(goal: string, suffix: RegExp): number | undefined {
  const match = goal.match(new RegExp(`([0-9０-９一二三四五六七八九十百]+)\\s*${suffix.source}`));
  if (!match) return undefined;
  return parsePositiveInt(match[1]);
}

function parsePositiveInt(value: string): number | undefined {
  const normalizedDigits = value.replace(/[０-９]/g, (char) => String(char.charCodeAt(0) - 65296));
  const numeric = Number(normalizedDigits);
  if (Number.isInteger(numeric) && numeric > 0) return numeric;
  const chinese: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  if (value.includes('十')) {
    const [tens, ones] = value.split('十');
    const tensValue = tens ? chinese[tens] : 1;
    const onesValue = ones ? chinese[ones] : 0;
    if (tensValue && onesValue !== undefined) return tensValue * 10 + onesValue;
  }
  return chinese[value];
}

function inferVolumeChapterCount(context?: AgentContextV2, volumeNo?: number): number | undefined {
  const volumes = Array.isArray(context?.volumes) ? context.volumes : [];
  if (!volumes.length) return undefined;
  const target = volumeNo
    ? volumes.find((volume) => Number(volume.volumeNo) === volumeNo)
    : volumes.length === 1
      ? volumes[0]
      : context?.session.currentVolumeId
        ? volumes.find((volume) => volume.id === context.session.currentVolumeId)
        : undefined;
  const chapterCount = Number(target?.chapterCount);
  return Number.isInteger(chapterCount) && chapterCount > 0 ? chapterCount : undefined;
}
