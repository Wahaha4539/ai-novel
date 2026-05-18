# 剧情机制库开发任务文档

> 状态：开发计划与实现记录
> 最后更新：2026-05-18
> 范围：全局内置剧情机制数据、召回、逐章细纲接入、质量审查、UI
> 当前产物：设计文档、十类全局 seed、后端只读召回与 Agent 选择工具。

## 1. 总体策略

剧情机制库先以“全局只读计划资产”身份接入系统，不直接写正文，不作为 LLM 失败后的补剧情 fallback。根据产品决策，第一阶段不提供导入功能，也不把机制复制到项目级 `ChapterPattern`；`docs/seed-data/plot-mechanism-library-seed.md` 是所有项目共享的内置参考库。

后续如果剧情机制需要用户维护、版本控制、复杂检索或项目覆盖，再拆出独立 `PlotMechanism` 模型。当前阶段先避免项目私有素材和通用剧情参考混在一起。

## 2. 关键代码位置

`docs/seed-data/plot-mechanism-library-seed.md` 是剧情机制库的全局内置来源。它按分类表格记录机制概况、触发、升级、转折、回收、避坑、适用场景、位置、情绪和强度。

`apps/api/src/modules/plot-mechanisms/plot-mechanisms.service.ts` 负责解析内置 seed，输出全局候选详情与轻量 summaries。它只做结构事实校验、分类白名单、ID 存在性和数量限制；不会读写 `ChapterPattern`，也不会按 `projectId` 隔离机制内容。

`apps/api/src/modules/agent-tools/tools/select-plot-mechanisms.tool.ts` 是独立只读 Agent Tool。它先让 LLM 选择机制分类，再把所选分类下的轻量概况交给 LLM 选择机制 ID，最后只把选中 ID 的详情传给后续生成工具。

`apps/api/src/modules/agent-tools/tools/chapter-outline-preview-tools.tool.ts` 是逐章生成章节细纲与 `Chapter.craftBrief` 的工具。剧情机制最终要进入这个工具的 prompt 上下文，让单章生成时只选择少量机制并改写成当前故事专属桥段。

`apps/api/src/modules/agent-tools/tools/chapter-outline-preview-tools.tool.ts` 是逐章生成章节细纲与 `Chapter.craftBrief` 的工具。剧情机制最终进入这个工具的 prompt 上下文，让单章生成时只选择少量机制并改写成当前故事专属桥段。

## 3. 分阶段任务

### P0：文档与种子库

状态：done

目标：先定义剧情机制卡是什么，以及第一批全局 seed 如何作为只读 LLM 参考。

任务：

1. 新增 `docs/architecture/plot-mechanism-library-design.md`。
2. 新增 `docs/architecture/plot-mechanism-library-development-plan.md`。
3. 新增 `docs/seed-data/plot-mechanism-library-seed.md`，覆盖搞笑、梗、恐怖、悬疑、燃、爽点、甜/暧昧、虐/刀、权谋、冒险/探索十类，每类 30 条。
4. 在文档中明确种子机制不是正文模板，不得作为 LLM 失败后的确定性补写内容。

验收：

- 文档能说明为什么剧情机制要服务章节目标和不可逆变化。
- 每个类别有 30 条不同机制。
- 种子库能被后端解析为全局只读机制。

### P1：全局内置 seed 解析

状态：done

目标：把种子机制从文档变成全项目共享的只读计划资产，不提供导入入口。

任务：

1. 保留 seed markdown 作为 canonical source，不复制到项目表。
2. 后端运行时解析这些映射：
   - `category` -> `patternType`
   - `name` -> `name`
   - `fit/tags` -> `applicableScenes`
   - `premise/trigger/escalation/turn/payoff/requiredChange` -> `structure`
   - `position/intensity/cooldown` -> `pacingAdvice`
   - `targetMood/readerExpectation/tonalRisk` -> `emotionalAdvice`
   - `pressure/avoid/mustNotSolveBy` -> `conflictAdvice`
   - `sourceNotes/qualityRules/tags` -> `metadata`
3. 输出 `sourceTrace={ sourceType: "built_in_seed", sourceId, scope: "global" }`。
4. 移除 `import-seeds` 接口，不产生 `draft/active/archived` 生命周期，也不触发缓存失效。

测试：

- 内置 seed 可解析并返回 300 条机制。
- JSON 字段不是对象时报错。
- `applicableScenes` 非字符串数组时报错。
- 任意项目看到同一批全局机制。
- 服务不读写 `ChapterPattern`。

### P2：候选机制召回

状态：done

目标：为单章生成提供小而准的候选机制集合。

