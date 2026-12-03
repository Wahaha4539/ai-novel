# 市场拆文与故事素材生产线开发任务文档

> 状态：开发计划  
> 最后更新：2026-05-22  
> 关联设计：`docs/architecture/market-deconstruction-story-material-design.md`  
> 任务前缀：`MDSM`，即 Market Deconstruction Story Material  
> 目标：把“扫榜、拆文、积累设定和剧情素材、重排大纲、生成情节点树、按最小状态包写正文”落成可审阅、可追踪、可测试的项目能力。

## 1. 总体策略

本专项先做“用户录入和导入笔记”的素材生产线，不做第三方平台自动爬取，不保存竞品完整正文。第一阶段目标是让系统能把用户合法提供的市场观察和拆文笔记，转成抽象故事素材，再把故事素材接入卷纲、章节细纲和 `Chapter.craftBrief`。

现有章节细纲主链路保持不变：继续使用 `generate_chapter_outline_preview` 逐章生成、`merge_chapter_outline_previews` 合并、`persist_outline` 审批写入。故事素材只作为上游计划资产和候选上下文，不擅自替换主链路。

## 2. 关键代码位置

`apps/api/prisma/schema.prisma` 是新增模型的落点。后续如果引入 `MarketSnapshot`、`ComparableWork`、`DeconstructionNote`、`StoryMaterial`，都要在这里建模，并补 Prisma migration。

`apps/api/src/modules/agent-tools/tools/chapter-outline-preview-tools.tool.ts` 是单章章节细纲和 `Chapter.craftBrief` 生成工具。故事素材接入后，它负责把选中的素材改写进本章 `outline`、`actionBeats`、`sceneBeats`、`concreteClues`、`irreversibleConsequence`、`handoffToNextChapter` 和可选 `microBeats`。

`apps/api/src/modules/generation/prompt-builder.service.ts` 是正文 prompt 拼装服务。它负责把 `Chapter.craftBrief`、SceneCard、计划时间线、召回事实和未来的最小状态包分层注入正文生成 prompt。

`apps/api/src/modules/generation/generate-chapter.service.ts` 是正文生成主链路。它已经有 preflight、Retrieval Planner、PromptBuilder、生成后质量门禁；后续要接入情节点覆盖检查和最小状态包诊断。

`apps/api/src/modules/generation/retrieval-planner.service.ts` 是召回规划器。它负责判断本章需要查哪些资料；后续需要让它读取结构化 participants、locations、items 和 materialRefs，而不是从自然语言关键词猜意图。

`apps/api/src/modules/agent-tools/tools/read-source-document.tool.ts`、`analyze-source-text.tool.ts` 和现有导入预览工具是拆文笔记导入可复用的基础。它们负责读取用户提供文档和基础文本分析，但不能把竞品全文固化为项目资产。

## 3. P0：文档与边界确认

状态：done（2026-05-22）

目标：先把产品边界、版权边界、数据分层和主链路关系说清楚，避免后续实现变成“自动搬运竞品桥段”。

任务：

1. 新增 `market-deconstruction-story-material-design.md`。
2. 新增 `market-deconstruction-story-material-development-plan.md`。
3. 在设计中明确首版不自动爬站、不保存竞品完整正文、不把桥段直接进入正文。
4. 明确所有语义质量判断由 LLM rubric 输出结构化结论，后端只做结构、引用、审批和数量校验。
5. 明确不改变当前章节细纲逐章生成链路。

验收：

- 文档能解释市场观察、竞品书单、拆文笔记、故事素材、剧情单元、情节点树、最小状态包之间的关系。
- 文档能说明 `Chapter.craftBrief` 为什么是承接情节点树的核心位置。
- 文档明确失败即失败，不允许 deterministic fallback 补剧情。

实施记录：

- 已新增设计文档 `docs/architecture/market-deconstruction-story-material-design.md`。
- 已新增开发任务文档 `docs/architecture/market-deconstruction-story-material-development-plan.md`。
- 已在设计和任务计划中明确首版不自动爬站、不保存竞品完整正文、不改变当前逐章章节细纲链路。

