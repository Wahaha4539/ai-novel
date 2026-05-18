# 力量体系子 Agent 开发设计文档

## 1. 文档目标

本文设计“根据大纲创建完善力量体系”的 Agent 能力。目标不是让 Agent 随手生成一段设定文案，而是让它能读取项目大纲、已有世界观、角色和剧情边界，产出可审阅、可校验、可写入设定库的力量体系资产。

用户侧典型需求：

```text
根据当前大纲，帮我设计一套完整力量体系，要有等级、晋升、代价和社会影响。
这本书是学院流加王朝战争，帮我把力量体系补完整。
根据前三卷大纲，设计后期能支撑神战的修炼体系，但不要破坏已有设定。
```

实现侧目标：

- Agent 能把这类需求识别为世界观 / Story Bible 下的力量体系设计任务。
- 生成结果必须基于大纲和已有设定增量扩展，不覆盖 locked facts。
- 结果先以预览形式进入审批，不在 Plan 阶段直接写入。
- 写入仍走现有 LorebookEntry / Story Bible 审批链路。
- LLM 失败、结构缺失、关键字段不足时直接失败，不用模板占位补齐。

## 2. 现有代码基础

`apps/api/src/modules/agent-runs/planner-graph/supervisors/root-supervisor.ts` 负责把用户自然语言目标路由到大领域。它决定任务大方向，例如世界观、章节写作、修改、时间线等。对本需求来说，它只应该做“力量体系属于 worldbuilding/story_bible”这种粗粒度分流，不能在这里用关键词判断具体等级数量、剧情语义或体系内容。

`apps/api/src/modules/agent-runs/planner-graph/tool-bundles/worldbuilding.tool-bundle.ts` 负责给世界观类任务选择一组可用工具。这个文件相当于世界观子 agent 的工具箱边界：Planner 只能在这个工具箱里编排步骤，避免它把力量体系任务误排成写正文、改章节或持久化大纲。

`apps/api/src/modules/agent-tools/tools/generate-story-bible-preview.tool.ts` 已经能生成 Story Bible 候选资产，并且 `entryType` 支持 `power_system`。它负责生成可写入 LorebookEntry 的候选设定，但当前是通用 Story Bible 工具，对“力量来源、等级、晋升、代价、限制、社会影响、剧情适配”这些力量体系专属字段没有强约束。

`apps/api/src/modules/agent-tools/tools/validate-story-bible.tool.ts` 负责读取候选 Story Bible 资产，检查标题、类型、内容、重复项、locked 条目和引用 ID 是否安全。它是写入前的通用结构闸门，但不负责判断力量体系是否完整。

`apps/api/src/modules/agent-tools/tools/persist-story-bible.tool.ts` 负责在用户审批后把通过校验的 Story Bible 候选写入 LorebookEntry。它是最终写入点，本次设计不绕过它，避免新能力直接写库。

`apps/api/src/modules/lorebook/lorebook-entry-types.ts` 定义了 LorebookEntry 可用类型，其中 `power_system` 就是力量体系资产类型。这个已有类型说明本需求不需要新增数据库枚举或迁移。

## 3. 推荐方案

采用“虚拟子 Agent + 专用工具 + 复用 Story Bible 写入”的方案。

```text
CreativeAgent
  -> PowerSystemAgent（虚拟子 Agent：由 route intent + tool bundle + planner guidance 表达）
    -> inspect_project_context
    -> collect_task_context
    -> generate_power_system_preview
    -> validate_power_system_preview
    -> validate_story_bible
    -> persist_story_bible（用户审批后）
```

这里的 `PowerSystemAgent` 不新增独立进程，也不新增外部服务。它是在现有 Agent Planner Graph 里增加一个更细的 worldbuilding intent，例如 `power_system_design`，并给它单独的工具 bundle 和 planner guidance。

这样做的好处：

- 和现有 Agent-Centric 同步架构一致。
- 不需要新增数据库表。
- 力量体系内容仍以 Story Bible / LorebookEntry 形式被审批和写入。
- 专用生成工具可以强制力量体系结构完整，避免通用世界观工具输出太散。
- 专用校验工具可以做确定性结构检查和 LLM rubric 质量检查，但不靠程序关键词判断复杂创作语义。

## 4. 子 Agent 职责边界

`PowerSystemAgent` 负责：

- 从大纲、卷纲、章节细纲、已有世界观和角色信息中提取力量体系需求。
- 设计力量来源、核心规则、等级结构、晋升条件、代价限制、能力分支、社会影响和剧情使用边界。
- 明确哪些设定是新增，哪些只是解释已有设定，哪些会影响后续写作。
- 产出 Story Bible 候选资产，供用户审批。

