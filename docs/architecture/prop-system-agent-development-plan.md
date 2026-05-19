# 本书道具体系子 Agent 开发任务文档

> 状态：待实现开发计划
> 范围：主 Agent 意图识别、道具子 Agent 工具链、Story Bible / Lorebook `item` 候选生成、校验、审批写入、前端 Artifact 展示与测试回归
> 目标：让用户说“生成本书道具 / 设计本道具体系”时，主 Agent 能调度专门的道具子 Agent 生成足以支撑整本书的分层道具体系，而不是只返回少量道具名。

## 1. 背景

当前项目已经有世界观扩展和 Story Bible 资产链路。`generate_story_bible_preview` 负责生成可写入 `LorebookEntry` 的候选资产，`validate_story_bible` 负责写入前校验和 diff，`persist_story_bible` 负责用户审批后的最终写入。`LorebookEntry.entryType` 已支持 `item`，因此道具设定不需要新增独立数据表，应该复用 Story Bible / Lorebook 体系。

但“生成本书道具”不是生成 6 到 8 个孤立道具。长篇小说需要的是分层道具体系：

- 全书核心道具支撑主线、终局秘密和关键争夺。
- 卷级关键道具支撑每卷阶段目标、冲突推进和阶段性回收。
- 人物绑定道具强化角色身份、关系记忆点和成长弧线。
- 章节 / 场景道具服务动作、线索、生活质感和临场可信度。

因此本次开发目标是增加一个虚拟“道具子 Agent”能力。这里的子 Agent 不必是独立进程，而是由 taskType、intent、tool bundle、专用生成工具、专用校验工具和 planner guidance 共同表达。主 Agent 负责识别和调度，道具子 Agent 负责具体生成和校验，最终仍由主 Agent 走审批写入。

## 2. 用户目标

典型用户需求：

```text
帮我生成本书的道具。
为这本小说设计一套能支撑全书的道具体系。
按当前大纲补全关键道具、线索物、身份凭证和角色绑定物。
给第一卷生成道具，不要破坏已有设定。
```

用户真正需要的结果不是道具清单，而是可审阅、可校验、可选择写入的道具体系：

- 哪些道具是全书级，哪些是卷级，哪些只是场景级。
- 每个长期道具为什么存在，如何推动剧情，何时出现，何时回收。
- 道具不能变成万能外挂，必须有使用限制、代价和风险。
- 道具不能覆盖已确认剧情、locked facts 或已写入的设定。
- 需要进入后续写作召回的道具才写入 Lorebook。

## 3. 非目标

- 不新增独立 `Prop` 数据表；本轮复用 `LorebookEntry`。
- 不让道具子 Agent 写章节正文。
- 不让道具子 Agent 直接修改大纲、章节细纲、正文或 `Chapter.craftBrief`。
- 不绕过 `validate_story_bible` 和 `persist_story_bible`。
- 不用后端模板生成道具正文，也不在 LLM 失败时补占位道具。
- 不用关键词或正则判断“道具是否支撑主线”“角色是否长期持有”等复杂创作语义。

## 4. 总体方案

推荐链路：

```text
MainAgent
  -> PropSystemAgent
      -> inspect_project_context
      -> collect_task_context
      -> generate_prop_system_preview
      -> validate_prop_system_preview
      -> validate_story_bible
  -> MainAgent 展示候选和风险
      -> persist_story_bible（用户审批后）
```

`MainAgent` 负责调度和审批：

- 将“生成本书道具 / 道具体系 / 关键道具 / 线索物”识别为 `prop_system_design`。
- 明确范围：全书、某卷、某角色、某章节，或默认全书。
- 选择道具子 Agent 的工具包。
- 展示预览、校验报告和写入 diff。
- 用户审批后才执行写入。

`PropSystemAgent` 负责生成和校验：

- 读取项目大纲、卷纲、章节信息、角色、现有 Lorebook、memory、locked facts。
- 规划道具配额和分层结构。
- 生成 `entryType=item` 的 Story Bible 候选。
- 输出 scene-only 道具池，但不把一次性场景物件默认写入 Lorebook。
- 调用专用质量校验，失败则阻断或重试，不用程序补写。

## 5. 道具分类

道具类型按剧情功能分类，而不是只按外形分类。