## 4. P1：数据模型与基础资源 API

状态：planned

目标：把市场观察、竞品书单、拆文笔记和故事素材变成可保存、可筛选、可追踪的资源。

### MDSM-P1-001：新增 Prisma 模型

影响文件：

- `apps/api/prisma/schema.prisma`
- `apps/api/prisma/migrations/*`

任务：

- 新增 `MarketSnapshot`。
- 新增 `ComparableWork`。
- 新增 `DeconstructionNote`。
- 新增 `StoryMaterial`。
- 所有模型包含 `projectId`、`sourceTrace`、`status`、`createdAt`、`updatedAt`。
- `StoryMaterial.structure` 使用 JSONB 保存抽象结构，不保存正文桥段。

验收：

- `pnpm db:generate` 通过。
- migration 可部署。
- 模型字段能表达设计文档中的核心契约。

### MDSM-P1-002：新增资源模块

影响文件：

- `apps/api/src/modules/market-research/*`
- `apps/api/src/modules/story-materials/*`
- `apps/api/src/app.module.ts`

任务：

- 新增市场观察 CRUD API。
- 新增竞品书单 CRUD API。
- 新增拆文笔记 CRUD API。
- 新增故事素材 CRUD/list/search API。
- 所有写入后清理相关项目召回缓存。

验收：

- 可以按项目列出 MarketSnapshot、ComparableWork、DeconstructionNote、StoryMaterial。
- 不能跨项目读取或写入。
- 删除或归档不影响已审批章节，但 sourceTrace 仍可追踪历史 ID。

### MDSM-P1-003：基础前端面板

影响文件：

- `apps/web/components/*`
- `apps/web/hooks/*`
- `apps/web/types/*`

任务：

- 新增“市场观察”面板。
- 新增“拆文笔记”面板。
- 新增“故事素材库”面板。
- UI 首版只支持手工录入和查看，不显示“自动抓取榜单”。

验收：

- 用户可创建市场观察、竞品元信息、拆文笔记和故事素材。
- 页面说明保存的是摘要、笔记和抽象结构，不是竞品正文。
- Web build 通过。

## 5. P2：拆文笔记到故事素材的 Agent 工具链

状态：planned

目标：让 Agent 能从用户笔记中生成可审阅的故事素材预览，并在审批后写库。

### MDSM-P2-001：generate_deconstruction_note_preview

任务：

- 输入用户拆文笔记或 `read_source_document` 输出。
- 输出结构化 `DeconstructionNote` 候选。
- 分类为设定、人物、金手指、剧情单元、节奏、情节点观察。
- 不写业务表。

验收：

- LLM 返回字段缺失时失败，不用模板补齐。
- 输出包含 `sourceTrace`。
- 长文本截断必须在 diagnostics 中标记。

### MDSM-P2-002：validate_deconstruction_note

任务：

- 校验候选字段完整性。
- 调用 LLM rubric 检查是否过度贴近竞品、是否缺少抽象层、是否可作为后续素材输入。
- 输出 accepted/rejected 和风险。

验收：

- 结构错误由程序失败。
- 创作语义风险由 LLM rubric 给出 `valid/issues`。
- 不用关键词黑名单拦截复杂语义。

### MDSM-P2-003：persist_deconstruction_note

任务：

- act 模式且审批后写入 DeconstructionNote。
- 写入时记录 sourceTrace、agentRunId、source document 诊断。

验收：

- plan 模式不能写库。
- approved=false 不能写库。
- 写入后可在拆文笔记面板看到。

### MDSM-P2-004：generate_story_material_preview

任务：

- 从一个或多个 DeconstructionNote 生成 StoryMaterial 候选。
- 支持 `setting_formula`、`character_formula`、`power_system_formula`、`plot_unit`、`pacing_pattern`、`microbeat_tree`。
- `plot_unit` 必须包含入口状态、局部目标、阻力、升级链、转折、回收、状态变化。
- `microbeat_tree` 必须拆到人物、动作、阻力、结果和状态变化。

验收：

- 返回数量少于目标时失败。
- 缺关键字段失败。
- 不生成正文式桥段。
- LLM timeout 直接失败。

