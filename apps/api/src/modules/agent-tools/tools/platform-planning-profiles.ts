import type { PlatformProfileKey } from '../../scoring/scoring-contracts';

export const PLATFORM_PLANNING_PROFILE_KEYS = [
  'generic_longform',
  'fanqie_like',
  'qidian_like',
  'jinjiang_like',
  'qimao_like',
  'feilu_like',
  'zongheng_like',
  'hongxiu_xiaoxiang_like',
  'zhihu_story_like',
  'published_literary',
  'custom',
] as const;

export type PlatformPlanningProfileKey = typeof PLATFORM_PLANNING_PROFILE_KEYS[number];

export const SCORING_PROFILE_BY_PLANNING_PROFILE: Partial<Record<PlatformPlanningProfileKey, PlatformProfileKey>> = {
  generic_longform: 'generic_longform',
  fanqie_like: 'fanqie_like',
  qidian_like: 'qidian_like',
  jinjiang_like: 'jinjiang_like',
  published_literary: 'published_literary',
};

export interface PlatformPlanningProfileDefaults {
  chapterWordCountRange?: [number, number];
  actionBeatRange?: [number, number];
  sceneBeatRange?: [number, number];
  payoffCadence?: string;
  hookCadence?: string;
  breatherPolicy?: string;
}

export interface PlatformPlanningProfile {
  key: PlatformPlanningProfileKey;
  name: string;
  version: string;
  disclaimer: string;
  marketPositioning: string;
  volumeDirectives: string[];
  storyUnitDirectives: string[];
  chapterDirectives: string[];
  qualityRubricAdditions: string[];
  defaults: PlatformPlanningProfileDefaults;
}

export type CustomPlatformPlanningProfileInput = Partial<Pick<
  PlatformPlanningProfile,
  | 'marketPositioning'
  | 'volumeDirectives'
  | 'storyUnitDirectives'
  | 'chapterDirectives'
  | 'qualityRubricAdditions'
>> & {
  defaults?: PlatformPlanningProfileDefaults;
};

export interface ResolvePlatformPlanningProfileInput {
  explicitKey?: unknown;
  projectPlatformTarget?: unknown;
  projectGenerationDefaults?: Record<string, unknown> | null;
  customProfile?: unknown;
}

export interface ValidateCreativeProfilePlatformPlanningInput {
  platformTarget?: unknown;
  generationDefaults?: Record<string, unknown> | null;
}

export interface ResolveToolPlatformPlanningProfileInput {
  explicitKey?: unknown;
  context?: unknown;
}

export class PlatformPlanningProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlatformPlanningProfileError';
  }
}

const COMMON_DISCLAIMER = '这是项目内部创作画像，不代表任何平台官方标准。';

