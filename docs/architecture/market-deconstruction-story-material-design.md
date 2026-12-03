# 市场拆文与故事素材生产线设计

> 状态：设计文档  
> 最后更新：2026-05-22  
> 范围：市场观察、竞品书单、拆文摘要、故事素材库、剧情单元、情节点树、正文生成上下文增强  
> 非目标：不做侵权正文采集，不自动爬取第三方站点，不把竞品桥段直接改名写入正文，不改变当前章节细纲逐章生成主链路。

## 1. 背景

当前项目已经具备章节生成、结构化细纲、执行卡、场景卡、时间线、人物状态、记忆召回和 Agent 审批链路。问题不在于“能不能让 AI 写一章”，而在于上游素材是否足够扎实。

AI 写小说要稳定产出，关键不是继续收集正文 prompt，而是先生产一批可复用的故事资产：

1. 看当前平台和细分题材的市场信号。
2. 选择同方向竞品。
3. 把竞品抽象成设定配方、人物配方、金手指结构、剧情单元、节奏模式。
4. 用多本竞品的抽象素材重排出自己的全书结构。
5. 将每个章节拆成足够密的情节点。
6. 正文生成只执行情节点和状态变化，不让模型靠闲笔、空镜、修辞填字数。

本设计把这条链路工程化为“市场拆文与故事素材生产线”。它不是替代现有 `generate_chapter_outline_preview -> merge_chapter_outline_previews -> persist_outline` 章节细纲链路，而是在该链路上游和 prompt 上下文侧增加更高质量的素材来源。

## 2. 与现有项目的关系

`ProjectCreativeProfile` 是项目创作定位模型，负责记录平台、读者、卖点和章节字数等商业目标。市场观察结果最终应能反哺这里，而不是只停留在聊天记录里。

`Volume.narrativePlan` 是卷级叙事计划，负责承载主线阶段、storyUnitPlan、角色计划和卷内节奏。由竞品拆文得到的剧情单元，最终应被改写进这里的主线段和单元故事。

`Chapter.craftBrief` 是章节执行卡，负责告诉正文生成链路本章要执行什么。它已经包含 `storyUnit`、`actionBeats`、`sceneBeats`、`concreteClues`、`continuityState` 等字段，是承接“情节点树”的最佳位置。

`SceneCard` 是场景计划资产，负责把章节中的具体场面拆成地点、参与者、目的、冲突、关键信息和结果。它适合承接更细的场景级素材，但不应替代章节级 `craftBrief`。

`RetrievalPlannerService` 和 `PromptBuilderService` 负责为正文生成组装上下文。后续要让它们按结构化参与者、地点、物品和剧情单元，只召回本章需要的最小状态包，而不是把全项目资料都塞进 prompt。

`PlotMechanismsService` 目前提供全局只读剧情机制 seed。它解决的是“有什么戏剧机制可用”，而市场拆文素材库解决的是“某个细分题材最近常见的设定组合、剧情单元和节奏结构是什么”。两者互补，不应混成同一张表。

## 3. 设计原则

1. 存抽象，不存竞品正文。
   系统只沉淀用户有权提供的市场笔记、结构化拆解和抽象后的故事素材；不把第三方小说正文作为可复用资产保存或改写。

2. 竞品只做参考，不做模板套壳。
   拆文产物必须从具体桥段上升为设定功能、剧情功能、状态变化和节奏结构。正文生成不得复制竞品人物、桥段、台词或独特表达。

3. LLM 做语义拆解，后端做结构校验。
   “这个剧情单元属于爽点还是悬疑”“这个桥段能不能改写到当前题材”这类判断交给 LLM rubric 返回结构化结论；后端只校验 JSON 类型、字段完整性、引用存在性、数量范围、审批状态和 sourceTrace。

4. 不用低质量 fallback 补剧情。
   拆文、剧情单元生成、情节点树生成如果 LLM 失败、数量不足、字段缺失或质量审查不通过，应直接失败并要求重试或补上下文，不用确定性模板补齐。

5. 保持章节细纲逐章链路。
   本设计不把章节细纲主链路改回批次生成。故事素材可以作为上游候选或上下文输入，但章节细纲仍按现有逐章生成、合并、审批写入。