### MDSM-P2-005：validate_story_material

任务：

- 程序校验 JSON 字段、枚举、sourceNoteIds。
- LLM rubric 校验抽象程度、可迁移性、剧情功能完整度、版权风险。
- 质量不过允许一次 LLM 重生；仍不过直接失败。

验收：

- 不用程序关键词判断“像不像竞品”。
- failed issues 能定位到 material candidate。
- 失败不写库。

### MDSM-P2-006：persist_story_material

任务：

- 审批后写入 StoryMaterial。
- 写入后素材可被检索、筛选和试配。

验收：

- 只写 validated accepted candidates。
- sourceNoteIds 必须存在。
- sourceTrace 完整。

## 6. P3：故事素材选择与卷/章规划接入

状态：planned

目标：让故事素材成为卷纲和章节细纲的上游候选，而不是孤立资料库。

### MDSM-P3-001：select_story_materials Tool

任务：

- 按项目、卷、章节、素材类型读取候选 StoryMaterial summaries。
- LLM 选择少量素材 ID，并说明使用方式和风险。
- 后端只校验 ID 存在、状态可用、数量上限。

验收：

- 每次选择默认不超过 5 个素材。
- 输出包含 selectedMaterials、reasons、risks、sourceTrace。
- 空候选时返回明确 diagnostics，不编造素材。

### MDSM-P3-002：接入 generate_volume_outline_preview

任务：

- 卷纲生成可接收 `storyMaterialCandidates`。
- 素材影响 `Volume.narrativePlan`、storyUnitPlan、characterPlan。
- LLM 必须改写成当前项目设定，不得复述素材原文。

验收：

- mock LLM 可将 plot_unit material 改写进 storyUnitPlan。
- 未传入素材时旧链路不受影响。
- 素材引用写入 sourceTrace 或 narrativePlan metadata。

### MDSM-P3-003：接入 generate_chapter_outline_preview

任务：

- 单章细纲生成可接收 `storyMaterialCandidates`。
- 影响 `outline`、`craftBrief.actionBeats`、`sceneBeats`、`concreteClues`、`irreversibleConsequence`、`handoffToNextChapter`。
- 如启用 material-based 模式，必须生成 materialRefs。

验收：

- 候选素材为空时可按普通链路生成。
- 用户明确要求“基于素材库重排”但素材缺失时失败并要求先生成素材。
- 质量 review 检查素材是否真正带来状态变化。

## 7. P4：情节点树与 Chapter.craftBrief 扩展

状态：planned

目标：把“不给 AI 写闲笔的机会”落实到章节执行层。

### MDSM-P4-001：定义 microBeats 契约

任务：

- 在 `chapter-craft-brief-contracts.ts` 增加可选 `microBeats` 校验 helper。
- 字段包含 beatNo、participants、visibleAction、obstacle、immediateResult、stateDelta、proseFunction。
- 首版作为可选字段，不破坏旧 craftBrief。

验收：

- 旧 craftBrief 无 microBeats 仍通过现有链路。
- material-based microbeat 生成必须校验 microBeats 完整。

### MDSM-P4-002：generate_chapter_microbeat_preview

任务：

- 输入 Chapter.craftBrief、SceneCards、StoryMaterial candidates。
- 输出 microBeats 和 materialRefs。
- 不生成正文，不修改其他章节。

验收：

- 缺 craftBrief 时直接失败。
- 每个 microBeat 都有人物、动作、阻力、结果、状态变化。
- 数量不足直接失败，不用模板补齐。

### MDSM-P4-003：validate_chapter_microbeats

任务：

- 程序校验结构。
- LLM rubric 校验动作密度、连续性、状态变化覆盖和正文可执行性。
- 失败可重生一次；仍失败则失败。

验收：

- LLM review timeout 失败。
- 质量问题能定位到 beatNo。
- 不用关键词判断“AI 味”。

### MDSM-P4-004：persist_chapter_microbeats

任务：

- 复用或扩展 `persist_chapter_craft_brief`。
- 审批后只更新 planning 字段，不修改正文草稿。
- drafted 章节默认不覆盖，除非用户显式审批 planning-only 更新。

