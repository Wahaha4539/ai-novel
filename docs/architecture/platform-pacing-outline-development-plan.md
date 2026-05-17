# 平台节奏驱动卷纲与章节细纲开发计划

> 状态：P0-P5 已完成；P6 为后续可选扩展
> 日期：2026-05-17
> 任务前缀：`PPO`，即 Platform Pacing Outline
> 范围：卷大纲、单元故事、逐章章节细纲、章节细纲 LLM 质量复核、项目创作档案平台配置
> 目标：让卷大纲和章节细纲可以按项目平台画像控制叙事节奏。平台画像必须是可扩展体系，番茄向、起点向只是示例，不是唯一目标。

## 1. 背景

当前项目已经具备较完整的大纲生成链路：

1. `generate_volume_outline_preview` 负责生成卷大纲，确定整卷主线、支线、角色规划、伏笔和卷末交接。
2. `generate_story_units_preview` 负责生成单元故事计划，把卷主线拆成可承接章节细纲的 `storyUnitPlan` 和 `chapterAllocation`。
3. `generate_chapter_outline_preview` 负责逐章生成章节细纲和 `Chapter.craftBrief`。
4. `merge_chapter_outline_previews` 负责合并逐章预览，并做章节覆盖、编号连续、`craftBrief` 完整性等确定性结构保护。
5. `persist_outline` 负责在审批后写入正式 `Volume` 和 `Chapter`。

项目也已经有平台相关能力：

1. `ProjectCreativeProfile.platformTarget` 可保存项目的平台定位。
2. 评分中心已有 `generic_longform`、`qidian_like`、`fanqie_like`、`jinjiang_like`、`published_literary` 等平台画像 key。
3. `PacingBeat` 可以记录项目、卷或章节级节奏节点。

但目前这些配置主要用于项目资料、评分或手工节奏管理，没有系统性进入卷纲、单元故事和章节细纲生成。结果是用户说“按某个平台节奏规划”时，系统缺少稳定、可测试、可解释的实现路径。

本计划把“平台”定义为项目内部的创作节奏画像，并让它进入生成提示和 LLM 语义质量复核。程序只校验结构事实，不用关键词、正则或简单文本匹配来判断复杂创作语义。

## 2. 目标

1. 支持用户显式指定平台画像，例如“按番茄节奏规划第一卷 60 章”“按晋江向重做关系线节奏”“按知乎短篇反转节奏规划 12 章”。
2. 支持项目默认平台画像，例如项目创作档案保存 `platformTarget=fanqie_like` 后，未显式指定时默认按番茄向规划。
3. 平台画像影响卷纲、单元故事和逐章章节细纲的创作策略。
4. 平台画像进入章节细纲 LLM quality rubric，由 LLM 判断语义是否符合平台节奏。
5. 继续保持章节细纲逐章生成链路，不因长卷或平台节奏切回 batch 工具。
6. 保持失败即失败：LLM 超时、结构缺失、章节数量不足、`craftBrief` 不完整或质量复核失败后重试仍失败，都必须直接报错。

## 3. 非目标

1. 不实现任何平台官方规则声明；所有平台画像都是项目内部创作参考。
2. 不用程序关键词判断“爽点是否足够”“主线是否强”“情绪是否到位”等复杂语义。
3. 不新增低质量占位章节、占位执行卡或模板剧情 fallback。
4. 不改变当前章节细纲主链路：仍使用逐章 `generate_chapter_outline_preview`、`merge_chapter_outline_previews`、`persist_outline`。
5. 首版不强制生成或写入 `PacingBeat`；`PacingBeat` 可作为后续可视化节奏曲线扩展。

## 4. 平台规划画像体系

### 4.1 支持的画像 key

规划画像不应只绑定两个平台，也不应完全受评分中心现有 key 限制。首版分为两类：

1. **已与评分中心对齐的画像**：可以同时用于生成和评分。
2. **规划专用画像**：先用于生成节奏控制，后续如有评分需求再补评分画像。