6. 所有写入都必须可追踪。
   市场信号、竞品记录、拆文结果、故事素材、情节点树和最终写入章节的关联，都必须带 `sourceTrace`，让用户知道素材来自哪次拆解和哪次审批。

## 4. 核心术语

### 4.1 市场信号

平台、题材、热度、字数范围、标签、榜单位置、读者预期等外部观察结果。首版只支持用户手工录入或导入整理好的笔记，不自动爬取第三方平台。

### 4.2 竞品书单

用户选择的一组同方向作品。系统只保存书名、平台、题材标签、字数区间、用户笔记和公开元信息，不保存未经授权的完整正文。

### 4.3 拆文笔记

用户自己整理的读书笔记、分章摘要、设定归纳、节奏观察和剧情结构记录。它是素材生成的输入，不直接进入正文生成。

### 4.4 故事素材

从拆文笔记中抽象出来的可复用创作资产，例如：

- 设定配方：末世避难所 + 交易规则 + 生存资源限制。
- 人物配方：冷脸队长 + 伪装柔弱主角 + 利益同盟转信任。
- 金手指结构：能力触发条件、代价、升级节奏、反制方式。
- 剧情单元：1-3 万字的独立小故事结构。
- 节奏模式：开局钩子、三章小回报、十章阶段回收。

故事素材是抽象结构，不是正文桥段。

### 4.5 剧情单元

可覆盖多章的小故事模块。它应包含进入状态、局部目标、阻力来源、升级链、转折点、回收结果和状态变化。一个剧情单元通常对应 3-8 章，也可以对应用户所说的 1-3 万字剧情素材。

### 4.6 情节点树

从剧情单元进一步拆出的可执行节点树。推荐层级是：

```text
剧情单元
  -> 章节
  -> 场景段 sceneBeats
  -> 情节点 microBeats
  -> 正文段落执行目标
```

每个情节点至少要说明人物、动作、对象、阻力、结果和状态变化。它的作用是让正文模型没有空间写闲笔。

### 4.7 最小状态包

正文生成某一章、某一场或某个情节点时实际需要的状态集合。它由结构化参与者、地点、物品、伏笔和时间线决定，只包含相关角色的最新状态、关系、技能、物品、位置和知情范围。

## 5. 数据模型建议

### 5.1 MarketSnapshot

记录一次市场观察。它不是作品内容库，只保存观察条件和摘要。

```prisma
model MarketSnapshot {
  id             String   @id @default(uuid()) @db.Uuid
  projectId      String?  @db.Uuid
  platformTarget String   @db.VarChar(80)
  genreTags      Json     @default("[]")
  queryScope     Json     @default("{}")
  summary        String?
  sourceType     String   @default("manual") @db.VarChar(50)
  sourceTrace    Json     @default("{}")
  status         String   @default("active") @db.VarChar(50)
  capturedAt     DateTime @default(now())
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
}
```

字段说明：

- `platformTarget` 负责记录番茄、起点、七猫或其他平台目标。
- `queryScope` 记录用户观察条件，例如字数范围、排序方式、题材标签。
- `summary` 是用户或 LLM 对市场现象的抽象总结，不是榜单页面复制。

### 5.2 ComparableWork

记录被用户选作参考的作品元信息。

```prisma
model ComparableWork {
  id               String   @id @default(uuid()) @db.Uuid
  projectId        String?  @db.Uuid
  marketSnapshotId String?  @db.Uuid
  title            String   @db.VarChar(255)
  authorName       String?  @db.VarChar(120)
  platform         String?  @db.VarChar(80)
  genreTags        Json     @default("[]")
  wordCountRange   String?  @db.VarChar(80)
  heatSignals      Json     @default("{}")
  userNotes        String?
  sourceType       String   @default("manual") @db.VarChar(50)
  sourceTrace      Json     @default("{}")
  status           String   @default("active") @db.VarChar(50)
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt
}
```

字段说明：

- `heatSignals` 只记录用户可合法提供的热度、排名、标签等观察结果。
- `userNotes` 是用户自己的笔记，不保存完整竞品正文。

### 5.3 DeconstructionNote

记录用户对某部作品或某个片段的拆文笔记。首版应鼓励用户输入摘要和结构观察，不鼓励粘贴大段原文。