const PLATFORM_PLANNING_PROFILES: Record<PlatformPlanningProfileKey, PlatformPlanningProfile> = {
  generic_longform: {
    key: 'generic_longform',
    name: '通用长篇',
    version: 'platform-planning.generic_longform.v1',
    disclaimer: COMMON_DISCLAIMER,
    marketPositioning: '均衡服务长篇连载，优先保证主线清晰、人物连续、章节可写和卷级承接。',
    volumeDirectives: [
      '卷纲要建立清晰长线目标、阶段阻力、关键人物弧光和卷末交接。',
      '主线、支线、伏笔和人物推进保持均衡，不用单一刺激覆盖作品自身设定。',
      '每卷要有可持续推进的冲突引擎，并为后续卷留下明确但不过度透支的开放问题。',
    ],
    storyUnitDirectives: [
      '单元故事要连续覆盖全卷章节，并让每个单元承担明确的主线、人物或世界观功能。',
      '单元之间要形成目标升级、阻力升级和信息递进，避免只按事件清单平铺。',
      '阶段回报和喘息段落要服务长线阅读耐心，不能牺牲章节可执行性。',
    ],
    chapterDirectives: [
      '单章要有可见目标、具体阻力、状态变化和下一章递交压力。',
      'actionBeats 与 sceneBeats 必须落到人物、地点、动作、阻力、转折和结果。',
      '章末 hook 要来自真实进展或风险变化，不用空泛悬念替代推进。',
    ],
    qualityRubricAdditions: [
      '判断章节是否同时服务主线推进、人物连续性、可写场景链和后续递交。',
      '检查章节回报与开放问题是否平衡，避免只有铺垫或只有刺激。',
    ],
    defaults: {
      chapterWordCountRange: [2200, 3600],
      actionBeatRange: [3, 6],
      sceneBeatRange: [2, 5],
      payoffCadence: '每 2-4 章兑现一个阶段性信息、关系或风险变化。',
      hookCadence: '每章保留与下一章直接相连的压力或问题。',
      breatherPolicy: '允许短暂缓冲，但必须携带人物状态变化或信息整理。',
    },
  },
  fanqie_like: {
    key: 'fanqie_like',
    name: '番茄向',
    version: 'platform-planning.fanqie_like.v1',
    disclaimer: COMMON_DISCLAIMER,
    marketPositioning: '偏重开篇抓力、短周期回报、情绪兑现、单章推进和章末追读。',
    volumeDirectives: [
      '卷纲要尽早抛出核心矛盾和读者承诺，让主角在前段迅速遭遇可感压力。',
      '主线推进应安排短周期回报、高频小回报和阶段性大回报，避免长时间只铺设定。',
      '卷末爆点要把情绪兑现、危机升级和下一卷追读入口同时落地。',
    ],
    storyUnitDirectives: [
      '单元长度宜短，尽量让每个单元都包含明确冲突升级和可见收益。',
      '回报周期要密，重要信息、关系变化或局势反转不能长期悬空。',
      '单元收束时留下下一单元的直接追读压力，而不是抽象悬念。',
    ],
    chapterDirectives: [
      '单章开头尽快给出目标或麻烦，中段持续加压，结尾形成具体追读钩子。',
      '每章至少推动一项主线事实、关系状态、资源得失或风险变化。',
      '情绪回报要可见，避免只靠解释设定或延迟兑现支撑章节。',
    ],
    qualityRubricAdditions: [
      '判断单章是否有明确开场抓力、短周期回报和章末追读压力。',
      '判断情绪兑现是否来自剧情动作和状态变化，而不是口号式总结。',
    ],
    defaults: {
      chapterWordCountRange: [1800, 3200],
      actionBeatRange: [4, 7],
      sceneBeatRange: [2, 4],
      payoffCadence: '每章都应产生可见推进，每 1-2 章兑现一次明显回报。',
      hookCadence: '章末必须交出具体新风险、新线索或新选择。',
      breatherPolicy: '缓冲章也要保留情绪回报、关系变化或新压力。',
    },
  },
  qidian_like: {
    key: 'qidian_like',
    name: '起点向',
    version: 'platform-planning.qidian_like.v1',
    disclaimer: COMMON_DISCLAIMER,
    marketPositioning: '偏重长线主线、成长阶梯、规则压力、势力格局和卷末爆点。',
    volumeDirectives: [
      '卷纲要明确主角成长阶梯、规则压力、势力格局和阶段资源变化。',
      '主线目标要能支撑长期升级，并让每个阶段的胜利带来更高层级阻力。',
      '卷末爆点应改变主角位置、势力关系或世界规则认知。',
    ],
    storyUnitDirectives: [
      '单元故事按成长台阶拆分，每个单元要有资源、能力、身份或格局的变化。',
      '支线要服务规则揭示、势力交锋或主角成长，不要脱离长线主线。',
      '单元之间应形成压力递增和目标升级，避免重复同一层级冲突。',
    ],
    chapterDirectives: [
      '单章要呈现主角目标、规则压力、对手反应和能力或资源层面的变化。',
      'actionBeats 要展示主角如何在规则内外解决具体阻力。',
      '章末 hook 宜指向更高层级挑战、势力反制或成长代价。',
    ],
    qualityRubricAdditions: [
      '判断章节是否服务长线主线、成长阶梯、规则压力和势力格局推进。',
      '判断阶段胜利是否带来新代价或更高层级冲突，而不是原地重复。',
    ],
    defaults: {
      chapterWordCountRange: [2500, 4200],
      actionBeatRange: [3, 6],
      sceneBeatRange: [2, 5],
      payoffCadence: '每 2-3 章体现成长、资源、身份或格局变化。',
      hookCadence: '章末钩子优先连接更高层级规则压力或势力反制。',
      breatherPolicy: '缓冲段落用于复盘规则、铺垫升级或调整势力关系。',
    },
  },
  jinjiang_like: {
    key: 'jinjiang_like',
    name: '晋江向',
    version: 'platform-planning.jinjiang_like.v1',
    disclaimer: COMMON_DISCLAIMER,
    marketPositioning: '偏重人物关系、情绪递进、对话张力、角色弧光和关系状态变化。',
    volumeDirectives: [
      '卷纲要明确核心关系的起点、误解或吸引、关键转折和阶段性关系结果。',
      '主线事件要推动人物选择和情绪递进，不让关系线游离在剧情之外。',
      '卷末交接应体现关系状态、角色认知或情感代价的实质改变。',
    ],
    storyUnitDirectives: [
      '单元故事要安排关系推进、情绪拉扯、对话冲突和角色弧光节点。',
      '每个单元的外部事件应触发人物重新判断彼此或重新选择立场。',
      '阶段回报可以是关系确认、信任破裂、误会升级或自我认知变化。',
    ],
    chapterDirectives: [
      '单章要让人物目标、情绪潜台词和关系压力共同推动场景。',
      '对话必须有立场差、信息差或情绪差，不能只承担解释功能。',
      '章末 hook 宜来自关系状态变化、角色选择后果或未说出口的信息。',
    ],
    qualityRubricAdditions: [
      '判断章节是否让关系状态、情绪递进、对话张力和角色弧光发生可见变化。',
      '判断外部事件是否真实压迫人物选择，而不是把关系推进写成独立抒情。',
    ],
    defaults: {
      chapterWordCountRange: [2200, 3800],
      actionBeatRange: [3, 6],
      sceneBeatRange: [2, 5],
      payoffCadence: '每 2-4 章提供一次关系状态或角色认知的阶段变化。',
      hookCadence: '章末钩子优先来自关系误差、情绪选择或未完成对话。',
      breatherPolicy: '缓冲段落用于情绪沉淀，但必须改变人物理解或关系张力。',
    },
  },
  qimao_like: {
    key: 'qimao_like',
    name: '七猫向',
    version: 'platform-planning.qimao_like.v1',
    disclaimer: COMMON_DISCLAIMER,
    marketPositioning: '偏重免费阅读连读体验、明确冲突、强可读性、章末追读和稳定情绪回报。',
    volumeDirectives: [
      '卷纲要保持冲突清楚、目标易懂、阶段回报稳定，降低读者理解门槛。',
      '主线和支线都应有明确因果，不用过度复杂结构牺牲连读顺滑。',
      '卷末要留下清楚的新目标或新危机，方便继续阅读。',
    ],
    storyUnitDirectives: [
      '单元故事要目标明确、入口直接，并保持稳定情绪回报。',
      '单元转场要清楚交代目标变化和风险变化，避免读者断线。',
      '支线密度适中，优先服务主线理解和人物情绪。',
    ],
    chapterDirectives: [
      '单章要用清楚动作推进目标，不让关键信息藏在复杂暗示里。',
      '冲突、选择、结果和章末追读点要直接可感。',
      '语言策略应服务可读性和连读，不用晦涩表达替代剧情推进。',
    ],
    qualityRubricAdditions: [
      '判断章节目标、冲突、结果和追读点是否足够清楚且适合连读。',
      '判断情绪回报是否稳定，且没有因过度复杂结构影响可读性。',
    ],
    defaults: {
      chapterWordCountRange: [1800, 3200],
      actionBeatRange: [3, 6],
      sceneBeatRange: [2, 4],
      payoffCadence: '每章都要有清楚进展，每 1-2 章提供稳定情绪回报。',
      hookCadence: '章末钩子要直接指向下一步目标或危机。',
      breatherPolicy: '缓冲段落必须清楚整理目标、情绪或关系状态。',
    },
  },
  feilu_like: {
    key: 'feilu_like',
    name: '飞卢向',
    version: 'platform-planning.feilu_like.v1',
    disclaimer: COMMON_DISCLAIMER,
    marketPositioning: '偏重高概念承诺、设定卖点早兑现、节奏高密、主角优势和外部反馈密集。',
    volumeDirectives: [
      '卷纲要尽早展示高概念卖点，并让设定承诺在前段得到具体兑现。',
      '主角优势、外部反馈和对手震动要高密出现，但仍需遵守作品硬设定。',
      '卷末爆点应放大核心概念价值，并打开更高层级的外部舞台。',
    ],
    storyUnitDirectives: [
      '单元故事要围绕概念卖点拆分连续兑现点，避免卖点只停留在介绍。',
      '每个单元应安排外界反应、优势验证或规则扩展。',
      '单元之间要提高舞台规模或反馈强度，保持高密推进。',
    ],
    chapterDirectives: [
      '单章要让主角优势或高概念能力通过具体行动产生外部反馈。',
      '冲突设计应快速进入结果验证，不长期拖延卖点兑现。',
      '章末 hook 宜来自更大舞台、更强对手或设定能力的新用途。',
    ],
    qualityRubricAdditions: [
      '判断章节是否兑现高概念承诺、主角优势反馈和外部刺激密度。',
      '判断设定卖点是否通过行动和结果呈现，而不是只做说明书式解释。',
    ],
    defaults: {
      chapterWordCountRange: [1800, 3000],
      actionBeatRange: [4, 8],
      sceneBeatRange: [2, 4],
      payoffCadence: '每章都要验证一次概念卖点、主角优势或外部反馈。',
      hookCadence: '章末钩子连接更强反馈、更大舞台或设定新用途。',
      breatherPolicy: '缓冲段落也要包含反馈扩散、能力代价或舞台升级。',
    },
  },
  zongheng_like: {
    key: 'zongheng_like',
    name: '纵横向',
    version: 'platform-planning.zongheng_like.v1',
    disclaimer: COMMON_DISCLAIMER,
    marketPositioning: '偏重类型长线、热血成长、势力交锋、篇章高潮和世界格局推进。',
    volumeDirectives: [
      '卷纲要建立热血成长线、势力交锋线和世界格局变化线。',
      '篇章高潮应改变主角处境或势力版图，不能只是单场胜负。',
      '卷末交接要扩展世界格局，并让下一阶段目标更具规模。',
    ],
    storyUnitDirectives: [
      '单元故事要在成长训练、势力冲突、战斗代价和格局推进之间形成节奏。',
      '每个单元应安排阶段高潮，并让角色承担可见代价。',
      '单元之间要体现战线扩大或敌我关系变化。',
    ],
    chapterDirectives: [
      '单章要有明确冲突姿态、成长压力和势力关系变化。',
      '动作或对抗场景要推动格局，不只展示强弱。',
      '章末 hook 宜来自新战线、新敌手、新代价或新盟友。',
    ],
    qualityRubricAdditions: [
      '判断章节是否服务热血成长、势力交锋、篇章高潮或世界格局推进。',
      '判断对抗是否改变局势，而不是只完成一场孤立冲突。',
    ],
    defaults: {
      chapterWordCountRange: [2400, 4200],
      actionBeatRange: [3, 7],
      sceneBeatRange: [2, 5],
      payoffCadence: '每 2-3 章体现成长、战线或势力关系变化。',
      hookCadence: '章末钩子优先连接新战线、新敌手或局势反制。',
      breatherPolicy: '缓冲段落用于战后代价、阵营调整或格局复盘。',
    },
  },
  hongxiu_xiaoxiang_like: {
    key: 'hongxiu_xiaoxiang_like',
    name: '红袖 / 潇湘向',
    version: 'platform-planning.hongxiu_xiaoxiang_like.v1',
    disclaimer: COMMON_DISCLAIMER,
    marketPositioning: '偏重女性向成长、身份关系、情绪拉扯、关系转折和阶段性情感回报。',
    volumeDirectives: [
      '卷纲要明确女性向成长目标、身份压力、核心关系转折和情感回报节点。',
      '外部剧情要持续压迫身份、关系和自我选择，不让情绪线空转。',
      '卷末交接应体现身份位置、关系状态或自我价值的阶段改变。',
    ],
    storyUnitDirectives: [
      '单元故事要安排身份揭示、关系拉扯、情绪误差和成长选择。',
      '阶段回报可来自被看见、关系转折、身份反击或自我确认。',
      '单元之间要让情绪压力和外部处境同时升级。',
    ],
    chapterDirectives: [
      '单章要把身份压力、关系动作和情绪选择落到具体场景。',
      '对话和行动都要体现人物立场，不只表达情绪。',
      '章末 hook 宜来自身份暴露、关系转折、情感代价或新的自我选择。',
    ],
    qualityRubricAdditions: [
      '判断章节是否体现女性向成长、身份关系压力、情绪拉扯和阶段回报。',
      '判断关系转折是否来自具体行动和选择，而不是直接宣布情绪变化。',
    ],
    defaults: {
      chapterWordCountRange: [2200, 3800],
      actionBeatRange: [3, 6],
      sceneBeatRange: [2, 5],
      payoffCadence: '每 2-4 章提供一次身份、关系或情感回报。',
      hookCadence: '章末钩子优先连接身份压力、关系转折或情感代价。',
      breatherPolicy: '缓冲段落用于情绪沉淀和自我确认，但要带来状态变化。',
    },
  },
  zhihu_story_like: {
    key: 'zhihu_story_like',
    name: '知乎故事向',
    version: 'platform-planning.zhihu_story_like.v1',
    disclaimer: COMMON_DISCLAIMER,
    marketPositioning: '偏重问题驱动、短篇悬念、强反转、信息差回收和结尾余味。',
    volumeDirectives: [
      '卷纲要围绕一个强问题或强困境展开，并规划信息差如何分段回收。',
      '结构应服务短篇悬念和反转，不用长线铺陈稀释核心问题。',
      '结尾要完成关键信息回收，并保留人物或主题余味。',
    ],
    storyUnitDirectives: [
      '单元故事要按问题提出、误判加深、信息差回收和反转后果拆分。',
      '每个单元都应改变读者对问题的理解，不做无效支线扩写。',
      '短篇节奏下要压缩人物和场景数量，保证反转因果清楚。',
    ],
    chapterDirectives: [
      '单章要围绕一个清晰问题推进，并制造可验证的信息差。',
      '反转必须有前文可回收依据，不能依赖临时新增事实。',
      '章末 hook 宜来自认知翻转、证据矛盾或新问题浮现。',
    ],
    qualityRubricAdditions: [
      '判断章节是否围绕问题驱动、信息差、可回收反转和短篇余味推进。',
      '判断反转依据是否能在现有内容中被回收，而不是凭空追加。',
    ],
    defaults: {
      chapterWordCountRange: [1600, 2800],
      actionBeatRange: [3, 6],
      sceneBeatRange: [1, 4],
      payoffCadence: '每章都要改变读者对核心问题的一项理解。',
      hookCadence: '章末钩子优先来自证据矛盾、认知翻转或新问题。',
      breatherPolicy: '短篇中少用缓冲；如使用，必须完成信息重组或主题回响。',
    },
  },
  published_literary: {
    key: 'published_literary',
    name: '出版文学向',
    version: 'platform-planning.published_literary.v1',
    disclaimer: COMMON_DISCLAIMER,
    marketPositioning: '偏重主题表达、语言质感、人物复杂度、结构完整和叙事节制。',
    volumeDirectives: [
      '卷纲要明确主题问题、人物复杂性、结构节制和叙事余韵。',
      '外部事件要服务人物处境和主题表达，不追求单纯刺激密度。',
      '卷末交接应完成阶段主题回响，并保留后续人物命运张力。',
    ],
    storyUnitDirectives: [
      '单元故事要围绕主题侧面、人物选择和处境变化组织。',
      '支线密度要服从结构完整性，避免为了反转破坏叙事节制。',
      '阶段回报可以是认知变化、关系复杂化或主题意象回收。',
    ],
    chapterDirectives: [
      '单章要让行动、意象、对话和人物选择共同服务主题。',
      '冲突可以内敛，但必须有可见状态变化和后续压力。',
      '章末递交要有情境余韵，不用夸张悬念替代叙事力量。',
    ],
    qualityRubricAdditions: [
      '判断章节是否兼顾主题表达、语言质感、人物复杂度和结构节制。',
      '判断叙事节制是否仍保留清楚的行动链、阻力和状态变化。',
    ],
    defaults: {
      chapterWordCountRange: [2500, 5000],
      actionBeatRange: [2, 5],
      sceneBeatRange: [1, 4],
      payoffCadence: '阶段回报可偏内在，但每 3-5 章应有清楚结构或人物变化。',
      hookCadence: '章末递交优先来自人物处境、主题意象或未解决选择。',
      breatherPolicy: '允许慢节奏，但每段必须服务主题、人物或结构。',
    },
  },
  custom: {
    key: 'custom',
    name: '自定义画像',
    version: 'platform-planning.custom.v1',
    disclaimer: COMMON_DISCLAIMER,
    marketPositioning: '使用项目创作档案中的自定义节奏偏好，但仍必须遵守章节数量、编号连续和 craftBrief 完整性等硬约束。',
    volumeDirectives: [
      '按项目自定义画像组织卷级主线、支线、伏笔、人物规划和卷末交接。',
      '自定义偏好只能补充创作策略，不能覆盖结构校验和审批边界。',
    ],
    storyUnitDirectives: [
      '按项目自定义画像拆分单元故事，并保持章节覆盖连续完整。',
      '自定义偏好必须落到单元目标、冲突、回报和状态变化中。',
    ],
    chapterDirectives: [
      '按项目自定义画像执行单章目标、冲突、hook、outline 和 craftBrief。',
      '自定义偏好不能生成占位章节，也不能绕过 craftBrief 必填字段。',
    ],
    qualityRubricAdditions: [
      '判断章节是否落实项目自定义画像，同时保持结构完整、可写场景链和后续递交。',
      '自定义画像不得被用于降低章节数量、chapterNo 连续性或 craftBrief 完整性要求。',
    ],
    defaults: {
      chapterWordCountRange: [2200, 3600],
      actionBeatRange: [3, 6],
      sceneBeatRange: [2, 5],
      payoffCadence: '遵循项目自定义节奏，但每个阶段必须有可验证进展。',
      hookCadence: '遵循项目自定义钩子偏好，但每章必须递交下一步压力。',
      breatherPolicy: '遵循项目自定义缓冲策略，但缓冲也必须产生状态变化。',
    },
  },
};