建议新增规划专用 key 类型：

```ts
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
```

首版内置画像：

| key | 名称 | 规划侧重点 |
|---|---|---|
| `generic_longform` | 通用长篇 | 均衡关注长线结构、人物、连续性和可写性 |
| `fanqie_like` | 番茄向 | 开篇抓力、短周期回报、情绪兑现、单章推进、章末钩子 |
| `qidian_like` | 起点向 | 长线主线、成长阶梯、规则压力、势力格局、卷末爆点 |
| `jinjiang_like` | 晋江向 | 人物关系、情绪递进、对话张力、角色弧光和关系变化 |
| `qimao_like` | 七猫向 | 免费阅读连读体验、明确冲突、强可读性、章末追读、稳定情绪回报 |
| `feilu_like` | 飞卢向 | 高概念承诺、设定卖点早兑现、节奏高密、主角优势和外部反馈密集 |
| `zongheng_like` | 纵横向 | 类型长线、热血成长、势力交锋、篇章高潮和世界格局推进 |
| `hongxiu_xiaoxiang_like` | 红袖 / 潇湘向 | 女性向成长、身份关系、情绪拉扯、关系转折和阶段性情感回报 |
| `zhihu_story_like` | 知乎故事向 | 问题驱动、短篇悬念、强反转、信息差回收、结尾余味 |
| `published_literary` | 出版文学向 | 主题表达、语言质感、人物复杂度、结构完整和叙事节制 |
| `custom` | 自定义画像 | 用户在项目创作档案中定义节奏偏好、读者承诺、单章密度和质量 rubric |

说明：

1. 以上都是项目内部创作画像，不代表任何平台官方标准。
2. 不同画像可以共享部分策略，但必须在卷纲、单元故事、单章细纲和质量 rubric 上体现差异。
3. `custom` 不允许绕过结构校验；它只能补充创作偏好和 rubric，不得关闭 `craftBrief` 完整性要求。

### 4.2 画像结构

新增 `PlatformPlanningProfile`，用于生成提示和质量复核：

```ts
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
  defaults: {
    chapterWordCountRange?: [number, number];
    actionBeatRange?: [number, number];
    sceneBeatRange?: [number, number];
    payoffCadence?: string;
    hookCadence?: string;
    breatherPolicy?: string;
  };
}
```

这些字段只表达创作策略，不直接写入业务表。具体输出仍落入现有的 `Volume.narrativePlan`、`storyUnitPlan`、`Chapter.craftBrief` 等结构。

### 4.3 与评分画像的关系

已有评分中心的 `PlatformProfileKey` 可以继续保留，不必一次性扩展到所有规划画像。

建议新增映射：

```ts
export const SCORING_PROFILE_BY_PLANNING_PROFILE: Partial<Record<PlatformPlanningProfileKey, PlatformProfileKey>> = {
  generic_longform: 'generic_longform',
  fanqie_like: 'fanqie_like',
  qidian_like: 'qidian_like',
  jinjiang_like: 'jinjiang_like',
  published_literary: 'published_literary',
};
```

规划专用画像如 `qimao_like`、`feilu_like`、`zhihu_story_like` 首版不强制接入评分中心。若用户对这些画像进行评分，可先映射到最接近的通用评分画像，或后续新增对应评分画像。

### 4.4 解析优先级

平台画像解析顺序：

1. 用户本次明确指定的平台，例如“按番茄”“起点向”。
2. Planner 结构化输出的 `platformPlanningProfileKey`。
3. 项目创作档案 `ProjectCreativeProfile.platformTarget`。
4. 默认 `generic_longform`。

后端只接受合法 key。未知平台 key 应直接失败或回退为明确风险，不应静默套用任意自然语言。

自然语言到平台 key 的归类由 LLM Planner 或前端下拉完成，后端不新增正则、关键词窗口或启发式解析来猜用户意图。

## 5. 目标架构

