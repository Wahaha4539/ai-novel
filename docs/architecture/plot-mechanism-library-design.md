# 剧情机制库设计文档

> 状态：设计文档
> 最后更新：2026-05-17
> 范围：`ChapterPattern`、`PacingBeat`、`SceneCard`、逐章章节细纲生成、Agent 计划资产召回、前端素材维护
> 非目标：本设计不把剧情机制当作正文模板，不新增低质量 fallback，不改变当前逐章生成章节细纲的主链路。

## 1. 背景

当前“剧情太水”的根因通常不是缺少事件，而是事件没有承担明确的戏剧功能。一个章节如果只是“遇到情况、说几句话、得到线索、下章继续”，读者会感觉有内容但没有推进。

剧情机制库要解决的是：在生成章节细纲和 `Chapter.craftBrief` 时，为 LLM 提供一组可选择、可改写、可检查的戏剧发动机。每个机制都必须说明它适合什么局面、如何制造阻力、怎样升级、最后带来什么不可逆变化。

## 2. 网络素材归纳原则

网络写作资料里反复出现几个共通点，本设计只吸收方法论，不复制具体桥段：

- plot device 的价值在于推动故事，而不是装饰场景；如果机制不能改变信息、关系、资源、危险等级或人物认知，就不应进入生成链路。
- 喜剧机制依赖 setup、misdirection、callback、escalation 和 payoff；单个段子不能破坏人物智商和故事状态。
- 悬疑机制要坚持公平线索、误导、延迟解释和可回看逻辑；不能靠作者藏关键信息硬制造反转。
- 恐怖机制要控制未知、限制行动、污染熟悉事物，并让恐惧带来后续行动压力。
- 燃点和爽点要依赖目标、阻力、代价、承诺兑现和局势翻转；不能只靠口号或敌人降智。

参考资料见文末“网络素材来源”。

## 3. 与现有代码的关系

`ChapterPattern` 是当前项目已有的章节模式模型，定义在 `apps/api/prisma/schema.prisma`。它负责存储“章节结构模板”和“适用场景”等计划资产；剧情机制库可以先复用这个模型，用 `patternType` 表示机制类别，用 `structure`、`pacingAdvice`、`emotionalAdvice`、`conflictAdvice` 承载机制卡字段。

`ChapterPatternPanel` 是当前前端维护章节模式的页面，位于 `apps/web/components/ChapterPatternPanel.tsx`。它已经支持创建、编辑、筛选、归档和删除 `ChapterPattern`，因此第一版剧情机制库可以不新增 UI 页面，先通过这个面板维护素材。

`GenerateChapterOutlinePreviewTool` 位于 `apps/api/src/modules/agent-tools/tools/chapter-outline-preview-tools.tool.ts`，负责逐章生成章节细纲和 `Chapter.craftBrief`。剧情机制库最重要的接入点就是这里：每次只给当前章提供少量候选机制，让 LLM 在单章范围内改写，不把整卷机制一次性塞进上下文。

`GuidedService` 和 `GenerateGuidedStepPreviewTool` 已经会把 `ChapterPattern`、`PacingBeat`、`SceneCard` 作为只读计划资产注入 guided chapter 上下文。这个能力说明现有系统已经有“计划资产增强细纲”的方向，剧情机制库应沿用这条路。

## 4. 设计目标

1. 剧情机制是“可改写机制”，不是“可直接写入正文的剧情模板”。
2. 每个机制必须包含使用条件、结构推进、兑现方式和禁用规则。
3. 章节细纲生成时，每章最多选择 1-3 个机制，避免拼贴。
4. LLM 负责语义选择和改写，后端只校验结构字段、ID 引用和数量限制。
5. 生成失败、机制引用不合法、`craftBrief` 缺字段或质量审查失败时直接失败，不用程序补写剧情。
6. 保持当前逐章生成链路：`generate_chapter_outline_preview` -> `merge_chapter_outline_previews` -> `persist_outline`。

## 5. 第一版数据契约

第一版不新增数据库表，复用 `ChapterPattern`。