const CUSTOM_PROFILE_KEYS = [
  'marketPositioning',
  'volumeDirectives',
  'storyUnitDirectives',
  'chapterDirectives',
  'qualityRubricAdditions',
  'defaults',
] as const;

const DEFAULT_KEYS = [
  'chapterWordCountRange',
  'actionBeatRange',
  'sceneBeatRange',
  'payoffCadence',
  'hookCadence',
  'breatherPolicy',
] as const;

export function isPlatformPlanningProfileKey(value: unknown): value is PlatformPlanningProfileKey {
  return typeof value === 'string' && (PLATFORM_PLANNING_PROFILE_KEYS as readonly string[]).includes(value);
}

export function assertPlatformPlanningProfileKey(value: unknown, field = 'platformPlanningProfileKey'): PlatformPlanningProfileKey {
  if (!isPlatformPlanningProfileKey(value)) {
    throw new PlatformPlanningProfileError(`${field} must be one of: ${PLATFORM_PLANNING_PROFILE_KEYS.join(', ')}.`);
  }
  return value;
}

export function getPlatformPlanningProfile(key: PlatformPlanningProfileKey): PlatformPlanningProfile {
  return cloneProfile(PLATFORM_PLANNING_PROFILES[key]);
}

export function resolvePlatformPlanningProfile(input: ResolvePlatformPlanningProfileInput = {}): PlatformPlanningProfile {
  const explicitKey = normalizeOptionalKey(input.explicitKey, 'explicit platformPlanningProfileKey');
  const projectKey = normalizeOptionalKey(input.projectPlatformTarget, 'project platformTarget');
  const key = explicitKey ?? projectKey ?? 'generic_longform';

  if (key !== 'custom') return getPlatformPlanningProfile(key);

  const customProfile = input.customProfile ?? getCustomProfileFromGenerationDefaults(input.projectGenerationDefaults);
  if (!customProfile) {
    throw new PlatformPlanningProfileError('custom platform planning profile requires project generationDefaults.platformPlanningProfile.');
  }
  return mergeCustomPlatformPlanningProfile(customProfile);
}