```mermaid
flowchart TD
  A["用户请求 / 项目创作档案"] --> B["Planner 输出结构化平台 key"]
  B --> C["inspect_project_context 读取项目上下文"]
  C --> D["resolvePlatformPlanningProfile"]
  D --> E["generate_volume_outline_preview 注入卷级节奏"]
  E --> F["generate_story_units_preview 注入单元故事节奏"]
  F --> G["generate_chapter_outline_preview 逐章注入单章节奏"]
  G --> H["LLM quality review 加平台 rubric"]
  H --> I["merge_chapter_outline_previews 结构合并"]
  I --> J["persist_outline 审批写入"]
```

平台画像只影响提示和 LLM 语义复核，不绕过结构校验，也不改变审批写入边界。

## 6. 分阶段实施计划

### P0：平台规划画像基础层

目标：建立可复用的平台规划画像 helper，让后续工具有统一入口读取平台策略；平台体系必须可扩展，不局限于番茄和起点。

- [x] PPO-P0-001 新增平台规划画像文件
  - 文件：
    - `apps/api/src/modules/agent-tools/tools/platform-planning-profiles.ts`
  - 任务：
    - 定义 `PlatformPlanningProfileKey` 和 `PlatformPlanningProfile`。
    - 为 `generic_longform`、`fanqie_like`、`qidian_like`、`jinjiang_like`、`qimao_like`、`feilu_like`、`zongheng_like`、`hongxiu_xiaoxiang_like`、`zhihu_story_like`、`published_literary`、`custom` 提供首版画像或 custom 解析逻辑。
    - 提供 `getPlatformPlanningProfile(key)`。
    - 提供 `resolvePlatformPlanningProfile(input)`，根据显式 key、项目配置和默认值解析。
  - 验收：
    - 合法 key 返回完整画像。
    - 未指定平台时返回 `generic_longform`。
    - 未知 key 直接抛错，不生成模糊画像。
  - 实施记录：
    - 已新增 `platform-planning-profiles.ts`，覆盖全部内置规划画像和 `custom` 解析入口。
    - 已新增 `platform-planning-profiles.spec.ts`，覆盖合法 key、默认回退、显式覆盖、未知 key 失败、画像差异和 custom 越权字段失败。

- [x] PPO-P0-002 解耦规划画像 key 与评分画像 key
  - 文件：
    - `apps/api/src/modules/agent-tools/tools/platform-planning-profiles.ts`
    - `apps/api/src/modules/scoring/scoring-contracts.ts`
  - 任务：
    - 新增规划专用 `PlatformPlanningProfileKey`。
    - 对已有评分画像提供 `SCORING_PROFILE_BY_PLANNING_PROFILE` 映射。
    - 不要求所有规划画像都立刻拥有评分权重。
    - 不改变评分中心现有评分权重逻辑。
  - 验收：
    - 规划画像覆盖全部 `PLATFORM_PLANNING_PROFILE_KEYS`。
    - 已有评分画像 key 仍可用于评分中心。
    - 规划专用 key 不会破坏现有评分测试。
  - 实施记录：
    - 已在规划画像 helper 中新增 `SCORING_PROFILE_BY_PLANNING_PROFILE`，仅映射评分中心已存在的共享画像。
    - 已补测试确认规划专用 key 不强制进入评分中心，现有评分画像 key 仍可由映射覆盖。