| 类型 | 说明 | 是否优先进入 Lorebook |
|---|---|---|
| `plot_key` | 核心剧情道具，推动主线、终局或关键争夺。 | 是 |
| `foreshadow_clue` | 伏笔线索道具，前期埋下，后期回收或反转。 | 是 |
| `evidence_record` | 证据 / 信息载体，用来确认事实、揭露秘密。 | 是 |
| `identity_token` | 身份凭证，证明血脉、权限、阵营、契约或资格。 | 是 |
| `power_tool` | 能力 / 战斗 / 技术道具，必须有代价和限制。 | 是 |
| `access_key` | 通行 / 开启道具，打开地点、机关、权限或阶段剧情。 | 视复用程度 |
| `resource_consumable` | 资源 / 消耗品，可交易、制作、争夺或消耗。 | 视重要度 |
| `emotional_anchor` | 情感锚点，承载关系、记忆、亏欠、承诺或遗憾。 | 是 |
| `social_contract` | 契约 / 交易道具，绑定债务、承诺、利益或规则。 | 是 |
| `forbidden_risk` | 禁忌 / 危险道具，使用会带来污染、代价或追杀。 | 是 |
| `scene_prop` | 场景功能道具，服务单章动作、环境和细节。 | 通常否 |

一个道具可以有一个主类型和多个副类型。例如“断裂玉佩”可以是 `foreshadow_clue`，同时挂 `identity_token` 和 `emotional_anchor`。

## 6. 数量策略

默认数量不应固定为少量道具，而应根据作品规模和范围生成分层配额。

| 范围 | 推荐生成量 | 推荐进入 Lorebook 数量 |
|---|---:|---:|
| 全书短中篇 | 15-30 个 | 8-15 个 |
| 全书 50-100 章 | 30-60 个 | 15-25 个 |
| 全书 100-200 章 | 60-120 个 | 25-50 个，分批写入 |
| 单卷 | 8-15 个 | 5-8 个 |
| 单角色 | 2-5 个 | 1-3 个 |
| 单章节 | 3-6 个 | 0-2 个 |

默认“生成本书道具”时：

- 先生成道具体系规划和 30-50 个候选槽位。
- 只把长期有效、会复用、会影响后续写作召回的 15-25 个作为 Story Bible 候选。
- 其余作为 `sceneOnlyCandidates` 或 `chapterPropGuidelines`，供后续章节生成参考，不直接写入硬设定。

## 7. 输出契约

### 7.1 `generate_prop_system_preview`

输入建议：

```ts
interface GeneratePropSystemPreviewInput {
  context?: Record<string, unknown>;
  instruction?: string;
  scope?: 'book' | 'volume' | 'character' | 'chapter';
  volumeNo?: number;
  chapterNo?: number;
  characterName?: string;
  focus?: string[];
  targetTotalCount?: number;
  maxStoryBibleCandidates?: number;
}
```

输出建议：

```ts
interface PropSystemPreviewOutput {
  propSystem: {
    scope: 'book' | 'volume' | 'character' | 'chapter';
    allocationRationale: string;
    bookLevelProps: PropPlanItem[];
    volumeLevelProps: PropPlanItem[];
    characterBoundProps: PropPlanItem[];
    chapterPropGuidelines: PropGuideline[];
  };
  storyBiblePreview: StoryBiblePreviewOutput;
  sceneOnlyCandidates: PropPlanItem[];
  assumptions: string[];
  risks: string[];
  writePlan: {
    mode: 'preview_only';
    target: 'LorebookEntry';
    sourceKind: 'planned_story_bible_asset';
    requiresValidation: true;
    requiresApprovalBeforePersist: true;
  };
}

interface PropPlanItem {
  title: string;
  propCategory: string;
  secondaryRoles: string[];
  narrativeLevel: 'book' | 'volume' | 'character' | 'chapter' | 'scene';
  summary: string;
  ownerOrFaction?: string;
  firstAppearanceSuggestion?: string;
  payoffPlan?: string;
  constraints: string[];
  riskNotes: string[];
  shouldPersistToStoryBible: boolean;
}
```

`storyBiblePreview.candidates[]` 必须兼容现有 `StoryBiblePreviewOutput`，且进入写入链路的道具必须满足：