export function mergeCustomPlatformPlanningProfile(value: unknown): PlatformPlanningProfile {
  const custom = normalizeCustomProfile(value);
  const base = getPlatformPlanningProfile('custom');
  return {
    ...base,
    marketPositioning: custom.marketPositioning ?? base.marketPositioning,
    volumeDirectives: custom.volumeDirectives ?? base.volumeDirectives,
    storyUnitDirectives: custom.storyUnitDirectives ?? base.storyUnitDirectives,
    chapterDirectives: custom.chapterDirectives ?? base.chapterDirectives,
    qualityRubricAdditions: custom.qualityRubricAdditions ?? base.qualityRubricAdditions,
    defaults: {
      ...base.defaults,
      ...(custom.defaults ?? {}),
    },
  };
}

export function validateCreativeProfilePlatformPlanningConfig(input: ValidateCreativeProfilePlatformPlanningInput): void {
  const key = normalizeOptionalKey(input.platformTarget, 'platformTarget');
  const customProfile = getCustomProfileFromGenerationDefaults(input.generationDefaults);

  if (customProfile !== null && customProfile !== undefined) {
    mergeCustomPlatformPlanningProfile(customProfile);
  }
  if (key === 'custom') {
    resolvePlatformPlanningProfile({
      projectPlatformTarget: key,
      projectGenerationDefaults: input.generationDefaults,
    });
  }
}