- [x] PPO-P0-003 支持自定义平台画像
  - 文件：
    - `apps/api/src/modules/agent-tools/tools/platform-planning-profiles.ts`
    - `apps/api/src/modules/projects/dto/update-creative-profile.dto.ts`
  - 任务：
    - 允许 `ProjectCreativeProfile.generationDefaults.platformPlanningProfile` 保存自定义画像片段。
    - 自定义画像必须经过结构校验：只允许补充 `marketPositioning`、`volumeDirectives`、`storyUnitDirectives`、`chapterDirectives`、`qualityRubricAdditions`、`defaults`。
    - 不允许自定义画像关闭章节数、`chapterNo` 连续性、`craftBrief` 必填字段等硬约束。
  - 验收：
    - `platformTarget=custom` 且自定义画像完整时可解析。
    - `platformTarget=custom` 但缺少有效自定义画像时失败或回退通用画像并明确风险。
    - 自定义画像不能覆盖结构校验逻辑。
  - 实施记录：
    - `UpdateCreativeProfileDto` 已将 `platformTarget` 收敛为合法规划画像 key，并为 `generationDefaults.platformPlanningProfile` 补充自定义片段类型。
    - `ProjectsService.updateCreativeProfile` 保存前会校验 custom 片段；缺少片段或携带关闭硬约束的字段会作为请求错误失败。
    - 已补测试覆盖 custom 可保存、custom 缺失失败、试图关闭章节编号连续性等硬约束失败。

### P1：项目上下文接入

目标：让生成工具通过统一上下文拿到创作档案和平台规划画像。

- [x] PPO-P1-001 扩展 `inspect_project_context` 输出
  - 文件：
    - `apps/api/src/modules/agent-tools/tools/inspect-project-context.tool.ts`
  - 任务：
    - 查询 `ProjectCreativeProfile`。
    - 输出 `creativeProfile`，包含 `platformTarget`、`pacingPreference`、`chapterWordCount`、`generationDefaults` 等字段。
    - 输出 `platformPlanningProfile`，由 helper 解析。
  - 验收：
    - 项目有 `platformTarget=fanqie_like` 时，上下文包含番茄向规划画像。
    - 项目没有创作档案时，上下文包含通用长篇画像。
    - 该工具仍保持只读，不写数据库。
  - 实施记录：
    - `inspect_project_context` 已输出 `creativeProfile` 和解析后的 `platformPlanningProfile`。
    - 已新增定向测试覆盖项目默认番茄向、无创作档案回退通用长篇、自定义画像从 `generationDefaults.platformPlanningProfile` 解析。

- [x] PPO-P1-002 支持显式平台参数覆盖上下文默认值
  - 文件：
    - `generate_volume_outline_preview.tool.ts`
    - `generate_story_units_preview.tool.ts`
    - `chapter-outline-preview-tools.tool.ts`
  - 任务：
    - 工具输入增加可选 `platformPlanningProfileKey`。
    - 若传入显式 `platformPlanningProfileKey`，优先使用它。
    - 否则使用 `context.platformPlanningProfile`。
  - 验收：
    - `platformPlanningProfileKey=qidian_like` 时，即使项目默认是番茄向，也按起点向注入提示。
    - 缺少显式参数时使用 inspect 上下文中的平台画像。
  - 实施记录：
    - 三个生成工具已新增可选 `platformPlanningProfileKey` 输入，并通过统一 helper 解析显式 key、inspect 上下文画像和项目默认值。
    - 已新增工具输入测试覆盖显式 key 覆盖项目默认值，以及缺省时使用 inspect 上下文画像。

### P2：卷纲、单元故事、逐章细纲 prompt 注入

目标：让平台画像进入三层规划生成，不新增孤立输出字段。

- [x] PPO-P2-001 卷大纲注入平台策略
  - 文件：
    - `apps/api/src/modules/agent-tools/tools/generate-volume-outline-preview.tool.ts`
  - 任务：
    - 在 user prompt 中加入“平台节奏策略”区块。
    - 注入 `volumeDirectives` 和必要默认参数。
    - 要求策略落入 `volume.narrativePlan` 的主线、支线、伏笔、角色规划和卷末交接。
  - 验收：
    - 不同画像的 prompt 均包含对应卷级策略。
    - 至少覆盖番茄向、起点向、晋江向、飞卢向、知乎故事向各一条快照测试。
    - 工具仍只输出 `volume` 和 `risks`，不输出章节。
  - 实施记录：
    - `generate_volume_outline_preview` 已注入“平台节奏策略”区块，包含画像 key、定位、`volumeDirectives` 和默认节奏参数。
    - prompt 明确要求平台策略落入 `volume.narrativePlan` 现有字段，不新增顶层字段。
    - 已补番茄向、起点向、晋江向、飞卢向、知乎故事向的卷级策略快照断言。

