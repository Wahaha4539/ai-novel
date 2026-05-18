# 剧情机制库设计文档

> 状态：设计文档
> 最后更新：2026-05-18
> 范围：全局内置剧情机制 seed、逐章章节细纲生成、Agent 计划资产召回、前端只读素材浏览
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

剧情机制库第一阶段不写入 `ChapterPattern`，而是把 `docs/seed-data/plot-mechanism-library-seed.md` 作为全局内置参考库。它不属于某个项目，不需要导入或启用；任意项目在生成章节细纲或 `Chapter.craftBrief` 前，都可以读取同一批只读机制作为 LLM 参考。

`PlotMechanismsService` 位于 `apps/api/src/modules/plot-mechanisms/plot-mechanisms.service.ts`，负责解析全局 seed 文档、按结构字段和分类白名单做确定性校验、输出轻量概况或详情候选。它只验证调用项目是否存在，不用 `projectId` 过滤机制内容，也不写库、不清缓存。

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

第一版不新增数据库表，不复用项目级 `ChapterPattern` 做剧情机制存储。机制数据来自全局内置 seed 文档，运行时规范化为以下只读结构。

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
    sourceKind: 'built_in_seed';
    sourceNotes?: string[];
    qualityRules: string[];
  };
  sourceTrace: {
    sourceType: 'built_in_seed';
    sourceId: string;
    scope: 'global';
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
  -> select_plot_mechanisms 先让 LLM 选择机制分类
  -> 读取所选分类下的全局内置机制轻量概况
  -> LLM 从概况中选择 1-3 个机制 ID
  -> generate_chapter_outline_preview
  -> LLM 在单章内选择 1-3 个机制并改写到 outline / craftBrief
  -> LLM rubric 审查章节是否真正可写正文
  -> merge_chapter_outline_previews 做确定性结构校验
  -> persist_outline 经审批写入
```

第一版已经新增 `select_plot_mechanisms` 工具。它避免后端伪装成语义筛选器：后端只按分类白名单、数量上限和 ID 存在性筛选；“应该选哪类、哪几个机制最贴合当前章”由 LLM 在两步选择中完成。后续生成工具只收到被选中机制的详情，不接收全量库；如果上游没有显式传入 `plotMechanismCandidates`，`generate_chapter_outline_preview` 会按空候选继续生成，不会自动从后端塞入默认机制。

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
   - 候选机制必须来自全局内置 seed，`sourceTrace.sourceType=built_in_seed` 且 `scope=global`。
   - `patternType` 必须在白名单内。
   - `structure`、`pacingAdvice`、`emotionalAdvice`、`conflictAdvice` 必须是对象。
   - 每次传入生成上下文的机制数量必须有上限。
   - 如果未来写入 `plotMechanismRefs`，引用 ID 必须存在于全局内置库或未来明确设计的共享机制模型中。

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

第一版前端应把剧情机制库展示为全局只读参考库，而不是项目内可编辑素材。分类约定：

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

专用 UI 目标：

- 分类 tabs：搞笑、梗、恐怖、悬疑、燃、爽点、虐、甜、权谋等。
- 筛选：章节位置、情绪强度、冲突类型、适用人物关系、风险标签。
- 卡片预览：premise、trigger、escalation、turn、payoff、avoid。
- “试配当前章”：只读模拟，不写库，展示候选机制为什么适合当前章。

## 10. 全局共享与项目上下文

种子库是全局共享参考，不导入到项目，也不产生 `draft/active/archived` 生命周期。`projectId` 只用于确认调用发生在哪个项目上下文里，方便后续读取章节、角色和卷纲；机制内容本身对所有项目一致。

如果未来确实需要用户维护自定义机制，应单独设计共享 `PlotMechanism` 模型或显式项目覆盖策略，而不是把内置库复制进每个项目。第一阶段先保持内置库只读，减少“项目私有素材”和“通用剧情参考”混淆。

## 11. 风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| 剧情机制被当模板硬塞 | 章节像拼贴，人物动机变弱 | Prompt 强调“改写成当前故事因果”，LLM rubric 检查是否服务本章目标 |
| 候选卡太多 | 上下文膨胀，LLM 注意力分散 | 每章最多传 8-12 张候选，最终使用 1-3 张 |
| 搞笑/梗破坏严肃基调 | 恐怖、悬疑、燃点被稀释 | `emotionalAdvice.tonalRisk` 和 LLM 质量审查 |
| 程序误判复杂语义 | 错挡好剧情或放过水纲 | 后端只做结构校验，语义交给 LLM rubric |
| 种子库过泛 | 每章仍然“套路感”强 | 先让 LLM 按章节目标选择分类和 ID，再把机制改写进角色关系、章节目标和不可逆后果 |

## 12. 网络素材来源

- [Plot device](https://en.wikipedia.org/wiki/Plot_device)：用于确认剧情装置应推动叙事，不应只是装饰。
- [Red herring](https://en.wikipedia.org/wiki/Red_herring)：用于悬疑误导机制的基础定义。
- [Suspense](https://en.wikipedia.org/wiki/Suspense)：用于悬念、期待和信息延迟的设计原则。
- [Horror fiction](https://en.wikipedia.org/wiki/Horror_fiction)：用于恐怖类型的恐惧、惊骇和未知威胁设计。
- [Rule of three (writing)](https://en.wikipedia.org/wiki/Rule_of_three_(writing))：用于喜剧和节奏递进机制。
- [Running gag](https://en.wikipedia.org/wiki/Running_gag)：用于梗、回调和重复变奏机制。
- [Internet meme](https://en.wikipedia.org/wiki/Internet_meme)：用于梗的传播、变体和文化识别风险。
- [Hero's journey](https://en.wikipedia.org/wiki/Hero%27s_journey)：用于燃点、试炼、回归和承诺兑现类机制。