export function resolveToolPlatformPlanningProfile(input: ResolveToolPlatformPlanningProfileInput): PlatformPlanningProfile {
  const context = asRecord(input.context);
  const creativeProfile = asRecord(context.creativeProfile);
  const generationDefaults = asRecord(creativeProfile.generationDefaults);

  if (input.explicitKey !== undefined && input.explicitKey !== null && input.explicitKey !== '') {
    return resolvePlatformPlanningProfile({
      explicitKey: input.explicitKey,
      projectGenerationDefaults: generationDefaults,
    });
  }

  if (context.platformPlanningProfile !== undefined && context.platformPlanningProfile !== null) {
    return normalizeResolvedPlatformPlanningProfile(context.platformPlanningProfile);
  }

  return resolvePlatformPlanningProfile({
    projectPlatformTarget: creativeProfile.platformTarget,
    projectGenerationDefaults: generationDefaults,
  });
}

export function normalizeResolvedPlatformPlanningProfile(value: unknown): PlatformPlanningProfile {
  const record = requireRecord(value, 'platformPlanningProfile');
  const key = assertPlatformPlanningProfileKey(record.key, 'platformPlanningProfile.key');
  return {
    key,
    name: requireNonEmptyString(record.name, 'platformPlanningProfile.name'),
    version: requireNonEmptyString(record.version, 'platformPlanningProfile.version'),
    disclaimer: requireNonEmptyString(record.disclaimer, 'platformPlanningProfile.disclaimer'),
    marketPositioning: requireNonEmptyString(record.marketPositioning, 'platformPlanningProfile.marketPositioning'),
    volumeDirectives: requireNonEmptyStringArray(record.volumeDirectives, 'platformPlanningProfile.volumeDirectives'),
    storyUnitDirectives: requireNonEmptyStringArray(record.storyUnitDirectives, 'platformPlanningProfile.storyUnitDirectives'),
    chapterDirectives: requireNonEmptyStringArray(record.chapterDirectives, 'platformPlanningProfile.chapterDirectives'),
    qualityRubricAdditions: requireNonEmptyStringArray(record.qualityRubricAdditions, 'platformPlanningProfile.qualityRubricAdditions'),
    defaults: normalizeDefaults(record.defaults ?? {}),
  };
}