```ts
entryType: 'item'
metadata: {
  sourceKind: 'planned_story_bible_asset';
  propSystem: {
    propCategory: string;
    secondaryRoles: string[];
    narrativeLevel: 'book' | 'volume' | 'character' | 'chapter';
    ownerOrFaction?: string;
    firstAppearanceSuggestion?: string;
    payoffPlan?: string;
    constraints: string[];
    riskNotes: string[];
  };
}
```

### 7.2 道具候选必填内容

每个进入 Story Bible 的道具候选必须包含：

- `title`：道具名。
- `entryType=item`：固定为道具类型。
- `summary`：一句话说明道具是什么和为什么重要。
- `content`：完整设定正文，不能是模板骨架。
- `propCategory`：主功能类型。
- `secondaryRoles`：副功能类型。
- `narrativeLevel`：全书、卷、人物或章节级。
- `ownerOrFaction`：归属角色、势力或“未知 / 待揭示”。
- `firstAppearanceSuggestion`：首次出现建议，不得伪装成已发生事实。
- `payoffPlan`：后续回收或升级方式。
- `constraints`：使用限制、代价、禁忌或边界。
- `impactAnalysis`：对已有剧情和后续写作的影响。
- `lockedFactHandling`：如何不覆盖 locked facts。
- `triggerKeywords`：道具名、别名和召回关键词。

## 8. 质量与失败策略

必须失败或阻断的情况：

- LLM 调用失败、超时或 JSON 结构解析失败。
- `storyBiblePreview.candidates` 为空，但当前范围需要写入候选。
- 进入 Story Bible 的候选不是 `entryType=item`。
- 候选缺少标题、完整内容、主类型、剧情功能、限制、回收方式或 `lockedFactHandling`。
- 全书范围生成数量明显不足，例如没有全书核心道具或没有卷级道具规划。
- 将计划中的道具描述成已经在正文发生，且上下文没有证据。
- 道具覆盖已有 locked facts 或更新 locked LorebookEntry。
- `validate_prop_system_preview` 的 LLM rubric 判定不可直接进入审批。

允许的保守处理：

- tags、triggerKeywords 可以从标题、别名、类型中去重整理。
- scene-only 候选可以不写入 Lorebook，只作为预览展示。
- 已有同名且非 locked 的 LorebookEntry 可以由 `validate_story_bible` 生成 update diff，但必须由用户审批。

禁止的 fallback：

- 后端自动补写道具正文。
- 后端自动补写剧情功能、限制、代价、回收计划。
- 后端用模板生成“神秘道具 1 / 道具 2”进入审批。
- 后端用关键词判断某道具是否“支撑主线”，并据此直接通过或拒绝。

## 9. 分阶段开发计划

### P0：路由和工具包边界

目标：让主 Agent 能把“生成本书道具”路由到道具子 Agent 工具包。

任务：

- [ ] 在 planner task type 白名单中增加 `prop_system_design`。
- [ ] 在 root supervisor 中将“道具、关键道具、线索物、物证、信物、装备、法器、遗物”等目标路由为 `worldbuilding:prop_system_design`。
- [ ] 新增 `worldbuilding.prop_system` tool bundle。
- [ ] tool bundle 严格工具列表包含：
  - `inspect_project_context`
  - `collect_task_context`
  - `generate_prop_system_preview`
  - `validate_prop_system_preview`
  - `validate_story_bible`
  - `persist_story_bible`
- [ ] tool bundle 禁止正文写作、章节重写、章节润色、大纲持久化等工具。
- [ ] PlanValidator 增加边界：`prop_system_design` 如果包含 `persist_story_bible`，必须先经过 `validate_prop_system_preview` 和 `validate_story_bible`，且 `persist_story_bible.requiresApproval=true`。

验收：

- 用户说“生成本书道具”时，计划使用 `worldbuilding.prop_system`。
- 计划不会包含 `write_chapter`、`rewrite_chapter`、`polish_chapter`、`persist_outline`。
- 写入步骤一定等待审批。

### P1：生成工具 `generate_prop_system_preview`

目标：生成分层道具体系预览，并把长期道具转换为 `entryType=item` 的 Story Bible 候选。

任务：