验收：

- plan 模式不写库。
- approved=false 不写库。
- sourceTrace 写入 craftBrief metadata 或 materialRefs。

### MDSM-P4-005：PromptBuilder 注入 microBeats

任务：

- 在【本章执行卡】区块展示 microBeats。
- 明确 microBeats 是正文执行顺序，不是已发生事实。
- 字数预算从场景粗配额改为情节点密度辅助。

验收：

- prompt debug 显示 microBeatCount。
- 无 microBeats 时旧 prompt 不受影响。
- 正文生成质量门禁能记录 microBeat coverage diagnostics。

## 8. P5：最小状态包

状态：planned

目标：根据结构化参与者和场景，只召回当前章节需要的状态，减少 token 浪费和状态混乱。

### MDSM-P5-001：collect_state_slice Tool / Service

任务：

- 输入 chapterId、chapterNo、participants、locations、items、foreshadowIds。
- 从 CharacterStateSnapshot 读取相关角色最新状态。
- 从 RelationshipEdge 读取参与者之间关系。
- 从 TimelineEvent 读取当前章之前的已确认事件和本章 planned 事件。
- 从 LorebookEntry 读取地点、物品、规则。
- 从 ForeshadowTrack 读取当前窗口伏笔。

验收：

- 不返回未来章节事实。
- planned 与 verified 分层输出。
- 不从自然语言里猜人物重要性。
- sourceTrace 完整。

### MDSM-P5-002：GenerateChapterService 接入状态包

任务：

- 从 `craftBrief.sceneBeats`、`craftBrief.microBeats`、SceneCard participants 收集结构化参与者。
- 调用状态包服务。
- 写入 retrievalPayload。

验收：

- retrievalPayload 包含 stateSlice diagnostics。
- 参与者为空时返回明确 warnings，不编造角色。
- 现有正文生成不受影响。

### MDSM-P5-003：PromptBuilder 增加【最小状态包】

任务：

- 独立展示角色当前位置、技能/物品、关系、知情范围、地点规则、有效威胁。
- 与【硬事实】、【本章计划时间线】分层。

验收：

- prompt 中不会把 planned 事件误写为 verified fact。
- 每条状态有 sourceTrace 或来源说明。
- PromptBuilder 单元测试覆盖状态包格式。

## 9. P6：前端工作台

状态：planned

目标：让用户能真实使用市场观察、拆文、素材库和情节点树，而不是只靠 Agent 隐式产物。

### MDSM-P6-001：市场观察面板

任务：

- 新增市场观察列表、详情、创建和编辑。
- 竞品书单可挂在一次 MarketSnapshot 下。
- 展示“首版不自动抓取第三方平台”的说明。

验收：

- UI 可录入平台、题材、字数范围、观察摘要、竞品元信息。
- 不保存正文。

### MDSM-P6-002：拆文工作台

任务：

- 展示 DeconstructionNote。
- 支持从用户笔记生成故事素材预览。
- 展示 LLM rubric 风险。

验收：

- 用户能看出“原始笔记”和“抽象素材”的区别。
- rejected candidates 不可写入。

### MDSM-P6-003：故事素材库面板

任务：

- 按 materialType、platformTarget、genreTags、status 筛选。
- 卡片展示结构摘要、适用条件、风险。
- 支持试配当前卷/当前章。

验收：

- 试配只读，不写库。
- 选择结果能作为 Agent 后续步骤输入。

### MDSM-P6-004：情节点树编辑器

任务：

- 在章节详情或执行卡面板中展示 microBeats。
- 支持生成、校验、审批写入。
- 显示动作密度、状态变化覆盖和缺口。

验收：

- 不把 microBeats 展示成正文。
- 用户能查看每个情节点影响了哪些状态。

## 10. P7：测试、评测与 Docker 验证

状态：planned

目标：保证新增链路不会引入低质量 fallback、跨项目越权、语义硬判或正文污染。

### 单元测试

- StoryMaterial normalizer：
  - 缺 structure 失败。
  - plot_unit 缺升级链失败。
  - microbeat_tree 缺动作/阻力/结果失败。