function normalizeOptionalKey(value: unknown, field: string): PlatformPlanningProfileKey | null {
  if (value === undefined || value === null || value === '') return null;
  return assertPlatformPlanningProfileKey(value, field);
}

function getCustomProfileFromGenerationDefaults(value: Record<string, unknown> | null | undefined): unknown {
  if (!value) return null;
  return value.platformPlanningProfile;
}

function normalizeCustomProfile(value: unknown): CustomPlatformPlanningProfileInput {
  const record = requireRecord(value, 'custom platformPlanningProfile');
  const unknownKeys = Object.keys(record).filter((key) => !(CUSTOM_PROFILE_KEYS as readonly string[]).includes(key));
  if (unknownKeys.length) {
    throw new PlatformPlanningProfileError(`custom platformPlanningProfile contains unsupported fields: ${unknownKeys.join(', ')}.`);
  }

  const normalized: CustomPlatformPlanningProfileInput = {};
  if (record.marketPositioning !== undefined) {
    normalized.marketPositioning = requireNonEmptyString(record.marketPositioning, 'custom platformPlanningProfile.marketPositioning');
  }
  if (record.volumeDirectives !== undefined) {
    normalized.volumeDirectives = requireNonEmptyStringArray(record.volumeDirectives, 'custom platformPlanningProfile.volumeDirectives');
  }
  if (record.storyUnitDirectives !== undefined) {
    normalized.storyUnitDirectives = requireNonEmptyStringArray(record.storyUnitDirectives, 'custom platformPlanningProfile.storyUnitDirectives');
  }
  if (record.chapterDirectives !== undefined) {
    normalized.chapterDirectives = requireNonEmptyStringArray(record.chapterDirectives, 'custom platformPlanningProfile.chapterDirectives');
  }
  if (record.qualityRubricAdditions !== undefined) {
    normalized.qualityRubricAdditions = requireNonEmptyStringArray(record.qualityRubricAdditions, 'custom platformPlanningProfile.qualityRubricAdditions');
  }
  if (record.defaults !== undefined) {
    normalized.defaults = normalizeDefaults(record.defaults);
  }

  const hasCustomContent = Object.keys(normalized).some((key) => {
    if (key !== 'defaults') return true;
    return Object.keys(normalized.defaults ?? {}).length > 0;
  });
  if (!hasCustomContent) {
    throw new PlatformPlanningProfileError('custom platformPlanningProfile must include at least one supported directive or default.');
  }
  return normalized;
}