```ts
type PlotMechanismCardV1 = {
  patternType:
    | 'plot_funny'
    | 'plot_meme'
    | 'plot_horror'
    | 'plot_mystery'
    | 'plot_burning'
    | 'plot_satisfying'
    | 'plot_romance'
    | 'plot_angst'
    | 'plot_power'
    | 'plot_adventure';
  name: string;
  applicableScenes: string[];
  structure: {
    premise: string;
    trigger: string;
    escalation: string;
    turn: string;
    payoff: string;
    requiredChange: string;
  };
  pacingAdvice: {
    intensity: 1 | 2 | 3 | 4 | 5;
    bestPosition: string[];
    cooldownAfter?: string;
  };
  emotionalAdvice: {
    targetMood: string[];
    readerExpectation: string;
    tonalRisk: string;
  };
  conflictAdvice: {
    pressureSource: string;
    mustNotSolveBy: string[];
    avoid: string[];
  };
  metadata: {
    tags: string[];
    sourceKind: 'manual_seed' | 'imported_reference' | 'project_custom';
    sourceNotes?: string[];
    qualityRules: string[];
  };
};
```

字段含义：

- `patternType` 负责分类检索。当前种子类别是搞笑、梗、恐怖、悬疑、燃、爽点、甜/暧昧、虐/刀、权谋、冒险/探索。
- `structure` 负责让机制有完整戏剧链条，避免只存“一个点子”。
- `pacingAdvice` 负责控制它适合章节开头、中段、结尾还是高潮段。
- `emotionalAdvice` 负责告诉 LLM 读者应感到什么，以及使用不当会破坏什么。
- `conflictAdvice` 负责保证机制产生阻力和后果，而不是变成装饰。
- `metadata.qualityRules` 负责给 LLM 质量审查 rubric 使用，不做程序关键词判定。

## 6. 机制选择流程

推荐流程：

```text
inspect_project_context
  -> 读取项目、卷、章节、角色、关系和设定
  -> select_plot_mechanisms 或上下文加载器读取候选机制
  -> generate_chapter_outline_preview
  -> LLM 在单章内选择 1-3 个机制并改写到 outline / craftBrief
  -> LLM rubric 审查章节是否真正可写正文
  -> merge_chapter_outline_previews 做确定性结构校验
  -> persist_outline 经审批写入
```

第一版可以先不新增 `select_plot_mechanisms` 工具，而是在 `inspect_project_context` 或 `generate_chapter_outline_preview` 内部读取 active `ChapterPattern`，按 `patternType`、`applicableScenes`、项目类型和章节目标裁剪成 8-12 张候选卡。后续再抽成独立工具，方便 Agent 产物展示和测试。

## 7. LLM 选择原则

Prompt 中不要说“随机使用剧情库”。应该要求 LLM 返回内部选择理由，并把结果落入现有字段：

```text
请从候选剧情机制中选择 1-3 个适合当前章目标的机制。
选择标准：
- 必须服务本章 objective、conflict、hook 或 craftBrief。
- 必须带来信息、关系、资源、风险、地位、认知或世界规则变化之一。
- 不得为了使用机制牺牲人物一致性。
- 不得把机制原文复制进正文式段落。
- 如果没有合适机制，可以不使用，并在 risks 中说明。
```

为了不破坏当前严格 `craftBrief` schema，第一版不强制新增 `selectedPlotMechanisms` 字段。机制的影响应体现在 `outline`、`actionBeats`、`sceneBeats`、`concreteClues`、`characterShift`、`irreversibleConsequence`、`handoffToNextChapter` 等现有字段中。

第二版可以考虑给 `Chapter.craftBrief` 增加 `plotMechanismRefs`，但这需要同步更新 JSON schema、normalizer、merge 校验、Artifact 展示和测试。

## 8. 质量门禁

剧情机制库不能成为低质量 fallback。门禁分两层：

1. 后端确定性校验：
   - 候选机制必须是 active。
   - `patternType` 必须在白名单内。
   - `structure`、`pacingAdvice`、`emotionalAdvice`、`conflictAdvice` 必须是对象。
   - 每次传入生成上下文的机制数量必须有上限。
   - 如果未来写入 `plotMechanismRefs`，引用 ID 必须存在且属于当前项目。