`PowerSystemAgent` 不负责：

- 写章节正文。
- 直接修改大纲、章节细纲或 Chapter.craftBrief。
- 自动判定“这个角色是否长期重要”“某种能力是否主线必需”等复杂语义并阻断写入。
- 用确定性模板补齐缺失等级、缺失代价或缺失剧情适配说明。
- 绕过 `validate_story_bible` 和 `persist_story_bible` 直接写 LorebookEntry。

## 5. 新增工具设计

### 5.1 `generate_power_system_preview`

职责：调用 LLM，根据用户目标和项目上下文生成力量体系预览，并把结果包装成 `StoryBiblePreviewOutput`，让后续通用 Story Bible 校验和写入工具可以复用。

输入建议：

```ts
interface GeneratePowerSystemPreviewInput {
  context?: Record<string, unknown>;
  instruction?: string;
  focus?: string[];
  maxCandidates?: number;
}
```

输出建议：兼容 `StoryBiblePreviewOutput`，其中主候选必须满足：

```ts
entryType: 'power_system'
metadata: {
  sourceKind: 'planned_story_bible_asset';
  powerSystem: {
    source: string;
    coreRule: string;
    levels: Array<{
      name: string;
      order: number;
      capabilityChange: string;
      promotionRequirement: string;
      failureCost: string;
      narrativeFunction: string;
    }>;
    branches: Array<{
      name: string;
      role: string;
      strengths: string[];
      limits: string[];
    }>;
    costsAndLimits: string[];
    forbiddenAbilities: string[];
    societyImpact: string[];
    outlineFit: string[];
    plotRiskControls: string[];
  };
}
```

关键约束：

- 主候选的 `entryType` 必须是 `power_system`。
- `content` 必须来自 LLM 返回的完整正文，不由后端拼模板生成。
- 必须至少包含 3 个等级，且 `order` 连续。
- 每个等级必须包含能力质变、晋升条件、失败代价和剧情功能。
- 必须包含代价 / 限制，不能只写“越来越强”。
- 必须包含与大纲阶段的适配说明，例如前期、中期、后期分别支撑什么冲突。
- LLM 超时、JSON 解析失败、候选为空、关键字段缺失时直接抛错。

### 5.2 `validate_power_system_preview`

职责：在通用 Story Bible 校验前，先检查力量体系是否具备可进入审批的最低结构质量。

确定性结构校验：

- 存在至少一个 `power_system` 候选。
- 主候选有非空 `title`、`summary`、`content`。
- `metadata.powerSystem.source`、`coreRule` 非空。
- `levels` 数量不少于 3，`order` 从 1 连续递增。
- 每个 level 的 `name`、`capabilityChange`、`promotionRequirement`、`failureCost`、`narrativeFunction` 非空。
- `costsAndLimits`、`societyImpact`、`outlineFit`、`plotRiskControls` 非空。
- `writePlan.requiresApprovalBeforePersist` 必须为 `true`。

LLM rubric 校验：

力量体系涉及“是否支撑大纲”“是否破坏悬念”“能力限制是否足够”等创作语义，不能用程序关键词黑名单来判定。需要让 LLM 返回结构化评估：

```ts
interface PowerSystemRubricResult {
  valid: boolean;
  issues: Array<{
    severity: 'warning' | 'error';
    path?: string;
    message: string;
    suggestedRepair: string;
  }>;
  outlineCompatibility: {
    valid: boolean;
    notes: string[];
  };
  plotRiskReview: {
    valid: boolean;
    notes: string[];
  };
}
```

Rubric 检查重点：

- 力量来源是否能解释已有大纲冲突。
- 等级质变是否清楚，而不是只做数值堆叠。
- 晋升条件是否能转化为剧情事件。
- 代价和限制是否能保住死亡、追杀、阴谋、战争等剧情张力。
- 高阶能力是否不会轻易破坏已有故事逻辑。
- 社会影响是否和大纲中的宗门、学院、王朝、家族、教会等组织相容。

Rubric 不通过时，本工具返回 `valid=false` 或直接抛出可重试错误。实现阶段可选择“一次 LLM 修复重生”，但重试仍失败必须失败，不用程序补写。

## 6. 工具链编排

计划阶段推荐步骤：