function normalizeDefaults(value: unknown): PlatformPlanningProfileDefaults {
  const record = requireRecord(value, 'custom platformPlanningProfile.defaults');
  const unknownKeys = Object.keys(record).filter((key) => !(DEFAULT_KEYS as readonly string[]).includes(key));
  if (unknownKeys.length) {
    throw new PlatformPlanningProfileError(`custom platformPlanningProfile.defaults contains unsupported fields: ${unknownKeys.join(', ')}.`);
  }

  const defaults: PlatformPlanningProfileDefaults = {};
  if (record.chapterWordCountRange !== undefined) {
    defaults.chapterWordCountRange = requireNumberRange(record.chapterWordCountRange, 'custom platformPlanningProfile.defaults.chapterWordCountRange');
  }
  if (record.actionBeatRange !== undefined) {
    defaults.actionBeatRange = requireNumberRange(record.actionBeatRange, 'custom platformPlanningProfile.defaults.actionBeatRange');
  }
  if (record.sceneBeatRange !== undefined) {
    defaults.sceneBeatRange = requireNumberRange(record.sceneBeatRange, 'custom platformPlanningProfile.defaults.sceneBeatRange');
  }
  if (record.payoffCadence !== undefined) {
    defaults.payoffCadence = requireNonEmptyString(record.payoffCadence, 'custom platformPlanningProfile.defaults.payoffCadence');
  }
  if (record.hookCadence !== undefined) {
    defaults.hookCadence = requireNonEmptyString(record.hookCadence, 'custom platformPlanningProfile.defaults.hookCadence');
  }
  if (record.breatherPolicy !== undefined) {
    defaults.breatherPolicy = requireNonEmptyString(record.breatherPolicy, 'custom platformPlanningProfile.defaults.breatherPolicy');
  }
  return defaults;
}

function requireRecord(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new PlatformPlanningProfileError(`${field} must be a JSON object.`);
  }
  return value as Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new PlatformPlanningProfileError(`${field} must be a non-empty string.`);
  }
  return value.trim();
}

function requireNonEmptyStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || !value.length) {
    throw new PlatformPlanningProfileError(`${field} must be a non-empty string array.`);
  }
  return value.map((item, index) => requireNonEmptyString(item, `${field}[${index}]`));
}

function requireNumberRange(value: unknown, field: string): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new PlatformPlanningProfileError(`${field} must be a two-number range.`);
  }
  const [min, max] = value;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max < min) {
    throw new PlatformPlanningProfileError(`${field} must contain positive numbers in ascending order.`);
  }
  return [Number(min), Number(max)];
}

function cloneProfile(profile: PlatformPlanningProfile): PlatformPlanningProfile {
  return {
    ...profile,
    volumeDirectives: [...profile.volumeDirectives],
    storyUnitDirectives: [...profile.storyUnitDirectives],
    chapterDirectives: [...profile.chapterDirectives],
    qualityRubricAdditions: [...profile.qualityRubricAdditions],
    defaults: { ...profile.defaults },
  };
}