```prisma
model DeconstructionNote {
  id               String   @id @default(uuid()) @db.Uuid
  projectId        String?  @db.Uuid
  comparableWorkId String?  @db.Uuid
  title            String   @db.VarChar(255)
  noteType         String   @db.VarChar(80)
  chapterRange     Json     @default("{}")
  content          String
  extractedSignals Json     @default("{}")
  sourceTrace      Json     @default("{}")
  status           String   @default("draft") @db.VarChar(50)
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt
}
```

字段说明：

- `noteType` 可取 `setting`、`character`、`power_system`、`plot_unit`、`pacing`、`microbeat_tree` 等。
- `content` 保存用户自己的拆解文字或摘要。
- `extractedSignals` 保存 LLM 从笔记中抽出的结构化信息。

### 5.4 StoryMaterial

记录抽象后的故事素材。它是后续规划和生成最核心的资产。

```prisma
model StoryMaterial {
  id                 String   @id @default(uuid()) @db.Uuid
  projectId          String?  @db.Uuid
  materialType       String   @db.VarChar(80)
  title              String   @db.VarChar(255)
  platformTarget     String?  @db.VarChar(80)
  genreTags          Json     @default("[]")
  summary            String
  structure          Json     @default("{}")
  fitCriteria        Json     @default("{}")
  risks              Json     @default("[]")
  sourceNoteIds      Json     @default("[]")
  sourceTrace        Json     @default("{}")
  status             String   @default("active") @db.VarChar(50)
  createdAt          DateTime @default(now())
  updatedAt          DateTime @updatedAt
}
```

常见 `materialType`：

- `setting_formula`
- `character_formula`
- `power_system_formula`
- `plot_unit`
- `pacing_pattern`
- `microbeat_tree`
- `state_change_pattern`

字段说明：

- `structure` 负责保存抽象结构。剧情单元应包含 `entryState`、`localGoal`、`obstacles`、`escalationBeats`、`turningPoint`、`payoff`、`stateDelta`。
- `fitCriteria` 说明适合什么题材、角色关系、章节位置和情绪目标。
- `risks` 记录可能导致套壳、撞梗、人物降智或题材不适配的风险。

### 5.5 Chapter.craftBrief 扩展建议

首版不建议立刻强制新增必填字段，避免破坏现有 strict craftBrief 校验。可以先把情节点树作为可选字段接入：

```ts
type ChapterCraftBriefExtension = {
  microBeats?: Array<{
    beatNo: number;
    sceneArcId?: string;
    participants: string[];
    location?: string;
    visibleAction: string;
    targetObject?: string;
    obstacle: string;
    immediateResult: string;
    stateDelta: {
      information?: string[];
      relationship?: string[];
      resource?: string[];
      risk?: string[];
      position?: string[];
    };
    proseFunction: 'action' | 'dialogue' | 'reveal' | 'payoff' | 'transition' | 'hook';
  }>;
  materialRefs?: Array<{
    storyMaterialId: string;
    role: 'adapted_plot_unit' | 'pacing_reference' | 'setting_formula' | 'character_formula';
  }>;
};
```

后续当质量稳定后，可以把 `microBeats` 纳入 material-based 生成链路的必填项，但不要直接要求所有旧项目都必填。

## 6. 目标链路

### 6.1 市场观察链路

```text
用户手工录入市场观察
  -> create_market_snapshot
  -> add_comparable_works
  -> LLM 总结细分题材卖点、常见设定、节奏特征
  -> 生成 market_insight artifact
  -> 用户审批后写入 MarketSnapshot / ComparableWork
```

首版不自动访问第三方站点。若未来支持联网查询，必须遵守平台规则，并把结果限定为公开元信息和用户可验证摘要。

### 6.2 拆文链路

```text
用户输入拆文笔记或上传自己的整理文档
  -> analyze_source_text
  -> generate_deconstruction_note_preview
  -> validate_deconstruction_note
  -> persist_deconstruction_note
```

这一链路只处理用户笔记、摘要或合法文档，不把竞品全文变成系统资产。

### 6.3 故事素材生成链路