- [x] PPO-P2-002 单元故事注入平台策略
  - 文件：
    - `apps/api/src/modules/agent-tools/tools/generate-story-units-preview.tool.ts`
  - 任务：
    - 在 prompt 中加入 `storyUnitDirectives`。
    - 不同画像注入不同的单元长度、回报周期、支线密度、关系推进和反转节奏要求。
  - 验收：
    - 生成的 `storyUnitPlan.planningPrinciple` 和 `purposeMix` 能体现目标画像策略。
    - `chapterAllocation` 仍连续覆盖 `1..chapterCount`。
    - 不在 storyUnitPlan 中偷偷新增未进入卷级候选的重要角色。
  - 实施记录：
    - `generate_story_units_preview` 已注入 `storyUnitDirectives` 和默认节奏参数，并要求策略落入 `storyUnitPlan.planningPrinciple`、`purposeMix`、`units` 和 `chapterAllocation`。
    - 已补番茄向、起点向、晋江向、飞卢向、知乎故事向的单元故事策略快照断言。

- [x] PPO-P2-003 单章细纲注入平台策略
  - 文件：
    - `apps/api/src/modules/agent-tools/tools/chapter-outline-preview-tools.tool.ts`
  - 任务：
    - 在 prompt 中加入 `chapterDirectives`。
    - 要求平台策略落入 `objective`、`conflict`、`hook`、`outline`、`craftBrief.actionBeats`、`sceneBeats`、`irreversibleConsequence`、`handoffToNextChapter` 等现有字段。
    - 不新增 `platformScore`、`platformTags` 等会污染内容结构的字段。
  - 验收：
    - 不同画像的章节细纲能体现各自单章执行重点。
    - 番茄向、起点向、晋江向、飞卢向、知乎故事向各有至少一条 prompt 快照或 LLM mock 测试。
    - `Chapter.craftBrief` 仍通过完整性校验。
  - 实施记录：
    - `generate_chapter_outline_preview` 已注入 `chapterDirectives` 和默认节奏参数。
    - prompt 明确要求平台策略落入 `objective`、`conflict`、`hook`、`outline`、`craftBrief.actionBeats`、`sceneBeats`、`irreversibleConsequence`、`handoffToNextChapter` 等现有字段，并禁止新增 `platformScore`、`platformTags`。
    - 已补番茄向、起点向、晋江向、飞卢向、知乎故事向的单章策略快照断言。

### P3：平台语义质量复核

目标：把平台节奏判断放进 LLM rubric，而不是程序关键词判断。

- [x] PPO-P3-001 扩展章节细纲质量复核输入
  - 文件：
    - `apps/api/src/modules/agent-tools/tools/chapter-outline-quality-review.ts`
  - 任务：
    - `ChapterOutlineQualityReviewOptions` 增加 `platformPlanningProfile` 或 `platformRubricAdditions`。
    - `buildChapterOutlineQualityRubric()` 支持追加平台 rubric。
    - 系统提示继续强调不能用关键词或正则式启发判断。
  - 验收：
    - 每个内置画像都能追加自己的质量 rubric。
    - 至少覆盖番茄向、起点向、晋江向、飞卢向、知乎故事向的 rubric 注入测试。
    - 程序侧不写“如果包含某词则通过/失败”之类逻辑。
  - 实施记录：
    - `ChapterOutlineQualityReviewOptions` 已支持 `platformPlanningProfile` / `platformRubricAdditions`，质量复核 prompt 会追加平台画像摘要和 rubric。
    - `generate_chapter_outline_preview` 已把当前解析出的平台画像传入质量复核和质量重生提示。
    - 已补测试覆盖所有内置画像的 rubric 追加，并确认系统提示继续要求 LLM 不使用关键词或正则式启发判断。