- [ ] 新增 `apps/api/src/modules/agent-tools/tools/generate-prop-system-preview.tool.ts`。
- [ ] 输出 `propSystem`、`storyBiblePreview`、`sceneOnlyCandidates`、`assumptions`、`risks`、`writePlan`。
- [ ] LLM prompt 明确生成“道具体系”，而不是少量道具名。
- [ ] 根据 scope 控制默认数量：全书、单卷、单角色、单章节。
- [ ] 全书范围必须包含全书核心道具、卷级关键道具、人物绑定道具和章节道具策略。
- [ ] 所有 `storyBiblePreview.candidates[]` 必须为 `entryType=item`。
- [ ] 候选 `metadata.sourceKind` 必须为 `planned_story_bible_asset`。
- [ ] 候选 `sourceTrace.originTool` 使用 `generate_prop_system_preview`。
- [ ] LLM 失败、候选为空、关键字段缺失时直接抛错。

验收：

- mock LLM 返回完整结构时，输出可交给 `validate_story_bible`。
- mock LLM 返回非 item 候选时抛错。
- mock LLM 返回少量空洞候选时抛错。
- 全书范围没有全书核心道具时抛错或返回不可审批结果。

### P2：专用校验工具 `validate_prop_system_preview`

目标：在通用 Story Bible 校验前，先检查道具体系是否能支撑当前范围。

任务：

- [ ] 新增 `apps/api/src/modules/agent-tools/tools/validate-prop-system-preview.tool.ts`。
- [ ] 确定性结构校验：
  - `propSystem.scope` 合法。
  - 全书范围有 book / volume / character / chapter 四层规划。
  - `storyBiblePreview.candidates` 均为 `entryType=item`。
  - 每个 Story Bible 候选有 title、summary、content、propCategory、constraints、impactAnalysis、lockedFactHandling。
  - `writePlan.requiresApprovalBeforePersist=true`。
- [ ] LLM rubric 校验：
  - 道具数量和分布是否足以支撑用户指定范围。
  - 核心道具是否与主线、卷目标、角色关系有明确功能。
  - 限制和代价是否能防止道具成为万能解法。
  - 伏笔 / 线索道具是否有回收计划。
  - scene-only 候选是否没有被误写入硬设定。
- [ ] 输出 `valid/issues/acceptedCandidateIds/rejectedCandidateIds/coverageSummary/writeGate`。
- [ ] rubric 不通过时阻断后续 `validate_story_bible` 或要求重生成。

验收：

- 结构缺字段直接 error。
- 复杂创作质量由 LLM rubric 返回结构化结论，不用程序关键词判断。
- 通过专用校验后，才允许进入 `validate_story_bible`。

### P3：Story Bible 写入复用

目标：不新增道具表，写入仍走 Story Bible 审批链路。

任务：

- [ ] `validate_story_bible` 兼容 `originTool=generate_prop_system_preview` 的 `sourceTrace`。
- [ ] `persist_story_bible` 允许已通过校验的 prop candidates 写入。
- [ ] 写入 `LorebookEntry` 字段：
  - `entryType=item`
  - `sourceType=agent_story_bible`
  - `metadata.sourceKind=planned_story_bible_asset`
  - `metadata.propSystem` 保留结构化道具信息
- [ ] 写入后清理项目召回缓存。

验收：

- 只写入用户审批和校验通过的 candidates。
- 未选择的候选记录为 skipped，不静默写入。
- locked 或非法更新被阻断。

### P4：前端 Artifact 展示

目标：用户能看懂本书道具体系，而不是只看到底层 JSON。

任务：

- [ ] 新增或扩展 Artifact 类型：
  - `prop_system_preview`
  - `prop_system_validation_report`
  - `story_bible_preview`
  - `story_bible_validation_report`
  - `story_bible_persist_result`
- [ ] `prop_system_preview` 展示：
  - 总体配额和生成范围。
  - 全书核心道具。
  - 卷级道具。
  - 人物绑定道具。
  - scene-only 道具池。
  - 可写入 Story Bible 的候选列表。
- [ ] 支持用户按候选勾选写入。
- [ ] 写入确认文案明确：只写入勾选且校验通过的长期道具，scene-only 不写入硬设定。

验收：

- 用户能区分“长期道具”和“场景道具”。
- 用户能看到每个道具的剧情功能、限制、回收计划和风险。
- 审批时不会误以为所有 scene-only 道具都会写库。

