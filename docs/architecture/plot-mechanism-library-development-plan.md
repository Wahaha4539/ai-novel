# 剧情机制库开发任务文档

> 状态：待实现开发计划
> 最后更新：2026-05-17
> 范围：剧情机制数据、导入、召回、逐章细纲接入、质量审查、UI
> 当前产物：设计文档和十类种子机制库，暂不改运行时代码。

## 1. 总体策略

剧情机制库先以“计划资产”身份接入系统，不直接写正文，不作为 LLM 失败后的补剧情 fallback。第一阶段复用已有 `ChapterPattern`，因为它已经有数据库模型、CRUD API、前端维护页和 guided chapter 资产注入能力。

后续如果剧情机制需要更强检索、全局共享、项目级继承、版本控制和来源追踪，再拆出独立 `PlotMechanism` 模型。

## 2. 关键代码位置

`apps/api/prisma/schema.prisma` 里的 `ChapterPattern` 负责存储章节模式。对剧情机制库来说，它可以先承担“机制卡”的存储位置，因为它已经有 `patternType`、`applicableScenes`、`structure` 和多组 advice 字段，足够表达一条剧情机制的使用条件、推进方式和风险规则。

`apps/api/src/modules/chapter-patterns/chapter-patterns.service.ts` 是 `ChapterPattern` 的后端服务。它负责创建、查询、更新和删除章节模式，并在写入后清理项目召回缓存；剧情机制导入功能可以复用这里的校验和缓存失效逻辑。

`apps/web/components/ChapterPatternPanel.tsx` 是前端章节模式面板。它现在已经能维护 JSON 字段，第一版剧情机制库可以直接通过它管理，不需要先做新页面。

`apps/api/src/modules/agent-tools/tools/chapter-outline-preview-tools.tool.ts` 是逐章生成章节细纲与 `Chapter.craftBrief` 的工具。剧情机制最终要进入这个工具的 prompt 上下文，让单章生成时只选择少量机制并改写成当前故事专属桥段。

`apps/api/src/modules/guided/guided.service.ts` 和 `apps/api/src/modules/agent-tools/tools/generate-guided-step-preview.tool.ts` 已经会把 `ChapterPattern`、`PacingBeat`、`SceneCard` 注入 guided chapter。它们是剧情机制库接入时的参考实现。

## 3. 分阶段任务

### P0：文档与种子库

状态：done

目标：先定义剧情机制卡是什么，以及第一批种子素材如何映射到现有 `ChapterPattern`。

任务：

1. 新增 `docs/architecture/plot-mechanism-library-design.md`。
2. 新增 `docs/architecture/plot-mechanism-library-development-plan.md`。
3. 新增 `docs/seed-data/plot-mechanism-library-seed.md`，覆盖搞笑、梗、恐怖、悬疑、燃、爽点、甜/暧昧、虐/刀、权谋、冒险/探索十类，每类 50 条。
4. 在文档中明确种子机制不是正文模板，不得作为 LLM 失败后的确定性补写内容。

验收：

- 文档能说明为什么剧情机制要服务章节目标和不可逆变化。
- 每个类别有 50 条不同机制。
- 种子库能人工映射到 `ChapterPattern`。

### P1：种子导入到 `ChapterPattern`

状态：pending

目标：把种子机制从文档变成项目内可维护计划资产。

任务：

1. 新增只读解析脚本或管理端导入入口，把种子库转为 `CreateChapterPatternDto`。
2. 导入时使用这些映射：
   - `category` -> `patternType`
   - `name` -> `name`
   - `fit/tags` -> `applicableScenes`
   - `premise/trigger/escalation/turn/payoff/requiredChange` -> `structure`
   - `position/intensity/cooldown` -> `pacingAdvice`
   - `targetMood/readerExpectation/tonalRisk` -> `emotionalAdvice`
   - `pressure/avoid/mustNotSolveBy` -> `conflictAdvice`
   - `sourceNotes/qualityRules/tags` -> `metadata`
3. 默认导入为 `status=draft`，由用户选择启用为 `active`。
4. 导入后调用 `NovelCacheService.deleteProjectRecallResults(projectId)`，保证后续召回读到最新计划资产。

测试：

- 导入单条机制成功。
- JSON 字段不是对象时报错。
- `applicableScenes` 非字符串数组时报错。
- 默认 `draft` 不进入生成召回。
- 启用为 `active` 后可以被查询。

### P2：候选机制召回

状态：pending

目标：为单章生成提供小而准的候选机制集合。

方案 A：扩展 `inspect_project_context`

- 优点：实现简单，Agent 计划里少一个工具步骤。
- 缺点：上下文体积更容易膨胀，候选机制选择不透明。

方案 B：新增 `select_plot_mechanisms` 工具

- 优点：候选选择可测试、可展示、可重跑。
- 缺点：需要新增 Tool、manifest、planner guidance 和测试。

推荐：先做方案 A 的最小接入，再在 P3 拆成方案 B。

召回输入：

```ts
{
  projectId: string;
  volumeNo?: number;
  chapterNo?: number;
  chapterObjective?: string;
  chapterConflict?: string;
  targetMood?: string[];
  progressTypes?: string[];
  requestedCategories?: string[];
  limit?: number;
}
```

召回输出：

```ts
{
  candidates: Array<{
    id: string;
    patternType: string;
    name: string;
    applicableScenes: string[];
    structure: Record<string, unknown>;
    pacingAdvice: Record<string, unknown>;
    emotionalAdvice: Record<string, unknown>;
    conflictAdvice: Record<string, unknown>;
    sourceTrace: { sourceType: 'chapter_pattern'; sourceId: string; projectId: string };
  }>;
  diagnostics: {
    totalActive: number;
    returned: number;
    capped: boolean;
  };
}
```