```text
1. inspect_project_context
   读取当前项目、卷、章节和已有设定概况。

2. collect_task_context
   聚焦 locked_world_facts、outline、volumes、chapters、characters、lorebook。

3. generate_power_system_preview
   基于用户目标和上下文生成力量体系候选。

4. validate_power_system_preview
   做力量体系专属结构校验和 LLM rubric 校验。

5. validate_story_bible
   做通用 Story Bible 写入前校验，生成 create/update diff。

6. persist_story_bible
   只在用户审批后执行，把 accepted candidates 写入 LorebookEntry。
```

`validate_power_system_preview` 是专属质量门，负责回答“这是不是一个完整力量体系”。`validate_story_bible` 是通用写入门，负责回答“这个候选能不能安全进入设定库”。两者职责不同，不能互相替代。

## 7. Planner 与工具包改动

### 7.1 intent

在 worldbuilding 领域增加细分 intent：

```text
power_system_design
```

触发语义包括力量体系、能力体系、修炼体系、等级体系、职业体系、魔法体系等。实现时如果需要在 `root-supervisor.ts` 增加粗粒度别名，只允许用于路由到 worldbuilding；不得解析“用户要几个等级”“第 N 阶含义”“哪些角色长期使用该体系”等复杂语义。

### 7.2 tool bundle

在 `worldbuilding.tool-bundle.ts` 增加：

```ts
{
  name: 'worldbuilding.power_system',
  domain: 'worldbuilding',
  intents: ['power_system_design'],
  strictToolNames: [
    'inspect_project_context',
    'collect_task_context',
    'generate_power_system_preview',
    'validate_power_system_preview',
    'validate_story_bible',
    'persist_story_bible',
  ],
  deniedToolNames: [
    'write_chapter',
    'write_chapter_series',
    'rewrite_chapter',
    'polish_chapter',
    'persist_outline',
  ],
}
```

这组工具说明 `PowerSystemAgent` 只处理设定资产，不写正文、不改大纲。

### 7.3 skill task type

在 `builtin-skills.ts` 的默认 skill 中加入 `power_system_design`。这个文件负责告诉 Planner 哪些 taskType 是合法任务类型；如果不加入，LLM 即使理解用户目标，也可能被 taskType 白名单拦住。

### 7.4 PlanValidator

需要新增轻量边界：

- `power_system_design` 计划必须包含 `generate_power_system_preview`。
- 如果计划包含 `persist_story_bible`，必须先有 `validate_power_system_preview` 和 `validate_story_bible`。
- `persist_story_bible` 必须 `requiresApproval=true`。
- `power_system_design` 不得包含正文写作、章节改写或大纲持久化工具。

这些校验只检查工具顺序和写入边界，不判断创作内容好坏。

## 8. 写入模型

不新增数据库表。最终写入仍是 `LorebookEntry`：

```text
title: 力量体系名称
entryType: power_system
summary: 一句话概括力量体系
content: 完整可读设定正文
tags: ['力量体系', '等级', '修炼', ...]
triggerKeywords: 体系名、等级名、关键资源名
metadata.sourceKind: planned_story_bible_asset
metadata.powerSystem: 结构化力量体系字段
sourceType: agent_story_bible
```

如果 LLM 产出附属资产，例如禁术、势力、历史事件，可以作为同一 preview 的额外 candidates：

- `forbidden_rule`：禁术、污染、不可复活规则。
- `faction`：垄断力量资源的组织。
- `world_rule`：世界底层规则。
- `item`：核心资源、神器、修炼媒介。

附属资产同样需要通过 `validate_story_bible`，并由用户审批后才写入。

## 9. 质量与失败策略

必须失败的情况：

- LLM 调用失败、超时或 JSON 解析失败。
- 没有生成 `power_system` 主候选。
- 等级数量不足或 `order` 不连续。
- 等级缺少能力质变、晋升条件、失败代价或剧情功能。
- 没有代价限制、社会影响或大纲适配。
- `content` 为空或明显只是占位。
- Rubric 返回 `valid=false` 且重试后仍不通过。
- 通用 Story Bible 校验发现 locked 条目冲突、重复标题冲突或非法 ID 引用。

允许保守 fallback 的情况：

- 日志字段、进度消息、诊断摘要。
- tags / triggerKeywords 可从 LLM 已返回的标题和关键词中去重整理，但不能用它们替代正文内容。

禁止 fallback 的情况：

- 后端自动补写等级。
- 后端自动补写晋升条件。
- 后端自动补写代价或限制。
- 后端用固定模板生成 `content` 并进入审批。
- 后端用关键词判断“这个能力是否破坏剧情”并直接通过或驳回。

## 10. 测试计划

新增单元测试：