- [x] PPO-P3-002 单章质量失败仍遵循失败即失败
  - 文件：
    - `apps/api/src/modules/agent-tools/tools/chapter-outline-preview-tools.tool.ts`
  - 任务：
    - LLM quality review 因平台 rubric 返回 error 时，允许按现有机制重生一次。
    - 重生后仍失败则抛错。
    - 不生成平台节奏占位内容。
  - 验收：
    - 测试覆盖首次平台质量失败、重生后通过。
    - 测试覆盖重生后仍失败，工具抛错且不会进入 merge。
  - 实施记录：
    - 平台 rubric error 复用现有单章质量复核机制：首次失败会重生一次，重生仍失败即抛错。
    - 已补测试覆盖平台质量失败后重生通过，以及平台质量重生后仍失败时抛错。

### P4：Planner 与 PlanValidator

目标：让 Planner 能表达平台目标，但不改变现有章节细纲链路约束。

- [x] PPO-P4-001 Planner 输出平台 key
  - 文件：
    - `apps/api/src/modules/agent-runs/agent-planner.service.ts`
    - `apps/api/src/modules/agent-runs/planner-graph/supervisors/outline-supervisor.ts`
  - 任务：
    - 在 Planner 提示中说明：平台目标应输出为结构化 `platformPlanningProfileKey` 或传入工具参数。
    - 自然语言平台别名由 LLM Planner 处理，不在后端新增关键词窗口解析意图。
  - 验收：
    - “按番茄节奏规划第一卷 60 章”计划包含 `platformPlanningProfileKey=fanqie_like`。
    - “按起点节奏重写第一卷卷纲”计划包含 `platformPlanningProfileKey=qidian_like`，且只走卷纲工具。
    - “按晋江向强化关系递进”计划包含 `platformPlanningProfileKey=jinjiang_like`。
    - “按知乎故事反转节奏做 12 章短篇”计划包含 `platformPlanningProfileKey=zhihu_story_like`。
  - 实施记录：
    - Planner 系统提示已加入 `platformPlanningProfileKey` 结构化输出指导和全部合法 key；平台自然语言别名仍由 LLM Planner 判断，后端未新增关键词解析。
    - 已补 guidance 测试覆盖番茄向、起点向、晋江向、知乎故事向示例和“不新增后端关键词解析”约束。

- [x] PPO-P4-002 更新 outline tool bundle 指导
  - 文件：
    - `apps/api/src/modules/agent-runs/planner-graph/tool-bundles/outline.tool-bundle.ts`
  - 任务：
    - 补充平台画像只影响生成策略和质量复核。
    - 明确不得因为平台画像或 60 章任务切回 batch 章节细纲工具。
    - 保持逐章 `generate_chapter_outline_preview` -> `merge_chapter_outline_previews` -> `persist_outline`。
  - 验收：
    - 规划 60 章番茄向章节细纲时，计划中没有 `segment_chapter_outline_batches`、`generate_chapter_outline_batch_preview`、`merge_chapter_outline_batch_previews`。
  - 实施记录：
    - outline tool bundle 已补平台画像只影响生成策略和质量复核的说明。
    - chapter outline bundle 已明确即使平台画像或 60 章任务也必须保持逐章 `generate_chapter_outline_preview` -> `merge_chapter_outline_previews` -> `persist_outline`，并继续 deny batch 工具。

- [x] PPO-P4-003 PlanValidator 保护平台参数
  - 文件：
    - `apps/api/src/modules/agent-runs/planner-graph/plan-validator.service.ts`
  - 任务：
    - 校验工具参数中的 `platformPlanningProfileKey` 必须合法。
    - 若同一计划多个平台 key 冲突，前置失败。
  - 验收：
    - 同一计划前半段 `fanqie_like`、后半段 `qidian_like` 时失败，除非用户明确要求比较两套预览且不进入同一 persist。
    - 未提供平台 key 时不阻断，使用上下文默认值。
  - 实施记录：
    - PlanValidator 已校验所有步骤参数中的 `platformPlanningProfileKey` 必须是合法规划画像 key。
    - 同一 outline 持久化链路内出现多个不同平台 key 会前置失败；没有持久化的多版本只读预览不阻断。
    - 已补测试覆盖非法 key、合法同 key、持久化链路冲突、无持久化比较预览。