### P5：测试与 Eval

目标：保证道具子 Agent 不退化为模板列表，不绕过审批。

API 测试：

- [ ] Tool registry 包含 `generate_prop_system_preview` 和 `validate_prop_system_preview`。
- [ ] `prop_system_design` tool bundle 只允许道具链路工具。
- [ ] PlanValidator 阻断缺少 `validate_prop_system_preview` 的写入计划。
- [ ] PlanValidator 阻断无审批的 `persist_story_bible`。
- [ ] `generate_prop_system_preview` 在 LLM 失败时直接抛错。
- [ ] `generate_prop_system_preview` 对非 item 候选直接抛错。
- [ ] `validate_prop_system_preview` 对数量不足、层级缺失、字段缺失返回 invalid。
- [ ] `persist_story_bible` 只写入 accepted 且 selected 的候选。

Planner Eval：

- [ ] “生成本书道具”应命中 `prop_system_design`。
- [ ] “给第一卷生成关键道具”应带 `scope=volume` 或 `volumeNo`。
- [ ] “给男主设计一个信物”应收敛为角色或单个道具范围。
- [ ] “写一章里出现某道具”不应误入道具体系写入链路，应交由写作 / 章节链路。

前端测试：

- [ ] Artifact 展示道具体系分层。
- [ ] 勾选写入只传 selected candidates。
- [ ] scene-only 候选不会进入写入选择默认集。

推荐验证命令：

```bash
pnpm --dir apps/api run test:agent
pnpm --dir apps/api run eval:agent
pnpm --dir apps/web run build
```

## 10. 手工验收用例

### 用例 1：生成本书道具体系

输入：

```text
帮我生成本书的道具体系，要能支撑全书，不要只给几个道具。
```

预期：

- 计划 taskType 为 `prop_system_design`。
- 调用 `generate_prop_system_preview`。
- 输出全书核心道具、卷级道具、人物绑定道具和章节道具策略。
- Story Bible 候选数量不少于合理默认值。
- 写入步骤等待审批。

### 用例 2：生成单卷关键道具

输入：

```text
帮我给第一卷生成关键道具和线索物。
```

预期：

- scope 为 `volume`，volumeNo 为 1。
- 生成 8-15 个卷级道具规划。
- 5-8 个可进入 Story Bible。
- 不生成全书 100 个级别的大清单。

### 用例 3：生成角色绑定道具

输入：

```text
给男主设计几个能贯穿前中期的随身道具。
```

预期：

- 优先 resolve character 或在低置信度时澄清候选。
- 输出人物绑定道具。
- 每个道具有情感、身份、能力或伏笔功能。
- 不直接修改角色表。

### 用例 4：只要章节临时道具

输入：

```text
第 12 章需要几个场景道具，让动作更真实。
```

预期：

- 可以生成 scene-only 候选。
- 默认不写入 Lorebook。
- 如果有长期线索物，才作为 Story Bible 候选进入审批。

## 11. 风险与边界

- 道具数量过大时，必须分批生成；不要一次把 100 个候选全部塞进单次 LLM。
- scene-only 道具不应污染硬设定，否则后续召回会把临时物件误当长期事实。
- 全书级道具不应过多，否则主线焦点会被稀释。
- `power_tool` 必须有代价和限制，否则容易破坏冲突。
- `foreshadow_clue` 必须有回收计划，否则只会制造悬而未决的噪音。
- 复杂创作判断必须走 LLM rubric，后端只校验结构事实和引用合法性。

## 12. 完成定义

本专题完成后必须满足：

1. 用户说“生成本书道具”时，主 Agent 会进入 `prop_system_design`，而不是普通世界观扩展或章节写作。
2. 道具子 Agent 输出的是分层道具体系，不是少量道具名。
3. 长期道具以 `entryType=item` 的 Story Bible 候选形式进入预览。
4. scene-only 道具只作为预览或章节建议，不默认写入 Lorebook。
5. 专用校验会检查道具体系结构和 LLM rubric 质量。
6. 通用 `validate_story_bible` 和审批后的 `persist_story_bible` 仍是唯一写入链路。
7. LLM 失败、字段缺失、数量不足、非 item 候选、locked fact 冲突都会失败或阻断，不生成占位内容。
8. API 测试、Planner Eval 和前端 build 通过。