2. LLM 语义审查：
   - 机制是否真正服务章节目标。
   - 机制是否产生不可逆变化。
   - 搞笑是否破坏当前基调。
   - 恐怖是否只堆氛围不推进。
   - 悬疑是否靠不公平隐藏信息。
   - 燃点是否靠口号或敌人降智。
   - 梗是否过时、突兀或出戏。

语义门禁必须由 LLM rubric 返回结构化 `valid/issues`，不能用程序关键词或正则黑名单替代。

## 9. 前端体验

第一版复用“章节模式”页面，导入时用这些约定：

- `patternType=plot_funny`：搞笑机制。
- `patternType=plot_meme`：梗/回调/元叙事机制。
- `patternType=plot_horror`：恐怖机制。
- `patternType=plot_mystery`：悬疑机制。
- `patternType=plot_burning`：燃点机制。
- `patternType=plot_satisfying`：爽点机制。
- `patternType=plot_romance`：甜/暧昧机制。
- `patternType=plot_angst`：虐/刀机制。
- `patternType=plot_power`：权谋/博弈机制。
- `patternType=plot_adventure`：冒险/探索机制。

第二版再新增“剧情机制库”专用 UI：

- 分类 tabs：搞笑、梗、恐怖、悬疑、燃、爽点、虐、甜、权谋等。
- 筛选：章节位置、情绪强度、冲突类型、适用人物关系、风险标签。
- 卡片预览：premise、trigger、escalation、turn、payoff、avoid。
- “试配当前章”：只读模拟，不写库，展示候选机制为什么适合当前章。

## 10. 导入与项目级定制

种子库应该作为全局参考，不应自动污染项目。推荐导入策略：

1. 管理员导入全局种子到项目时，所有卡默认 `status=draft`。
2. 用户人工挑选或批量启用后改为 `active`。
3. 项目定制机制使用 `metadata.sourceKind=project_custom`。
4. LLM 生成章节时只读取 `active`，并控制每类数量。

## 11. 风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| 剧情机制被当模板硬塞 | 章节像拼贴，人物动机变弱 | Prompt 强调“改写成当前故事因果”，LLM rubric 检查是否服务本章目标 |
| 候选卡太多 | 上下文膨胀，LLM 注意力分散 | 每章最多传 8-12 张候选，最终使用 1-3 张 |
| 搞笑/梗破坏严肃基调 | 恐怖、悬疑、燃点被稀释 | `emotionalAdvice.tonalRisk` 和 LLM 质量审查 |
| 程序误判复杂语义 | 错挡好剧情或放过水纲 | 后端只做结构校验，语义交给 LLM rubric |
| 种子库过泛 | 每章仍然“套路感”强 | 项目级定制、角色关系绑定、章节目标绑定 |

## 12. 网络素材来源

- [Plot device](https://en.wikipedia.org/wiki/Plot_device)：用于确认剧情装置应推动叙事，不应只是装饰。
- [Red herring](https://en.wikipedia.org/wiki/Red_herring)：用于悬疑误导机制的基础定义。
- [Suspense](https://en.wikipedia.org/wiki/Suspense)：用于悬念、期待和信息延迟的设计原则。
- [Horror fiction](https://en.wikipedia.org/wiki/Horror_fiction)：用于恐怖类型的恐惧、惊骇和未知威胁设计。
- [Rule of three (writing)](https://en.wikipedia.org/wiki/Rule_of_three_(writing))：用于喜剧和节奏递进机制。
- [Running gag](https://en.wikipedia.org/wiki/Running_gag)：用于梗、回调和重复变奏机制。
- [Internet meme](https://en.wikipedia.org/wiki/Internet_meme)：用于梗的传播、变体和文化识别风险。
- [Hero's journey](https://en.wikipedia.org/wiki/Hero%27s_journey)：用于燃点、试炼、回归和承诺兑现类机制。