- `generate_power_system_preview.tool.spec.ts`
  - LLM 返回完整结构时，输出包含 `power_system` candidate。
  - LLM 返回空 candidates 时抛错。
  - LLM 返回等级少于 3 个时抛错。
  - LLM 返回等级 `order` 不连续时抛错。
  - LLM 返回缺失 `content`、`coreRule`、`failureCost` 时抛错。
  - LLM 超时 / 失败时不生成占位内容，直接抛错。

- `validate_power_system_preview.tool.spec.ts`
  - 完整 preview 校验通过。
  - 缺少主候选、缺少等级、缺少代价、缺少大纲适配时失败。
  - Rubric 返回 error 时失败。
  - Rubric 返回 warning 但无 error 时可继续进入通用 Story Bible 校验。

- `power-system-tool-bundle.spec.ts`
  - `worldbuilding.power_system` bundle 引用的工具都已注册。
  - bundle 不允许正文写作和大纲持久化工具。

- `plan-validator-power-system.spec.ts`
  - `power_system_design` 缺少 `generate_power_system_preview` 时失败。
  - `persist_story_bible` 缺少两个校验步骤时失败。
  - `persist_story_bible.requiresApproval=false` 时失败。

现有回归测试：

```bash
pnpm --dir apps/api run test:agent
```

如需真实集成测试，按项目约束使用 Docker Compose：

```bash
docker compose ps
docker compose up -d --build
```

## 11. 实施顺序

第一步：新增开发测试和工具类型。

- 新增 `generate-power-system-preview.tool.ts`。
- 新增 `validate-power-system-preview.tool.ts`。
- 编写工具级单元测试，先覆盖失败即失败。

第二步：注册工具。

- 在 `AgentToolsModule` providers 注入新工具。
- 在 `ToolRegistryService` constructor 和 `onModuleInit` 注册新工具。

第三步：接入子 Agent 工具包。

- 在 `worldbuilding.tool-bundle.ts` 增加 `worldbuilding.power_system`。
- 在 `builtin-skills.ts` 增加 `power_system_design`。
- 在 route intent 里增加粗粒度 worldbuilding 分流，或通过已有 worldbuilding/story_bible 语义让 Planner 选择新工具包。

第四步：增加 PlanValidator 保护。

- 检查工具链顺序。
- 检查写入审批。
- 检查不越权调用正文 / 大纲写入工具。

第五步：跑测试并修正。

- 先跑新增工具测试。
- 再跑 `pnpm --dir apps/api run test:agent`。
- 如涉及 Web 展示，再用 Docker Compose 启动后做浏览器验证。

## 12. 验收标准

给定用户目标：

```text
根据当前大纲，设计一套完整力量体系，要有等级、晋升、代价和社会影响，不要影响已有剧情。
```

Agent Plan 应满足：

- taskType 为 `power_system_design` 或等价 worldbuilding/story_bible 子任务。
- 步骤包含上下文读取、力量体系预览、力量体系专属校验、Story Bible 通用校验、审批后写入。
- Plan 阶段不写库。
- Act 阶段写入前要求用户审批。
- 输出预览中至少有一个 `entryType='power_system'` 的候选。
- 候选包含完整等级、晋升、代价、限制、社会影响和大纲适配。
- 缺失关键字段时失败，不产生可审批占位内容。

## 13. 风险与取舍

风险一：专用工具和通用 Story Bible 工具有部分重复。

处理：专用工具只负责力量体系结构质量，通用 Story Bible 工具继续负责设定库安全写入。职责分离后重复可控。

风险二：力量体系质量高度依赖 LLM。

处理：确定性校验只管结构事实；创作语义用 LLM rubric 返回结构化结论。不要用程序关键词伪装语义门禁。

风险三：用户可能只想咨询，不想写入。

处理：Plan 可以只到 `validate_power_system_preview` 或 `validate_story_bible`，`persist_story_bible` 作为审批后步骤。前端展示时要让用户清楚看到写入前 diff。

风险四：已有 `generate_story_bible_preview` 已支持 `power_system`，为什么还要新工具。

处理：通用工具适合泛世界观扩展；力量体系需要等级连续性、晋升代价、能力边界、大纲适配等硬结构。新工具可以保证这些字段缺失时失败，而不是产出泛泛设定。

## 14. 暂不做

- 不新增独立 Agent 服务或 Worker。
- 不新增数据库表。
- 不做图形化力量体系编辑器。
- 不自动重写大纲来适配新力量体系。
- 不把批量章节细纲链路改回 batch 架构。
- 不做程序关键词黑名单来判断能力是否“破坏剧情”。