```text
DeconstructionNote[]
  -> generate_story_material_preview
  -> LLM rubric 检查抽象程度、可改写性、版权风险、剧情功能完整度
  -> validate_story_material
  -> persist_story_material
```

质量要求：

- 必须抽象成结构，不得保留可识别的竞品人物、地名、台词和独特桥段。
- 剧情单元必须包含入口状态、目标、阻力、升级、转折、回收和状态变化。
- 节奏模式必须说明适用章节位置和读者期待。
- 如果抽象失败，直接失败，不用程序模板补齐。

### 6.4 素材选配链路

```text
inspect_project_context
  -> select_story_materials
  -> LLM 根据项目定位、卷目标、章节目标选择少量素材
  -> generate_volume_outline_preview 或 generate_chapter_outline_preview
```

后端只校验所选 `storyMaterialId` 是否存在、属于当前项目或全局共享、状态可用、数量不超限。是否适合当前章由 LLM 选择和 LLM rubric 判断。

### 6.5 情节点树链路

```text
Chapter.craftBrief + StoryMaterial candidates
  -> generate_chapter_microbeat_preview
  -> validate_chapter_microbeats
  -> persist_chapter_craft_brief
  -> write_chapter
```

`generate_chapter_microbeat_preview` 只生成执行层计划，不生成正文。它应把故事素材改写为本项目角色、地点、物品和当前状态下的动作链。

### 6.6 最小状态包链路

```text
Chapter.craftBrief.sceneBeats / microBeats / SceneCard.participants
  -> collect_state_slice
  -> 读取相关 CharacterStateSnapshot / RelationshipEdge / TimelineEvent / LorebookEntry / ForeshadowTrack
  -> PromptBuilder 注入最小状态包
```

`collect_state_slice` 不从自然语言里猜“谁重要”。它只使用结构化参与者、地点、物品、伏笔 ID 和章节号来限定召回范围。

## 7. Agent Tool 设计

### 7.1 create_market_snapshot_preview

只读预览工具，接收用户市场观察文本和结构化平台目标，输出 MarketSnapshot 与 ComparableWork 候选。

关键要求：

- 不抓取外部站点。
- 不要求用户提供竞品正文。
- 输出必须标注 `sourceType=manual_observation` 或 `sourceType=user_note`。

### 7.2 generate_deconstruction_note_preview

把用户拆文笔记转成结构化拆解候选。

关键要求：

- 识别设定、人物、金手指、剧情单元、节奏观察。
- 保留用户笔记和结构化摘要的关联。
- 对疑似大段原文输入给出风险提示，但不做关键词拦截式语义判断；版权和抽象风险由 LLM rubric 输出结构化 issues。

### 7.3 generate_story_material_preview

从拆文笔记生成抽象故事素材。

关键要求：

- 不得输出可直接写正文的桥段。
- `plot_unit` 类型必须有完整戏剧链。
- `microbeat_tree` 类型必须能拆到人物、动作、阻力、结果和状态变化。
- LLM 失败或数量不足时直接失败。

### 7.4 select_story_materials

从故事素材库中选择适配当前项目、卷或章节的候选素材。

关键要求：

- 后端不做关键词语义路由。
- LLM 返回选择理由、使用方式、风险。
- 每章最多传 3-5 个高相关素材，避免上下文污染。

### 7.5 generate_chapter_microbeat_preview

把 `Chapter.craftBrief` 细化为情节点树。

关键要求：

- 不生成正文。
- 不改变章节编号、卷号和已审批上游目标。
- 不补造缺失 craftBrief；缺上游执行卡时直接失败。
- 每个 microBeat 必须有参与者、动作、阻力、结果和状态变化。

### 7.6 collect_state_slice

只读工具，按结构化参与者和章节号取最小状态包。

关键要求：

- 不从用户自然语言里猜人物重要性。
- 不返回未来章节事实。
- planned 类型资产和 verified facts 必须分层输出。
- 返回 sourceTrace，方便 PromptBuilder 和质量报告追踪。

## 8. Prompt 与质量门禁

### 8.1 拆文质量 rubric

LLM 应返回：

```ts
type DeconstructionQualityReview = {
  valid: boolean;
  issues: Array<{
    severity: 'error' | 'warning';
    code: string;
    message: string;
    targetRef?: string;
  }>;
};
```