实现：从全局内置 seed 中按 `requestedCategories` 和 `limit` 召回。后端不做“这张卡语义上是否适合本章”的判断，只做分类白名单、数量上限和项目存在性校验。`projectId` 用于确认调用上下文存在，不用于过滤机制内容。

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
    sourceTrace: { sourceType: 'built_in_seed'; sourceId: string; scope: 'global' };
  }>;
  diagnostics: {
    totalActive: number;
    totalAvailable: number;
    returned: number;
    capped: boolean;
    scope: 'global';
  };
}
```

后端只做结构筛选和数量上限，不用关键词判断“这张卡语义上是否合适”。语义适配由 LLM 在单章生成或独立选择工具里完成。

测试：

- 返回全局内置机制，不按项目隔离。
- `limit` 生效，默认不超过 12。
- `patternType` 非白名单时报错。
- 不产生写入副作用。
- `sourceTrace` 完整。

### P3：接入逐章细纲生成

状态：done

目标：让 `generate_chapter_outline_preview` 在生成当前章时能使用剧情机制，但不改变逐章生成主链路。

任务：

1. 在单章 prompt 中新增“候选剧情机制”区块。
2. 候选机制只来自上游显式传入的 `plotMechanismCandidates`，通常由 `select_plot_mechanisms` 先让 LLM 选分类和 ID 后产出；未传入时按空候选生成，不做后端默认语义筛选或自动塞库。
3. 要求 LLM 最多使用 1-3 个机制，且必须让机制影响现有字段：
   - `outline`
   - `craftBrief.actionBeats`
   - `craftBrief.sceneBeats`
   - `craftBrief.concreteClues`
   - `craftBrief.characterShift`
   - `craftBrief.irreversibleConsequence`
   - `craftBrief.handoffToNextChapter`
4. 若没有合适机制，允许不使用，并在 `risks` 中说明。
5. 不给 `craftBrief` 新增字段，避免打破现有 strict JSON schema。
6. LLM 质量审查新增剧情机制使用项：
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

状态：done

目标：让 Agent 计划中可见“为什么选这些机制”，方便用户理解和调试。

任务：

1. 新增 `select_plot_mechanisms.tool.ts`。
2. Tool 只读全局内置机制库，不写入。
3. 输出候选机制、选择理由、风险提示和 sourceTrace。
4. Planner guidance：用户要求“剧情不水、加搞笑、加悬疑、加燃点、从剧情库挑桥段”时，先选择机制，再生成细纲或 craftBrief。
5. Artifact 展示候选机制和最终选择。

测试：

- Tool manifest 正确注册。
- Agent plan 能把“帮第 12 章加悬疑和燃点”规划成选择机制再生成/重写细纲。
- Tool 不会被误用于正文写作。

### P5：专用 UI

状态：done

目标：把“章节模式”中的剧情机制升级为全局内置只读参考库体验。

任务：

1. 新增 `PlotMechanismPanel`。
2. 左侧分类和筛选：类别、适用场景、适用章节位置、强度、风险。
3. 中间卡片列表：展示 premise、trigger、escalation、turn、payoff。
4. 详情区：结构化展示 premise、trigger、escalation、turn、payoff、avoid，不要求用户手写完整 JSON。
5. 新增“试配当前章”按钮：只读调用选择逻辑，不写库。

测试：

- 只读浏览、筛选和详情展示。
- 不显示导入、创建、编辑、归档、删除等项目级维护语义。
- 试配只读，不产生业务写入。

### P6：独立模型

状态：optional

触发条件：

- 需要全局种子版本。
- 需要按题材、平台、受众、强度做复杂检索。
- 需要用户维护自定义机制或项目覆盖。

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
  status           String   @default("active") @db.VarChar(50)
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt
}
```

这个模型是后续增强，不是第一阶段必需。第一阶段全局 seed 已满足“共享给 LLM 参考”的核心需求。

## 4. 验收标准

用户在 Agent 工作台输入“为第 8 章加悬疑和燃点，剧情不要水”后，理想链路应表现为：

1. Agent 解析目标章节。
2. 读取章节上下文和项目上下文。
3. `select_plot_mechanisms` 先让 LLM 选择机制分类。
4. 读取所选分类的全局内置概况，再让 LLM 选择少量机制并说明用途。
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
| UI 和现有 ChapterPattern 混淆 | 不显示导入、草稿、启用等项目级语义 |
| 跨项目机制不一致 | 项目 A/B 读取同一全局 seed，sourceTrace.scope=global |

## 6. 推荐实现顺序

1. P1：解析全局内置 seed，不提供导入。
2. P2：扩展候选召回，只读返回 built-in mechanisms。
3. P3：接入 `generate_chapter_outline_preview`，先不改 `craftBrief` schema。
4. P4：新增可见的 `select_plot_mechanisms` Tool。
5. P5：做专用 UI。
6. P6：根据实际使用再决定是否拆独立模型。

## 7. 收尾验证记录

2026-05-18 完成第一阶段 P1-P5：剧情机制库改为全局内置只读库，不提供导入，不复制到项目级 `ChapterPattern`，也不产生 `draft/active/archived` 生命周期。`select_plot_mechanisms` 负责先让 LLM 选分类，再让 LLM 从所选分类 summaries 里选 1-3 个 ID；`generate_chapter_outline_preview` 只接收上游显式传入的机制详情，未传入时按空候选继续，不自动从后端塞入默认机制。

已验证命令：

- `pnpm --dir apps/api test:agent`
- `pnpm --dir apps/web exec ts-node lib/plotMechanismPanelModel.spec.ts`，运行时设置 `TS_NODE_COMPILER_OPTIONS={"module":"commonjs"}`
- `pnpm --dir apps/api build`
- `pnpm --dir apps/web build`
- `docker compose ps`
- `docker compose down`
- `docker compose up -d --build`
- `docker compose ps`
- `docker compose logs --no-color --tail=200`

Docker Compose 验证结果：`api`、`web`、`postgres`、`redis`、`minio`、`embedding` 均启动；`postgres`、`redis`、`minio`、`embedding` 为 healthy；API 日志显示 `Nest application successfully started`，并映射 `/api/projects/:projectId/plot-mechanisms/candidates` 与 `/api/projects/:projectId/plot-mechanisms/summaries`。浏览器用 Compose 暴露的 `http://localhost:3002` 验证剧情机制库面板可打开，显示 300 条全局只读机制，试配按钮只读调用候选接口，浏览器 console 无 error。

P6 暂不执行：当前需求是项目之间共享的通用剧情机制给 LLM 参考，第一阶段全局内置 seed 已满足；尚未出现用户自定义机制、版本治理、复杂检索或项目覆盖需求，因此暂不新增独立 `PlotMechanism` 数据库模型。