后端只做结构筛选和数量上限，不用关键词判断“这张卡语义上是否合适”。语义适配由 LLM 在单章生成或独立选择工具里完成。

测试：

- 只返回当前项目 active 卡。
- `limit` 生效，默认不超过 12。
- `patternType` 非白名单时忽略或报错。
- 不返回 archived/draft 卡。
- `sourceTrace` 完整。

### P3：接入逐章细纲生成

状态：pending

目标：让 `generate_chapter_outline_preview` 在生成当前章时能使用剧情机制，但不改变逐章生成主链路。

任务：

1. 在单章 prompt 中新增“候选剧情机制”区块。
2. 要求 LLM 最多使用 1-3 个机制，且必须让机制影响现有字段：
   - `outline`
   - `craftBrief.actionBeats`
   - `craftBrief.sceneBeats`
   - `craftBrief.concreteClues`
   - `craftBrief.characterShift`
   - `craftBrief.irreversibleConsequence`
   - `craftBrief.handoffToNextChapter`
3. 若没有合适机制，允许不使用，并在 `risks` 中说明。
4. 不给 `craftBrief` 新增字段，避免打破现有 strict JSON schema。
5. LLM 质量审查新增剧情机制使用项：
   - 是否服务章节目标。
   - 是否产生不可逆变化。
   - 是否破坏人物一致性。
   - 是否只是把机制原文硬贴。

测试：

- mock LLM 返回使用机制后的完整 `craftBrief`，normalize 通过。
- 机制候选为空时仍可正常生成。
- 机制候选过多时上下文裁剪生效。
- 质量审查失败后触发一次重生；重试仍失败则抛错。
- 不出现程序关键词门禁替代 LLM rubric。

### P4：独立 `select_plot_mechanisms` Agent Tool

状态：pending

目标：让 Agent 计划中可见“为什么选这些机制”，方便用户理解和调试。

任务：

1. 新增 `select_plot_mechanisms.tool.ts`。
2. Tool 只读数据库，不写入。
3. 输出候选机制、选择理由、风险提示和 sourceTrace。
4. Planner guidance：用户要求“剧情不水、加搞笑、加悬疑、加燃点、从剧情库挑桥段”时，先选择机制，再生成细纲或 craftBrief。
5. Artifact 展示候选机制和最终选择。

测试：

- Tool manifest 正确注册。
- Agent plan 能把“帮第 12 章加悬疑和燃点”规划成选择机制再生成/重写细纲。
- Tool 不会被误用于正文写作。

### P5：专用 UI

状态：pending

目标：把“章节模式”中的剧情机制升级为专用素材库体验。

任务：

1. 新增 `PlotMechanismPanel`。
2. 左侧分类和筛选：类别、标签、适用章节位置、强度、风险。
3. 中间卡片列表：展示 premise、trigger、escalation、turn、payoff。
4. 右侧编辑器：结构化字段编辑，不要求用户手写完整 JSON。
5. 新增“试配当前章”按钮：只读调用选择逻辑，不写库。

测试：

- 创建、编辑、归档、删除。
- JSON 字段前端校验。
- 筛选不会跨项目泄漏。
- 试配只读，不产生业务写入。

### P6：独立模型

状态：optional

触发条件：

- 多项目共享机制库。
- 需要全局种子版本。
- 需要按题材、平台、受众、强度做复杂检索。
- `ChapterPattern` 和剧情机制语义混在一起影响 UI 或召回质量。

拟新增模型：

```prisma
model PlotMechanism {
  id               String   @id @default(uuid()) @db.Uuid
  projectId        String?  @db.Uuid
  category         String   @db.VarChar(80)
  name             String   @db.VarChar(255)
  tags             Json     @default("[]")
  suitableFor      Json     @default("[]")
  structure        Json     @default("{}")
  pacingAdvice     Json     @default("{}")
  emotionalAdvice  Json     @default("{}")
  conflictAdvice   Json     @default("{}")
  qualityRules     Json     @default("[]")
  sourceType       String   @default("manual") @db.VarChar(50)
  sourceTrace      Json     @default("{}")
  status           String   @default("draft") @db.VarChar(50)
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt
}
```

这个模型是后续增强，不是第一阶段必需。

## 4. 验收标准

用户在 Agent 工作台输入“为第 8 章加悬疑和燃点，剧情不要水”后，理想链路应表现为：

1. Agent 解析目标章节。
2. 读取章节上下文和项目上下文。
3. 读取 active 剧情机制候选。
4. 选择少量机制并说明用途。
5. 生成或重写单章细纲与 `craftBrief`。
6. LLM 质量审查确认机制已经转化成具体行动链、阻力、转折和不可逆结果。
7. 审批后写入规划字段；不直接写正文。

## 5. 回归风险

| 风险 | 需要重点测试 |
|---|---|
| 机制候选进入 prompt 后过长 | 上下文裁剪、候选数量、token 日志 |
| 机制导致角色降智 | LLM rubric、角色状态承接 |
| 生成链路偷偷补剧情 | timeout/失败/缺字段直接抛错 |
| `craftBrief` schema 被破坏 | strict JSON schema 和 normalizer 测试 |
| UI 和现有 ChapterPattern 混淆 | 标签、分类和导入状态 |
| 跨项目数据泄漏 | 所有查询必须带 projectId |

## 6. 推荐实现顺序

1. P1：导入种子为 `draft` 状态。
2. P2：扩展候选召回，先只读返回 active `ChapterPattern`。
3. P3：接入 `generate_chapter_outline_preview`，先不改 `craftBrief` schema。
4. P4：新增可见的 `select_plot_mechanisms` Tool。
5. P5：做专用 UI。
6. P6：根据实际使用再决定是否拆独立模型。