检查项：

- 是否仍像竞品桥段复述，而不是抽象结构。
- 是否保留独特人物、台词、地名或过于具体的表达。
- 是否说明该素材的剧情功能。
- 是否说明适配边界和风险。

### 8.2 故事素材质量 rubric

检查项：

- 设定配方是否包含限制、代价、冲突来源。
- 人物配方是否包含动机、反差、关系功能和成长压力。
- 剧情单元是否包含入口状态、目标、阻力、升级、转折、回收、状态变化。
- 情节点树是否有足够动作密度。
- 是否可迁移到新项目，而不是换名复刻。

### 8.3 章节情节点质量 rubric

检查项：

- 每个 microBeat 是否有具体人物、可见动作、对象、阻力和结果。
- 是否覆盖 `craftBrief.actionBeats` 与 `sceneBeats`。
- 是否让信息、关系、资源、风险、位置或世界规则发生变化。
- 是否给正文留下闲笔空间。
- 是否与 `continuityState` 承接。

## 9. 前端体验

### 9.1 市场观察面板

功能：

- 录入平台、题材、字数范围、排序条件和观察摘要。
- 添加竞品作品元信息。
- 展示市场洞察 artifact。
- 不显示“自动抓取榜单”作为首版能力。

### 9.2 拆文工作台

功能：

- 粘贴或导入用户自己的拆文笔记。
- 按设定、人物、金手指、剧情单元、节奏模式分类展示。
- 展示 LLM 抽象前后的差异。
- 风险提示：本系统保存的是抽象素材，不应保存或复用竞品原文。

### 9.3 故事素材库

功能：

- 按题材、平台、素材类型、适用阶段筛选。
- 查看素材结构：入口状态、目标、阻力、升级、转折、回收、状态变化。
- “试配当前卷/当前章”：只读选择候选，不写库。

### 9.4 情节点树编辑器

功能：

- 在章节执行卡下展示 microBeats。
- 支持查看每个情节点的动作、阻力、结果和状态变化。
- 支持生成、校验、审批后写入。
- 正文生成前显示“本章动作密度”和“状态变化覆盖”。

## 10. 安全、版权与合规边界

1. 首版不做自动爬榜和自动抓书。
2. 不保存第三方小说完整正文。
3. 不把竞品桥段、角色、台词、地名作为可复用素材。
4. 用户上传或粘贴内容时，界面应提示只导入有权处理的笔记或文档。
5. LLM 生成故事素材时必须抽象为功能结构。
6. 质量门禁应把“过度贴近竞品”作为 LLM rubric 风险，而不是用程序关键词硬判。
7. 写入项目规划、章节细纲、执行卡或正文前，必须有审批链路和 sourceTrace。

## 11. 风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| 用户导入竞品原文 | 版权和复刻风险 | UI 提示、只保存笔记和抽象素材、LLM rubric 检查抽象程度 |
| 素材库变成桥段库 | 正文像套壳 | StoryMaterial 只保存结构和状态变化，不保存可直接写正文的桥段 |
| 素材太多污染上下文 | 生成发散、token 成本高 | `select_story_materials` 每章只选少量候选 |
| 程序误判创作语义 | 错挡或放过坏素材 | 语义判断交给 LLM rubric，后端只做结构校验 |
| 情节点树破坏现有 craftBrief | 旧项目无法生成 | `microBeats` 首版作为可选增强，material-based 链路可要求必填 |
| 最小状态包漏召回 | 人物状态断裂 | 参与者来源只取结构化 sceneBeats/microBeats/SceneCard，并在质量报告暴露召回诊断 |

## 12. 完成定义

本方向完成第一阶段时，应满足：

1. 用户可以录入市场观察和竞品书单。
2. 用户可以导入自己的拆文笔记。
3. 系统可以生成抽象故事素材，而不是竞品桥段。
4. Agent 可以从故事素材库中选择候选，辅助卷纲和单章细纲。
5. 单章可以生成情节点树，并写入 `Chapter.craftBrief` 的可追踪扩展字段。
6. 正文生成可以按结构化参与者召回最小状态包。
7. 所有会进入审批、写入或后续生成的内容，都没有低质量确定性 fallback。