### P5：前端配置

目标：让用户能在项目创作档案中清楚设置平台画像。

- [x] PPO-P5-001 平台定位改为下拉选项
  - 文件：
    - `apps/web/components/CreativeProfilePanel.tsx`
  - 任务：
    - 将 `平台定位` 从自由文本改为下拉或可搜索选择器。
    - 选项至少包含：通用长篇、番茄向、起点向、晋江向、七猫向、飞卢向、纵横向、红袖 / 潇湘向、知乎故事向、出版文学向、自定义。
    - 保存值使用后端 key。
  - 验收：
    - 选择番茄向后，`platformTarget` 保存为 `fanqie_like`。
    - 选择起点向后，`platformTarget` 保存为 `qidian_like`。
    - 选择知乎故事向后，`platformTarget` 保存为 `zhihu_story_like`。
    - UI 展示免责声明：这是项目内部创作画像，不代表平台官方标准。
  - 实施记录：
    - `CreativeProfilePanel` 已将平台定位改为保存后端 key 的下拉选项，覆盖全部内置规划画像和 `custom`。
    - 创作档案面板已接入侧边栏，用户可在项目级配置中进入该面板。
    - 已补前端轻量测试脚本，校验完整选项、下拉控件、导航接入和项目内部创作画像免责声明。

- [x] PPO-P5-002 展示当前平台画像说明
  - 文件：
    - `apps/web/components/CreativeProfilePanel.tsx`
  - 任务：
    - 在平台选择旁展示画像重点。
    - 不把说明写成生成规则堆叠，避免用户误解为硬性官方标准。
  - 验收：
    - 用户可以看懂不同平台画像对节奏的差异，而不是只看到番茄和起点两个例子。
  - 实施记录：
    - 平台选择器已展示当前画像的参考侧重，覆盖通用长篇、番茄向、起点向、晋江向、七猫向、飞卢向、纵横向、红袖/潇湘向、知乎故事向、出版文学向和自定义画像。
    - 说明文案保持为项目内部创作参考，不呈现为平台官方硬性规则。

### P6：后续可选扩展

目标：把平台节奏可视化，但不作为首版阻塞项。

- [ ] PPO-P6-001 平台节奏曲线预览
  - 文件：
    - `apps/web/components/PacingPanel.tsx`
    - `apps/api/src/modules/pacing-beats/*`
  - 任务：
    - 根据平台画像生成只读节奏节点预览。
    - 用户审批后才写入 `PacingBeat`。
  - 验收：
    - 预览不污染正式节奏节点。
    - 审批后写入的 `PacingBeat` 能按章节号展示。

## 7. 测试计划

### 7.1 平台规划画像测试

- [ ] 合法 key 返回完整画像。
- [ ] 全部 `PLATFORM_PROFILE_KEYS` 都有规划画像。
- [ ] 未指定平台回退 `generic_longform`。
- [ ] 未知 key 直接失败。
- [ ] 所有内置画像都包含卷纲、单元故事、单章和质量 rubric 指令。
- [ ] 番茄向、起点向、晋江向、飞卢向、知乎故事向画像差异可通过测试快照看出。
- [ ] `custom` 画像结构合法时可解析，结构不合法时失败。

### 7.2 上下文测试

- [ ] `inspect_project_context` 能返回 `creativeProfile`。
- [ ] `platformTarget=fanqie_like` 时返回番茄向 `platformPlanningProfile`。
- [ ] 没有 `ProjectCreativeProfile` 时返回通用长篇。

### 7.3 Prompt 测试