- Deconstruction tools：
  - LLM timeout 失败。
  - 返回数量不足失败。
  - 字段缺失失败。
  - rejected 不可 persist。

- select_story_materials：
  - ID 不存在失败。
  - 数量上限生效。
  - 不按关键词硬选素材。

- microBeats：
  - 缺 participants 失败。
  - 缺 stateDelta warning 或失败，按链路模式区分。
  - drafted 章节默认不覆盖。

- collect_state_slice：
  - 不返回未来章节事实。
  - 只返回结构化参与者相关状态。
  - planned/verified 分层。

### Planner / Eval 测试

- “根据我的拆文笔记生成剧情素材”
  - Plan 包含 generate_deconstruction_note_preview、validate、generate_story_material_preview、validate、persist。

- “用素材库给第一卷重排剧情单元”
  - Plan 包含 select_story_materials、generate_volume_outline_preview、generate_story_units_preview 或现有等价上游、逐章细纲链路。

- “把第 3 章细化成 20 个情节点”
  - Plan 包含 resolve_chapter、collect context、generate_chapter_microbeat_preview、validate、persist。

- “写第 3 章”
  - 不误触拆文链路；只走正文生成。

### Docker Compose 验证

按项目要求使用根目录 Docker Compose：

```bash
docker compose ps
docker compose down
docker compose up -d --build
```

真实验收场景：

1. 创建市场观察和 3 个竞品元信息。
2. 导入一份用户自己的拆文笔记。
3. 生成并审批 StoryMaterial。
4. 为某一卷选择素材并生成卷纲/章节细纲预览。
5. 为其中一章生成 microBeats。
6. 审批写入 `Chapter.craftBrief`。
7. 生成正文，检查 promptDebug、retrievalPayload、qualityGate 中有素材引用、microBeat coverage 和 stateSlice diagnostics。

## 11. 推荐实施顺序

建议按以下顺序推进：

1. MDSM-P1-001：先建数据模型和 migration。
2. MDSM-P1-002：补资源 API。
3. MDSM-P2-001 到 P2-006：打通拆文笔记到故事素材的 Agent 链路。
4. MDSM-P3-001：新增素材选择工具。
5. MDSM-P3-002 / P3-003：接入卷纲和单章细纲。
6. MDSM-P4-001 到 P4-005：新增情节点树和正文 prompt 接入。
7. MDSM-P5-001 到 P5-003：做最小状态包。
8. MDSM-P6：补前端工作台。
9. MDSM-P7：做全量测试和 Docker 验证。

## 12. 回归风险

| 风险 | 影响 | 处理 |
|---|---|---|
| 素材库写入侵权内容 | 项目风险和正文复刻 | UI 提示、LLM rubric、只保存抽象结构、不保存完整竞品正文 |
| 新增素材链路让 Planner 误路由 | 普通写作任务被带去拆文 | 依赖结构化 context/requested task，不用自然语言关键词硬路由 |
| microBeats 破坏旧 craftBrief 校验 | 旧项目无法生成正文 | 首版可选，material-based 链路单独要求 |
| 状态包召回过窄 | 章节连续性断裂 | 质量报告暴露 diagnostics，允许用户补结构化参与者和场景卡 |
| 状态包召回过宽 | token 浪费 | 按 participants、locations、items、foreshadowIds 做确定性过滤 |
| LLM 成本升高 | 全链路变慢 | 拆文和素材生成是可审批资产，不在每次正文生成重复执行 |

## 13. 完成定义

本专项完成时，应满足：

- 用户能录入市场观察和竞品元信息。
- 用户能导入自己的拆文笔记并生成抽象故事素材。
- 故事素材能被 Agent 选择并接入卷纲和章节细纲。
- 章节执行卡能承载 microBeats，正文 prompt 能读取它们。
- 正文生成能基于结构化参与者获取最小状态包。
- 全链路保留审批、sourceTrace、质量报告和失败即失败策略。
- 不出现为了通过测试而硬编码样例、吞异常、补模板剧情、降低断言或绕过审批的实现。