- [ ] `generate_volume_outline_preview` prompt 包含对应平台卷级策略。
- [ ] `generate_story_units_preview` prompt 包含对应平台单元故事策略。
- [ ] `generate_chapter_outline_preview` prompt 包含对应平台单章策略。
- [ ] 至少 5 种平台画像有 prompt 快照测试，不只测试番茄和起点。
- [ ] 平台策略不会要求输出额外顶层字段。

### 7.4 Planner / Validator 测试

- [ ] “按番茄节奏规划第一卷 60 章”仍生成逐章 `generate_chapter_outline_preview` 步骤。
- [ ] “按起点节奏重写第一卷卷纲”只使用卷纲工具，不拆章节。
- [ ] “按晋江向强化关系递进”不会误判为番茄或起点。
- [ ] “按知乎故事反转节奏规划短篇”可以输出 `zhihu_story_like`。
- [ ] 非法平台 key 被 PlanValidator 拦截。
- [ ] 同一 persist 链路内平台 key 冲突被拦截。

### 7.5 质量复核测试

- [ ] 平台 rubric error 后触发一次重生。
- [ ] 重生后通过则返回结果，并记录风险说明。
- [ ] 重生后仍失败则抛错，不进入 merge。
- [ ] LLM review timeout 直接抛错，不生成 fallback。

### 7.6 回归测试

- [x] `pnpm --dir apps/api test:agent`
- [x] `pnpm --dir apps/api build`
- [x] `pnpm --dir apps/web build`
- [x] `git diff --check`

如需 Web/UI 真实测试，必须按项目要求使用根目录 Docker Compose 启动程序，不使用单独前端 dev server 代替。

## 8. 验收标准

1. 项目默认 `platformTarget` 为任一合法画像时，未显式指定平台的卷纲和章节细纲默认注入该画像策略。
2. 用户显式指定另一画像时，本次请求优先使用用户指定画像，而不是项目默认平台。
3. 不同画像能在卷纲、单元故事、单章细纲和质量 rubric 中体现差异，不只支持番茄和起点。
4. 番茄向体现更早冲突、更短周期回报、更明确章末追读。
5. 起点向体现长线主线、成长阶梯、规则压力、势力格局和卷末爆点。
6. 晋江 / 红袖 / 潇湘类关系向画像体现人物关系、情绪递进、对话张力和关系状态变化。
7. 飞卢向体现高概念承诺、设定卖点早兑现、主角优势反馈和高密度外部刺激。
8. 知乎故事向体现问题驱动、信息差、短篇反转和结尾余味。
9. 平台语义判断由 LLM rubric 完成，程序不使用关键词或正则判定平台节奏。
10. 章节细纲链路仍为逐章生成，不出现 batch 工具回流。
11. `craftBrief` 缺失或不完整时直接失败，不补低质量占位。
12. 所有写入仍需要审批步骤，平台画像不会绕过 `persist_outline` 审批。

## 9. 风险与注意事项

1. 平台画像会增加 prompt token，应保持指令短而明确，避免把整套写作教程塞进每次请求。
2. 平台策略必须服务作品本身，不能覆盖用户明确设定、角色连续性、世界观硬事实和章节结构约束。
3. 平台名称容易让用户误以为是官方标准，前端和日志说明都应标注“项目内部创作画像”。
4. 如果用户要求“同时给番茄版和起点版”，应生成两个只读预览或两个独立计划，不应混入同一 `persist_outline` 写入链路。
5. 如果未来要把平台画像转成 `PacingBeat`，必须先做预览和审批，不能自动写入正式节奏节点。

## 10. 建议实施顺序

1. 先做 P0 + P1，让平台画像能稳定解析并进入上下文。
2. 再做 P2，把三层 prompt 注入跑通。
3. 接着做 P3，让平台节奏进入质量复核。
4. 然后做 P4，补 Planner 和 PlanValidator 保护。
5. 最后做 P5 前端配置。
6. P6 节奏曲线作为后续增强，不影响首版可用性。
