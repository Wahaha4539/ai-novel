import { Injectable, Optional } from '@nestjs/common';
import { RuleEngineService } from '../agent-rules/rule-engine.service';
import { SkillRegistryService } from '../agent-skills/skill-registry.service';
import { ImportAssetType, IMPORT_ASSET_TYPES } from '../agent-tools/tools/import-preview.types';
import type { ToolJsonSchema } from '../agent-tools/base-tool';
import type { ToolManifestExample, ToolManifestForPlanner, ToolParameterHint } from '../agent-tools/tool-manifest.types';
import { ToolRegistryService } from '../agent-tools/tool-registry.service';
import { LlmGatewayService } from '../llm/llm-gateway.service';
import { DEFAULT_LLM_TIMEOUT_MS } from '../llm/llm-timeout.constants';
import { AgentContextV2 } from './agent-context-builder.service';
import type { ImportPreviewModeDto } from './dto/create-agent-plan.dto';
import { AgentPlannerGraphService } from './planner-graph/agent-planner-graph.service';
import { PlanValidatorService } from './planner-graph/plan-validator.service';
import {
  appendPlannerGraphNode,
  createAgentPlannerGraphInitialState,
  type AgentPlannerGraphState,
  type OutlineChapterCountSource,
  type RouteDecision,
  type SelectedToolBundle,
} from './planner-graph/planner-graph.state';
import { PLATFORM_PLANNING_PROFILE_PLANNER_GUIDANCE } from './planner-graph/platform-planning-guidance';
import { ToolBundleRegistry } from './planner-graph/tool-bundles';

export interface AgentPlanStepSpec {
  id?: string;
  stepNo: number;
  name: string;
  purpose?: string;
  tool: string;
  mode: 'act';
  requiresApproval: boolean;
  args: Record<string, unknown>;
  dependsOn?: string[];
  produces?: string[];
  runIf?: AgentStepCondition;
  onFailure?: { strategy: 'replan' | 'ask_user' | 'fail_fast' | 'skip'; reason: string };
}

export interface AgentStepCondition {
  ref: string;
  operator: 'exists' | 'not_exists' | 'truthy' | 'falsy' | 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte';
  value?: unknown;
}

export interface AgentPlanSpec {
  schemaVersion?: 2;
  understanding?: string;
  userGoal?: string;
  targetArtifacts?: string[];
  taskType: string;
  confidence?: number;
  summary: string;
  assumptions: string[];
  missingInfo?: Array<{ field: string; reason: string; canResolveByTool: boolean; resolverTool?: string }>;
  requiredContext?: Array<{ name: string; reason: string; source: 'agent_context' | 'resolver' | 'tool' | 'user' }>;
  risks: string[];
  steps: AgentPlanStepSpec[];
  requiredApprovals: Record<string, unknown>[];
  riskReview?: { riskLevel: 'low' | 'medium' | 'high'; reasons: string[]; requiresApproval: boolean; approvalMessage: string };
  userVisiblePlan?: { summary: string; bullets: string[]; hiddenTechnicalSteps?: boolean };
  plannerDiagnostics?: Record<string, unknown>;
}

interface PlannerLlmBudget {
  used: number;
  max: number;
  failures: Array<{ stage: string; message: string }>;
}

interface PlannerOutputDefaults {
  taskType: string;
  summary: string;
  assumptions: string[];
  risks: string[];
}

const AGENT_PLANNER_MAX_TOKENS = 12000;

export interface AgentPlanWithToolsInput {
  goal: string;
  context?: AgentContextV2;
  route?: RouteDecision;
  selectedBundle?: SelectedToolBundle;
  selectedTools: ToolManifestForPlanner[];
}

interface PlannerToolScope {
  route?: RouteDecision;
  selectedBundle?: SelectedToolBundle;
  selectedTools?: ToolManifestForPlanner[];
}

interface PlannedMissingChapterWriteTarget {
  volumeNo: number;
  chapterNo: number;
  chapterCount: number;
}

type AgentContextPromptPayload = Omit<AgentContextV2, 'availableTools'>;

interface PlannerPromptToolManifest extends Omit<ToolManifestForPlanner, 'inputSchema' | 'outputSchema' | 'parameterHints' | 'examples'> {
  inputSchema?: ToolJsonSchema;
  outputFields?: string[];
  parameterHints?: Record<string, ToolParameterHint>;
  examples?: ToolManifestExample[];
}

const IMPORT_TARGET_TOOL_BY_ASSET_TYPE: Partial<Record<ImportAssetType, string>> = {
  projectProfile: 'generate_import_project_profile_preview',
  characters: 'generate_import_characters_preview',
  worldbuilding: 'generate_import_worldbuilding_preview',
  writingRules: 'generate_import_writing_rules_preview',
};

const IMPORT_TARGET_ASSET_BY_TOOL = new Map<string, ImportAssetType>(
  Object.entries(IMPORT_TARGET_TOOL_BY_ASSET_TYPE).flatMap(([assetType, tool]) => (tool ? [[tool, assetType as ImportAssetType]] : [])),
);

const BUILD_IMPORT_BRIEF_TOOL = 'build_import_brief';
const LEGACY_IMPORT_OUTLINE_TOOL = 'generate_import_outline_preview';
const CROSS_TARGET_CONSISTENCY_CHECK_TOOL = 'cross_target_consistency_check';
const GENERATE_OUTLINE_PREVIEW_TOOL = 'generate_outline_preview';
const GENERATE_VOLUME_OUTLINE_PREVIEW_TOOL = 'generate_volume_outline_preview';
const GENERATE_STORY_UNITS_PREVIEW_TOOL = 'generate_story_units_preview';
const GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL = 'generate_chapter_outline_preview';
const MERGE_CHAPTER_OUTLINE_PREVIEWS_TOOL = 'merge_chapter_outline_previews';
const SEGMENT_CHAPTER_OUTLINE_BATCHES_TOOL = 'segment_chapter_outline_batches';
const GENERATE_CHAPTER_OUTLINE_BATCH_PREVIEW_TOOL = 'generate_chapter_outline_batch_preview';
const MERGE_CHAPTER_OUTLINE_BATCH_PREVIEWS_TOOL = 'merge_chapter_outline_batch_previews';
const PERSIST_VOLUME_OUTLINE_TOOL = 'persist_volume_outline';
const PERSIST_OUTLINE_TOOL = 'persist_outline';
const PERSIST_STORY_UNITS_TOOL = 'persist_story_units';
const PERSIST_VOLUME_CHARACTER_CANDIDATES_TOOL = 'persist_volume_character_candidates';
const GENERATE_TIMELINE_PREVIEW_TOOL = 'generate_timeline_preview';
const ALIGN_CHAPTER_TIMELINE_PREVIEW_TOOL = 'align_chapter_timeline_preview';
const VALIDATE_TIMELINE_PREVIEW_TOOL = 'validate_timeline_preview';
const GENERATE_CHAPTER_CRAFT_BRIEF_PREVIEW_TOOL = 'generate_chapter_craft_brief_preview';
const VALIDATE_CHAPTER_CRAFT_BRIEF_TOOL = 'validate_chapter_craft_brief';
const CHAPTER_QUALITY_PIPELINE_TRIGGER_TOOLS = new Set(['write_chapter', 'rewrite_chapter']);
const CHAPTER_QUALITY_PIPELINE_TOOL_NAMES = [
  'polish_chapter',
  'fact_validation',
  'auto_repair_chapter',
  'extract_chapter_facts',
  'rebuild_memory',
  'review_memory',
];
const AGENT_PLANNER_GRAPH_ENABLED = 'AGENT_PLANNER_GRAPH_ENABLED';
const MERGE_PREVIEW_ARG_BY_ASSET_TYPE: Record<ImportAssetType, string> = {
  projectProfile: 'projectProfilePreview',
  outline: 'outlinePreview',
  characters: 'charactersPreview',
  worldbuilding: 'worldbuildingPreview',
  writingRules: 'writingRulesPreview',
};

const IMPORT_TARGET_STEP_NAME_BY_ASSET_TYPE: Record<ImportAssetType, string> = {
  projectProfile: '生成项目资料导入预览',
  outline: '生成剧情大纲导入预览',
  characters: '生成角色导入预览',
  worldbuilding: '生成世界设定导入预览',
  writingRules: '生成写作规则导入预览',
};

export class AgentPlannerFailedError extends Error {
  constructor(message: string, readonly diagnostics: Record<string, unknown>) {
    super(message);
    this.name = 'AgentPlannerFailedError';
  }
}

export class AgentPlannerClarificationRequiredError extends Error {
  constructor(readonly route: RouteDecision) {
    const questions = route.ambiguity?.questions?.join('; ') || '请补充任务边界。';
    super(`Agent Planner Graph route needs clarification for ${route.domain}:${route.intent}: ${questions}`);
    this.name = 'AgentPlannerClarificationRequiredError';
  }
}

/**
 * Agent Planner 负责把用户自然语言目标转换为受控 JSON Plan。
 * taskType 和步骤编排由 LLM 根据用户目标与 Tool Schema 决定；后端只校验工具白名单、审批和引用边界。
 */
@Injectable()
export class AgentPlannerService {
  constructor(
    private readonly skills: SkillRegistryService,
    private readonly tools: ToolRegistryService,
    private readonly rules: RuleEngineService,
    private readonly llm: LlmGatewayService,
    @Optional() private readonly plannerGraph?: AgentPlannerGraphService,
    @Optional() private readonly planValidator?: PlanValidatorService,
  ) {}

  async createPlan(goal: string, context?: AgentContextV2): Promise<AgentPlanSpec> {
    const defaults = this.createOutputDefaults(goal);
    const llmBudget: PlannerLlmBudget = { used: 0, max: this.rules.getPolicy().limits.maxLlmCalls, failures: [] };
    try {
      if (this.plannerGraph && this.isGraphPlannerEnabled()) return await this.createGraphWrappedPlan(goal, defaults, llmBudget, context);
      return await this.createLlmPlan(goal, defaults, llmBudget, context);
    } catch (error) {
      if (error instanceof AgentPlannerFailedError || error instanceof AgentPlannerClarificationRequiredError) throw error;
      const failures = [...llmBudget.failures, this.failureDetail('planner_failed', error)];
      const diagnostics = { llmCalls: llmBudget.used, maxLlmCalls: llmBudget.max, failures };
      throw new AgentPlannerFailedError(`Agent Planner 生成高质量计划失败：${JSON.stringify(diagnostics)}`, diagnostics);
    }
  }

  /** 只提供非语义字段的默认展示文案，不参与 taskType 判定，也不会作为可执行计划回退。 */
  private createOutputDefaults(goal: string): PlannerOutputDefaults {
    return {
      taskType: 'general',
      summary: `处理目标：${goal}`,
      assumptions: ['Plan 阶段只生成可审批计划和只读预览。'],
      risks: this.rules.listHardRules(),
    };
  }

  async createPlanWithTools(input: AgentPlanWithToolsInput): Promise<AgentPlanSpec> {
    const defaults = this.createOutputDefaults(input.goal);
    const llmBudget: PlannerLlmBudget = { used: 0, max: this.rules.getPolicy().limits.maxLlmCalls, failures: [] };
    try {
      return await this.createLlmPlan(input.goal, defaults, llmBudget, input.context, {
        route: input.route,
        selectedBundle: input.selectedBundle,
        selectedTools: input.selectedTools,
      });
    } catch (error) {
      const failures = [...llmBudget.failures, this.failureDetail('planner_failed', error)];
      const diagnostics = { llmCalls: llmBudget.used, maxLlmCalls: llmBudget.max, failures, ...this.plannerScopeDiagnostics(input) };
      throw new AgentPlannerFailedError(`Agent Planner 生成高质量计划失败：${JSON.stringify(diagnostics)}`, diagnostics);
    }
  }

  private isGraphPlannerEnabled(): boolean {
    const rawValue = process.env[AGENT_PLANNER_GRAPH_ENABLED];
    const value = rawValue?.trim().toLowerCase();
    if (value) return value === '1' || value === 'true' || value === 'yes' || value === 'on';
    if (rawValue !== undefined) return false;
    return process.env.NODE_ENV?.trim().toLowerCase() !== 'production';
  }

  private async createGraphWrappedPlan(goal: string, defaults: PlannerOutputDefaults, llmBudget: PlannerLlmBudget, context?: AgentContextV2): Promise<AgentPlanSpec> {
    let graphState = createAgentPlannerGraphInitialState({ goal, context, defaults });
    graphState = this.mergeGraphState(graphState, await this.classifyRouteWithLlm(goal, context, llmBudget, graphState));
    this.requireGraphRoute(graphState);

    const registry = new ToolBundleRegistry(this.tools);
    graphState = this.mergeGraphState(graphState, this.selectToolBundleFromLlmRoute(registry, graphState));
    const selectedRoute = this.requireGraphRoute(graphState);
    if (!graphState.selectedBundle || !graphState.selectedTools?.length) {
      throw new Error(`Agent Planner Graph selected no tools for route ${selectedRoute.domain}:${selectedRoute.intent}`);
    }

    const plan = await this.createLlmPlan(goal, defaults, llmBudget, context, {
      route: graphState.route,
      selectedBundle: graphState.selectedBundle,
      selectedTools: graphState.selectedTools,
    });
    graphState = this.mergeGraphState(graphState, {
      plan,
      diagnostics: appendPlannerGraphNode(graphState.diagnostics, {
        name: 'domainPlanner',
        status: 'ok',
        detail: `${graphState.selectedBundle.bundleName} plan=${plan.taskType}`,
      }),
    });
    return this.withGraphDiagnostics(plan, graphState);
  }

  private async classifyRouteWithLlm(
    goal: string,
    context: AgentContextV2 | undefined,
    llmBudget: PlannerLlmBudget,
    state: AgentPlannerGraphState,
  ): Promise<Partial<AgentPlannerGraphState>> {
    const registry = new ToolBundleRegistry(this.tools);
    const routeOptions = registry.listDefinitions().map((definition) => ({
      bundleName: definition.name,
      domain: definition.domain,
      intents: definition.intents,
      strictToolNames: definition.strictToolNames,
      optionalToolNames: definition.optionalToolNames ?? [],
      deniedToolNames: definition.deniedToolNames ?? [],
      plannerGuidance: definition.plannerGuidance,
    }));
    this.consumeLlmCall(llmBudget, 'route_classification');
    const { data, result } = await this.llm.chatJson<unknown>(
      [
        {
          role: 'system',
          content: [
            'You are the CreativeAgent semantic router. Output strict JSON only.',
            'You, not backend keyword rules, decide the route from the user goal and structured context.',
            'Do not use deterministic keyword matching. Decide the creative intent from meaning.',
            'For numeric language such as "chapter 3", "3 chapters", "target 50 chapters", or "split into 50 chapters", decide whether it means chapterNo, chapterCount, volume-scale planning, story-unit allocation, or chapter-outline splitting. Return that decision as structured fields only.',
            'Do not classify a request as outline:split_volume_to_chapters unless the user wants chapter outlines, chapter planning, or explicit splitting into per-chapter outlines. A target chapter count for a volume outline or story-unit plan is not by itself a chapter-outline request.',
            'Return targetArtifacts as short descriptive identifiers for the durable assets the user wants delivered, not as values selected from a backend enum.',
            'Do not rely on backend code to interpret a targetArtifact string. If an asset persistence boundary is unclear, set ambiguity.needsClarification=true and ask the user.',
            'Choose domain and intent only from the provided routeOptions. If the goal is ambiguous, set ambiguity.needsClarification=true and ask short questions.',
            'When clarification would naturally be answered from a few explicit options, return ambiguity.choices with concise user-facing labels and structured payload that states the clarified route fields. Do not rely on backend code to invent those options.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify(
            {
              userGoal: goal,
              agentContext: this.contextForPrompt(context, { lightweight: true }),
              routeOptions,
              outputContract: {
                domain: 'one routeOptions[].domain',
                intent: 'one routeOptions[].intents[] for that domain',
                confidence: 'number between 0 and 1',
                reasons: ['string'],
                targetArtifacts: ['short descriptive asset identifier strings chosen by the LLM from the goal and tool manifests'],
                volumeNo: 'optional positive integer if the LLM can determine it',
                chapterNo: 'optional positive integer if the LLM can determine it',
                chapterCountSource: 'optional: context_volume | generated_volume | user_explicit | planner_unspecified',
                routeHints: {
                  contextChapterCount: 'optional positive integer copied from agentContext volumes when relevant',
                  fallbackChapterCount: 'optional positive integer only when the LLM explicitly wants a fallback hint',
                  chapterCountSource: 'optional source enum',
                },
                needsApproval: 'optional boolean',
                needsPersistence: 'optional boolean',
                ambiguity: {
                  needsClarification: 'boolean',
                  questions: ['string'],
                  choices: [
                    {
                      id: 'optional stable string',
                      label: 'short user-facing option',
                      payload: 'optional structured clarification payload',
                    },
                  ],
                },
              },
            },
            null,
            2,
          ),
        },
      ],
      { appStep: 'agent_planner.route', maxTokens: 2000, timeoutMs: DEFAULT_LLM_TIMEOUT_MS, retries: 1, temperature: 0 },
    );
    const route = this.normalizeLlmRouteDecision(data, routeOptions);
    return {
      route,
      diagnostics: appendPlannerGraphNode(state.diagnostics, {
        name: 'llmRouteClassifier',
        status: 'ok',
        detail: `${route.domain}:${route.intent} confidence=${route.confidence} model=${result.model}`,
      }),
    };
  }

  private selectToolBundleFromLlmRoute(registry: ToolBundleRegistry, state: AgentPlannerGraphState): Partial<AgentPlannerGraphState> {
    if (!state.route) throw new Error('selectToolBundleFromLlmRoute requires route decision');
    const selectedBundle = state.context?.session?.guided?.currentStep
      ? registry.resolveBundle('guided.step')
      : registry.resolveForRoute(state.route, state.context);
    const selectedTools = registry.listManifestsForBundle(selectedBundle);
    const allTools = registry.listAllManifestsForPlanner();
    const selectedToolNames = selectedTools.map((tool) => tool.name);
    const allowedToolNames = [...new Set([...selectedBundle.strictToolNames, ...selectedBundle.optionalToolNames])];
    const selectedToolsChars = this.manifestChars(selectedTools);
    const allToolsChars = this.manifestChars(allTools);
    return {
      selectedBundle,
      selectedTools,
      diagnostics: {
        ...appendPlannerGraphNode(state.diagnostics, {
          name: 'selectToolBundle',
          status: 'ok',
          detail: `${selectedBundle.bundleName} selectedTools=${selectedTools.length}`,
        }),
        selectedToolCount: selectedTools.length,
        allToolCount: allTools.length || registry.registeredToolCount(),
        route: {
          domain: state.route.domain,
          intent: state.route.intent,
          confidence: state.route.confidence,
          targetArtifacts: state.route.targetArtifacts,
        },
        toolBundleName: selectedBundle.bundleName,
        selectedToolNames,
        allowedToolNames,
        selectedToolsChars,
        allToolsChars,
        promptChars: selectedToolsChars,
      },
    };
  }

  private normalizeLlmRouteDecision(data: unknown, routeOptions: Array<{ domain: string; intents: string[] }>): RouteDecision {
    const record = this.asRecord(data);
    const domain = typeof record.domain === 'string' ? record.domain.trim() : '';
    const intent = typeof record.intent === 'string' ? record.intent.trim() : '';
    const matchingOption = routeOptions.find((option) => option.domain === domain && option.intents.includes(intent));
    if (!matchingOption) throw new Error(`LLM route classifier returned unsupported route ${domain}:${intent}.`);
    const confidence = Number(record.confidence);
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      throw new Error('LLM route classifier returned invalid confidence.');
    }
    const reasons = this.nonEmptyStringArray(record.reasons);
    if (!reasons.length) throw new Error('LLM route classifier returned no reasons.');
    const ambiguityRecord = this.asRecord(record.ambiguity);
    const ambiguity = Object.keys(ambiguityRecord).length
      ? {
          needsClarification: Boolean(ambiguityRecord.needsClarification),
          questions: this.nonEmptyStringArray(ambiguityRecord.questions),
          choices: this.normalizeClarificationChoices(ambiguityRecord.choices),
        }
      : undefined;
    if (ambiguity && ambiguity.needsClarification && !ambiguity.questions.length) {
      throw new Error('LLM route classifier ambiguity requires at least one question.');
    }
    const routeHintsRecord = this.asRecord(record.routeHints);
    const routeHints = Object.keys(routeHintsRecord).length
      ? this.removeUndefinedArgs({
          contextChapterCount: this.optionalPositiveInt(routeHintsRecord.contextChapterCount, 'routeHints.contextChapterCount'),
          fallbackChapterCount: this.optionalPositiveInt(routeHintsRecord.fallbackChapterCount, 'routeHints.fallbackChapterCount'),
          chapterCountSource: this.optionalChapterCountSource(routeHintsRecord.chapterCountSource, 'routeHints.chapterCountSource'),
        }) as RouteDecision['routeHints']
      : undefined;
    const route: RouteDecision = {
      domain: domain as RouteDecision['domain'],
      intent,
      confidence,
      reasons,
    };
    const targetArtifacts = this.normalizeTargetArtifacts(record.targetArtifacts);
    const volumeNo = this.optionalPositiveInt(record.volumeNo, 'volumeNo');
    const chapterNo = this.optionalPositiveInt(record.chapterNo, 'chapterNo');
    const chapterCountSource = this.optionalChapterCountSource(record.chapterCountSource, 'chapterCountSource');
    if (targetArtifacts.length) route.targetArtifacts = targetArtifacts;
    if (volumeNo) route.volumeNo = volumeNo;
    if (chapterNo) route.chapterNo = chapterNo;
    if (chapterCountSource) route.chapterCountSource = chapterCountSource;
    if (routeHints && Object.keys(routeHints).length) route.routeHints = routeHints;
    if (typeof record.needsApproval === 'boolean') route.needsApproval = record.needsApproval;
    if (typeof record.needsPersistence === 'boolean') route.needsPersistence = record.needsPersistence;
    if (ambiguity) route.ambiguity = ambiguity;
    return route;
  }

  private mergeGraphState(state: AgentPlannerGraphState, update: Partial<AgentPlannerGraphState>): AgentPlannerGraphState {
    return { ...state, ...update, diagnostics: update.diagnostics ?? state.diagnostics };
  }

  private requireGraphRoute(state: AgentPlannerGraphState): RouteDecision {
    if (!state.route) throw new Error('Agent Planner Graph did not classify a route');
    if (state.route.ambiguity?.needsClarification || state.route.confidence < 0.5) {
      throw new AgentPlannerClarificationRequiredError(state.route);
    }
    return state.route;
  }

  private withGraphDiagnostics(plan: AgentPlanSpec, graphState: AgentPlannerGraphState): AgentPlanSpec {
    const legacyDiagnostics = plan.plannerDiagnostics ?? {};
    const scopeDiagnostics = this.plannerScopeDiagnostics({
      route: graphState.route,
      selectedBundle: graphState.selectedBundle,
      selectedTools: graphState.selectedTools,
    });
    const graphPromptBudget = this.removeUndefinedArgs({
      selectedToolsChars: graphState.diagnostics.selectedToolsChars,
      allToolsChars: graphState.diagnostics.allToolsChars,
    });
    const promptBudget = this.mergeDiagnosticsObjects(
      this.asOptionalRecord(legacyDiagnostics.promptBudget),
      this.asOptionalRecord(scopeDiagnostics.promptBudget),
      Object.keys(graphPromptBudget).length ? graphPromptBudget : undefined,
    );
    return {
      ...plan,
      plannerDiagnostics: {
        ...legacyDiagnostics,
        ...scopeDiagnostics,
        source: 'langgraph_supervisor',
        legacySource: legacyDiagnostics.source,
        graphVersion: graphState.diagnostics.graphVersion,
        graphNodes: graphState.diagnostics.nodes,
        ...(promptBudget ? { promptBudget } : {}),
      },
    };
  }

  private async createLlmPlan(goal: string, defaults: PlannerOutputDefaults, llmBudget: PlannerLlmBudget, context?: AgentContextV2, toolScope?: PlannerToolScope): Promise<AgentPlanSpec> {
    const tools = toolScope?.selectedTools?.length
      ? toolScope.selectedTools.map((tool) => this.compactToolManifestForPrompt(tool))
      : this.toolManifestsForPrompt();
    const promptContext = this.contextForPrompt(context, { lightweight: Boolean(toolScope?.route) });
    const availableTaskTypes = this.listTaskTypes();
    const skills = this.skills.list();
    const hardRules = this.rules.listHardRules();

    const messages = [
      {
        role: 'system' as const,
        content: [
          '你是 CreativeAgent Planner。你只能输出严格 JSON，不要 Markdown。',
          '当前用户选择的是 Agent 工作台 Plan 模式：只生成可审批计划和只读预览，不执行写入。',
          'taskType 必须由你根据 userGoal 语义判断，并且只能从 availableTaskTypes 中选择；不要依赖后端关键词分类。',
          '你不能编造工具，steps[].tool 必须来自 Available Tools。',
          '不要编造 projectId、volumeId、chapterId、characterId、draftId、lorebookEntryId、memoryChunkId。',
          '如果用户说“第十二章”“下一章”“当前章”“男主”等自然语言引用，必须先调用合适 resolver，除非 AgentContext.session 已有明确无歧义 ID。',
          '注意：outputContract.steps[].mode 是后端计划步骤字段，固定填 act；它不代表当前 UI 的 Plan/Act 开关。',
          'Plan 阶段不写正式业务表；运行时会用 mode=plan 只执行无副作用预览步骤，所有真实副作用必须等用户切到 Act 并审批后才允许。',
          '你需要根据 Available Tools 的 whenToUse/whenNotToUse/parameterHints/idPolicy 自主编排步骤和 args。',
          '导入类任务不是固定全量流程。用户指定目标产物时，build_import_preview.args.requestedAssetTypes 必须只包含用户明确要求的资产：projectProfile、outline、characters、worldbuilding、writingRules；例如只要故事大纲就只传 ["outline"]。',
          '导入类任务如果 agentContext.session.requestedAssetTypes 存在，它是最高优先级的结构化目标产物范围；只能为这些目标产物生成预览，不能因为有上传文档就扩成全套导入。',
          '导入预览模式由 agentContext.session.importPreviewMode 控制：quick 优先 build_import_preview；deep 优先分目标 generate_import_*_preview；auto 在单目标/双目标时走 deep，多目标时走 quick。',
          'outline/剧情大纲导入必须使用 build_import_preview，范围只包括 projectProfile.outline 和 volumes；不要使用 generate_import_outline_preview，也不要生成 chapters/章节细纲。',
          '导入分目标优先链路：read_source_document -> analyze_source_text -> build_import_brief（若可用） -> 按 requestedAssetTypes 调用已注册且非 outline 的 generate_import_*_preview 专用工具 -> merge_import_previews -> cross_target_consistency_check（若可用） -> validate_imported_assets -> persist_project_assets。',
          '如果某个 generate_import_*_preview 专用工具未出现在 Available Tools，或目标范围包含 outline，使用 build_import_preview fallback；fallback 的 requestedAssetTypes 仍必须等于用户选择的目标范围。',
          '只要导入预览未来可写入，计划中必须包含 persist_project_assets，且它必须是需要审批的写入步骤；validate_imported_assets 必须读取 merge_import_previews 或 build_import_preview 的统一预览输出。',
          '可引用上下文：{{context.session.currentProjectId}}、{{context.session.currentChapterId}}、{{context.session.currentDraftId}}、{{context.session.currentDraftVersion}}、{{context.session.selectedText}}、{{context.session.selectedRange}}、{{context.session.selectedParagraphRange}}、{{context.session.passageRevision.previewId}}、{{context.session.passageRevision.previousReplacementText}}、{{context.session.passageRevision.previousEditSummary}}、{{context.project.defaultWordCount}}、{{context.attachments.0}}、{{context.attachments.0.url}}、{{context.session.guided.currentStep}}、{{context.session.guided.currentStepData}}。',
          '当 sourcePage=editor_passage_agent 且 selectionIntent=chapter_passage_revision，同时具备 selectedText、selectedRange、currentDraftId、currentDraftVersion 时，taskType 必须优先选择 chapter_passage_revision，并使用 revise_chapter_passage_preview -> apply_chapter_passage_revision 的局部链路。',
          '当 editor_passage_agent 的上下文里存在 passageRevision.previewId 或 previousReplacementText，说明用户正在对上一版局部修订预览继续反馈；应继续沿用同一 selectedRange / selectedText / draftId，并把这些字段传给 revise_chapter_passage_preview.context.previousPreview，支持“保留第二句，其他重写”这类基于上一版预览的细化反馈。',
          'editor_passage_agent 选区任务默认只改选区，不得误规划为整章 rewrite_chapter 或整章 polish_chapter；只有用户明确说“整章润色 / 整章重写 / 全章重写 / 不沿用旧稿重写整章”时，才转向整章工具。',
          '如果 editor_passage_agent 缺少 selectedRange、selectedText、currentDraftId 或 currentDraftVersion，不要编造选区参数；改用非 passage 的 revision 路线，或在 missingInfo 中要求重新选择。',
          '如果 agentContext.session.guided.currentStep 存在，说明用户正在创作引导页；当前步骤问答优先选择 guided_step_consultation，当前步骤生成优先选择 guided_step_generate，确认保存/写入优先选择 guided_step_finalize，不要误判成普通章节正文写作。',
          'Planner 可以用 targetArtifacts 结构化表达用户真正要交付的资产；这些值由 LLM 自己按上下文和工具 manifest 命名，不来自后端枚举，后端也不会按某个 targetArtifacts 字符串强制业务工具。',
          'outline_design 中，使用具体工具 manifest 判断交付物：卷级规划用 generate_volume_outline_preview -> persist_volume_outline；单元故事用 generate_story_units_preview -> persist_story_units；章节细纲可在 targetArtifacts 中命名为 chapterOutline；单个明确目标章节细纲用 generate_chapter_outline_preview -> persist_outline；多章或整卷章节细纲逐章 generate_chapter_outline_preview 后再 merge_chapter_outline_previews -> persist_outline。',
          'Role-expansion story-unit rule: when your LLM understanding is that the user wants to create or expand recurring/important roles and integrate them into story units, do not satisfy the goal with generate_story_units_preview alone. First generate or refresh volume.narrativePlan.characterPlan.newCharacterCandidates with generate_volume_outline_preview, pass {{steps.X.output.volume}} into generate_story_units_preview, and keep the role-candidate generation as its own visible plan step.',
          '如果计划要把角色候选写入正式 Character 表，必须由 LLM 在步骤中显式选择 persist_volume_character_candidates，并说明候选来源；该工具 args 必须包含 approveAll=true 或 approvedCandidateIds/approvedCandidateNames。',
          ...PLATFORM_PLANNING_PROFILE_PLANNER_GUIDANCE,
          'HIGHER PRIORITY chapter-outline scope rule: “重写第一卷的章节细纲 / 重写章节细纲 / 重新生成章节细纲” means replace chapter outlines only. It does not mean “重写卷纲”, “重新拆分章节结构”, “重写单元故事”, or “改变章数”.',
          '当一个 outline_design 同时交付多个资产时，按工具输入依赖顺序编排：上游卷级规划先于单元故事，单元故事先于章节细纲，产生候选的大纲写入先于正式角色写入；不要把写正文任务误判为大纲任务，也不要把大纲任务误判为写正文。',
          '凡是规划 split_volume_to_chapters 且 routeDecision.chapterNo 存在，必须只生成该目标章节的 generate_chapter_outline_preview，并让 persist_outline 直接引用该单章预览；不要把 1 个单章预览交给 merge_chapter_outline_previews。当 routeDecision.chapterNo 不存在且能确定 chapterCount=N，必须显式返回 N 个 generate_chapter_outline_preview 步骤，chapterNo 从 1 到 N 连续；merge_chapter_outline_previews.args.previews 必须按顺序包含这 N 个步骤的输出引用。不要省略为“批量生成”或等待后端展开。',
          'CURRENT chapter-outline rule: use the single-chapter chain for long chapter outlines too. Do not use segment_chapter_outline_batches, generate_chapter_outline_batch_preview, or merge_chapter_outline_batch_previews in planner-generated chapter-outline plans; dense craftBrief JSON must stay one chapter per LLM call.',
          'HIGHER PRIORITY character-candidate rule: do not add persist_volume_character_candidates just because an outline preview contains newCharacterCandidates. Only add it when the LLM plan has an explicit user-backed reason to persist candidates as formal Character records, or the user-selected structured context requests candidate persistence. If candidates come from generate_volume_outline_preview, persist the same preview with persist_volume_outline before persist_volume_character_candidates; if they come from merge_chapter_outline_previews, persist the same preview with persist_outline first.',
          'For single-chapter outline steps, chapter 2 and later should pass previousChapter from the immediately preceding generate_chapter_outline_preview output. The tool also collects earlier generated chapters from the same storyUnit via ToolContext.outputs and includes them in the prompt as previousUnitChapters, so do not try to collapse multiple chapters into one LLM call.',
          'If target chapterCount=N differs from the target volume chapterCount in inspect_project_context, first rebuild upstream planning: generate_volume_outline_preview(chapterCount=N) -> generate_story_units_preview(volumeOutline={{steps.X.output.volume}}, chapterCount=N), then pass that same volumeOutline and storyUnitPlan into every generate_chapter_outline_preview step and merge_chapter_outline_previews. This is a deterministic plan consistency requirement, not a creative-content judgment.',
          '章节细纲目标章数只能来自结构化计划字段或 agentContext.volumes[].chapterCount：普通请求默认使用已审批 Volume.chapterCount 和 Volume.narrativePlan.storyUnitPlan；只有用户明确要求重拆/改成 N 章/重新规划章数时，才在结构化 args.chapterCount=N 中表达，并先重建卷纲和 storyUnitPlan。routeDecision.routeHints.contextChapterCount 只是上下文提示，不是压过计划的权威值。',
          '用户要求从全书大纲、卷大纲、章节细纲、Chapter.craftBrief 或创作引导产物生成计划时间线时选择 timeline_plan，并使用 generate_timeline_preview -> validate_timeline_preview；除非用户明确要求审批后写入，不要加入 persist_timeline_events。',
          '用户要求“生成本书道具 / 道具体系 / 关键道具 / 线索物 / 物证 / 信物 / 装备 / 法器 / 遗物”等规划型目标时选择 prop_system_design，并使用 inspect_project_context -> collect_task_context -> generate_prop_system_preview -> validate_prop_system_preview -> validate_story_bible -> persist_story_bible；persist_story_bible 必须等待审批，不得写章节正文、改章节或持久化大纲。',
          'For prop_system_design book scope, "不要只给几个道具" is not an explicit numeric target. Unless the user gives a concrete prop count, omit targetTotalCount/maxStoryBibleCandidates and let generate_prop_system_preview use its defaults: 30 total prop slots and 15 Story Bible item candidates.',
          '用户明确说“写正文 / 生成正文 / 续写正文”才选择 chapter_write 或 multi_chapter_write；用户说“拆成场景 / 场景卡 / SceneCard”时选择 scene_card_planning。',
          '用户明确说“重写章节 / 重新生成章节 / 从头写 / 推倒重来 / 不沿用旧稿”时必须使用 rewrite_chapter；不要使用 polish_chapter。',
          '可引用前序步骤：{{steps.N.output.field}} 或 {{steps.step_id.output.field}}；不要引用当前或未来步骤。',
          '章节写作或修改必须保留用户给出的风格、氛围、字数、禁改项和剧情约束，例如“别改结局”。',
        ].join('\n'),
      },
      {
        role: 'user' as const,
        content: JSON.stringify(
          {
            userGoal: goal,
            agentContext: promptContext,
            ...this.plannerScopePromptPayload(toolScope),
            currentAgentMode: 'plan',
            stepModeContract: 'steps[].mode 固定为 act；Plan/Act 运行时模式由后端 AgentRuntimeService 注入，不由 LLM 决定。',
            availableTaskTypes,
            taskTypeGuidance: {
              chapter_write: '写某一章正文、章节内容、目标字数、续写正文；若明确要求重写旧章节，应使用 rewrite_chapter。',
              multi_chapter_write: '连续生成多章正文，例如接下来三章、第 1-5 章、多个指定章节；应优先使用 write_chapter_series，不要展开多个 write_chapter。默认设置 qualityPipeline=full，除非用户明确要求只要草稿。',
              chapter_polish: '润色、局部修改、改稿、优化文风、去 AI 味；不用于从头重写章节。',
              chapter_passage_revision: '当上下文来自 editor_passage_agent，且有 selectedText、selectedRange、currentDraftId、currentDraftVersion 时，使用 revise_chapter_passage_preview -> apply_chapter_passage_revision，只修改当前选区。可处理选区润色、压缩节奏、调整角色口吻、降低解释感、保留事实重写表达。若 context.session.passageRevision.previewId / previousReplacementText 存在，说明这是基于上一版 preview 的连续反馈；应继续沿用同一选区，并把 previousPreview 透传给 revise_chapter_passage_preview.context.previousPreview，支持“保留第二句，其他重写”等指令。不要误用 polish_chapter 或 rewrite_chapter；只有用户明确要求整章润色/整章重写时，才改走整章工具。若 selectedRange 或 currentDraftId 缺失，不要调用 passage 工具。',
              outline_design: [
                '设计大纲类资产。可以用 targetArtifacts 说明本次交付物，但这些值由 LLM 自己命名，不是后端枚举，也不会触发后端业务硬路由。',
                '卷级规划使用 generate_volume_outline_preview 并在审批后 persist_volume_outline；卷纲中可以带 characterPlan.newCharacterCandidates，但这不等于要写正式角色。',
                '单元故事使用 generate_story_units_preview 并在审批后 persist_story_units；如果它依赖本次新生成的卷级规划或角色候选，先生成并持久化同一份卷级规划。',
                '章节细纲可在 targetArtifacts 中命名为 chapterOutline；单个明确目标章节细纲使用 generate_chapter_outline_preview 后直接 persist_outline；多章或整卷章节细纲逐章使用 generate_chapter_outline_preview，再 merge_chapter_outline_previews 和 persist_outline；不要使用批次章节细纲工具，不要追加末尾 validate_outline。',
                'If the plan is to expand recurring/important roles and integrate them into story units, do not collapse the role work into storyUnitPlan prose. Generate volume-level role candidates with generate_volume_outline_preview first, then pass that generated volumeOutline to generate_story_units_preview.',
                '正式角色候选写入必须由 LLM 显式选择 persist_volume_character_candidates；args 必须包含 approveAll=true 或 approvedCandidateIds/approvedCandidateNames。',
                '多个资产同时存在时，按工具输入依赖顺序编排；如果某个资产不是用户目标，不要为了“顺手”写入它。',
              ].join(' '),
              outline_chapter_batching: 'For a structured single target chapter (routeDecision.chapterNo is present), use inspect_project_context -> one generate_chapter_outline_preview for that chapter -> persist_outline directly; do not call merge_chapter_outline_previews for one preview out of a larger volume chapterCount. For long chapter-outline work (chapterCount > 12, especially 60 chapters), do not use segmented batch tools. Ordinary multi-chapter or whole-volume chapter-outline rewrites use inspect_project_context -> one visible generate_chapter_outline_preview step per chapter for every target chapter -> merge_chapter_outline_previews -> persist_outline, reusing the target volume narrativePlan/storyUnitPlan from context. Only insert generate_volume_outline_preview/generate_story_units_preview when the user asks to rebuild upstream volume/story-unit planning, when the user explicitly changes chapterCount, or when the LLM plan needs fresh volume-level candidate sources for chapter outlines. If fresh volume-level candidates are part of the chapter-outline plan, pass that same volumeOutline and refreshed storyUnitPlan into every single-chapter preview so chapters can cite source=volume_candidate. Do not append terminal validate_outline. Do not add persist_volume_character_candidates to ordinary chapter-outline plans; formal Character writes require an explicit user-backed persistence reason or structured candidate-selection context, with approveAll=true or approvedCandidateIds/approvedCandidateNames. For ordinary chapter-outline requests, default to the target agentContext.volumes[].chapterCount and storyUnitPlan. If the user explicitly changes chapterCount so it differs from agentContext.volumes[].chapterCount, rebuild volumeOutline and storyUnitPlan first, then pass volumeOutline and storyUnitPlan into every single-chapter preview step and merge. Each single-chapter prompt automatically includes earlier generated outlines from the same storyUnit through ToolContext.outputs, while previousChapter should still reference the immediately preceding chapter.',
              project_import_preview: '拆解导入文案，并按用户指定目标产物生成预览。只要大纲时不要生成角色/世界观/写作规则；要求全套时才生成项目资料、剧情大纲、角色、世界观和写作规则。',
              chapter_revision: '修改当前章或已有章节草稿、增强节奏/压迫感、保留结局等禁改约束；若上下文来自 editor_passage_agent 且选区信息完整，应改用 chapter_passage_revision；若用户要求重写或不沿用旧稿，使用 rewrite_chapter。',
              character_consistency_check: '检查人设是否崩、角色动机/对话是否符合设定。',
              worldbuilding_expand: '扩展世界观、宗门、城市、能力体系，且不覆盖已确认剧情。',
              story_bible_expand: '批量扩展 Story Bible 设定资产；必须先 generate_story_bible_preview，再 validate_story_bible，写入步骤 persist_story_bible 必须等待审批。',
              prop_system_design: '设计本书、单卷、角色或章节范围的分层道具体系。用户说生成本书道具、道具体系、关键道具、线索物、物证、信物、装备、法器、遗物时使用；必须先 inspect_project_context 和 collect_task_context，再 generate_prop_system_preview、validate_prop_system_preview、validate_story_bible，最后只有在审批后才能 persist_story_bible。不得调用 write_chapter、rewrite_chapter、polish_chapter、persist_outline 或任何章节/大纲写入工具；scene-only 道具默认只预览，不进入写入选择。本书范围若用户没有给明确数字，省略 targetTotalCount/maxStoryBibleCandidates，让工具默认生成 30 个槽位和 15 个 Story Bible 候选；“不要只给几个道具”不等于 60/35，也不需要主动扩大到 40/20。',
              timeline_plan: 'Generate planned TimelineEvent candidates from book outline, volume outline, chapter outline, Chapter.craftBrief, or guided planning artifacts. Use generate_timeline_preview -> validate_timeline_preview only for preview/validation; keep candidates eventStatus=planned and sourceType=agent_timeline_plan. Do not call persist_timeline_events unless the user explicitly asks to save timeline events after approval.',
              chapter_craft_brief: 'Create or fill chapter-level Chapter.craftBrief progress/execution cards. Trigger phrases include 章节推进卡, 推进卡, 执行卡, craftBrief, 行动链, 本章执行卡, 补齐章节细纲, 细化当前章, 细化第 N 章, 补线索, 潜台词, 不可逆后果. Use resolve_chapter -> collect_chapter_context or collect_task_context -> generate_chapter_craft_brief_preview -> validate_chapter_craft_brief, and only after approval persist_chapter_craft_brief. If the user asks to write prose, use chapter_write. If the user asks to split into scenes/SceneCard, use scene_card_planning.',
              chapter_progress_card: 'Alias for chapter_craft_brief when the user says 章节推进卡 or progress card. Use the same generate_chapter_craft_brief_preview -> validate_chapter_craft_brief -> approved persist_chapter_craft_brief chain.',
              scene_card_planning: 'Plan or update SceneCard assets for chapters; new cards should use list_scene_cards/collect_task_context as needed, then generate_scene_cards_preview, validate_scene_cards, and approved persist_scene_cards. Direct edits to existing cards should list_scene_cards first, then approved update_scene_card. Use this for 拆成场景, 场景卡, or SceneCard, not for Chapter.craftBrief progress cards.',
              plot_consistency_check: '检查剧情、大纲、事实是否冲突。',
              continuity_check: '检查 Story Bible、角色关系、时间线、写作约束之间的连续性问题；关系/时间线写入必须先 collect_task_context，再 generate_continuity_preview、validate_continuity_changes，persist_continuity_changes 只能作为需审批写入步骤。',
              ai_quality_review: '对章节草稿做 AI 审稿并写入 QualityReport，输出剧情推进、人设、文风、节奏、伏笔、世界观/时间线/规则等维度评分；必须审批后执行。',
              memory_review: '复核或整理记忆、事实沉淀质量。',
              guided_step_consultation: '创作引导页当前步骤的只读问答/填写建议；必须读取 context.session.guided，不写库，不要当作 chapter_write。',
              guided_step_generate: '创作引导页要求生成当前步骤结构化预览；必须围绕 context.session.guided.currentStep 和 currentStepData 生成 Plan 阶段预览，不写业务表。',
              guided_step_finalize: '创作引导页确认保存当前步骤结构化数据；必须要求审批，后续接入 validate_guided_step_preview 和 persist_guided_step_result 后再执行写入。',
              general: '无法归入以上创作任务时才使用。',
            },
            guidedSceneGuidance: context?.session.guided
              ? {
                  sourcePage: context.session.sourcePage,
                  currentStep: context.session.guided.currentStep,
                  currentStepLabel: context.session.guided.currentStepLabel,
                  completedSteps: context.session.guided.completedSteps ?? [],
                  rules: [
                    '围绕当前 guided step 解释、生成预览或准备审批写入。',
                    'Plan 阶段不得调用写业务表的工具。',
                    '如果缺少当前 stepData 或必要上游信息，写入 missingInfo，而不是改写成章节正文任务。',
                  ],
                }
              : undefined,
            skills,
            hardRules,
            toolManifestContract: {
              inputSchema: 'Callable args schema. Use it to build steps[].args.',
              outputFields: 'Top-level fields that may be referenced as {{steps.N.output.field}}. Use {{steps.N.output}} when passing the whole output object.',
              runtimeParams: 'Runtime-sourced params are omitted from inputSchema and injected by backend code; do not invent them in steps[].args.',
            },
            availableTools: tools,
            outputContract: {
              schemaVersion: 2,
              understanding: 'string：你对用户真实创作意图的理解',
              userGoal: 'string',
              targetArtifacts: ['short descriptive asset identifier strings chosen by the LLM from the goal and tool manifests'],
              taskType: 'one_of_availableTaskTypes',
              confidence: 'number between 0 and 1',
              summary: 'string',
              assumptions: ['string'],
              missingInfo: [{ field: 'string', reason: 'string', canResolveByTool: true, resolverTool: 'optional_tool_name' }],
              requiredContext: [{ name: 'string', reason: 'string', source: 'agent_context|resolver|tool|user' }],
              risks: ['string'],
              steps: [{ id: 'stable_snake_case_id', stepNo: 1, name: 'string', purpose: 'string', tool: 'registered_tool_name', mode: 'act', requiresApproval: true, args: {}, produces: ['optionalName'], onFailure: { strategy: 'replan', reason: 'string' } }],
              requiredApprovals: [{ approvalType: 'plan', target: { stepNos: [1], tools: ['tool_name'] } }],
              riskReview: { riskLevel: 'low|medium|high', reasons: ['string'], requiresApproval: true, approvalMessage: 'string' },
              userVisiblePlan: { summary: 'string', bullets: ['string'], hiddenTechnicalSteps: true },
            },
          },
          null,
          2,
        ),
      },
    ];

    this.consumeLlmCall(llmBudget, 'initial_plan');
    const { data, result } = await this.llm.chatJson<unknown>(
      messages,
      { appStep: 'agent_planner', maxTokens: AGENT_PLANNER_MAX_TOKENS, timeoutMs: DEFAULT_LLM_TIMEOUT_MS, retries: 1, temperature: 0.1 },
    );

    try {
      return { ...this.validateAndNormalizeScopedPlan(data, defaults, context, toolScope), plannerDiagnostics: { source: 'llm', model: result.model, usage: result.usage, llmCalls: llmBudget.used, maxLlmCalls: llmBudget.max, schemaVersion: 2, ...this.plannerScopeDiagnostics(toolScope) } };
    } catch (error) {
      llmBudget.failures.push(this.failureDetail(this.validationFailureStage(toolScope), error));
      return this.repairLlmPlan(goal, defaults, data, error instanceof Error ? error.message : String(error), llmBudget, context, toolScope);
    }
  }

  private async repairLlmPlan(goal: string, defaults: PlannerOutputDefaults, invalidPlan: unknown, validationError: string, llmBudget: PlannerLlmBudget, context?: AgentContextV2, toolScope?: PlannerToolScope): Promise<AgentPlanSpec> {
    const registeredTools = toolScope?.selectedTools?.length
      ? toolScope.selectedTools.map((tool) => this.compactToolManifestForPrompt(tool))
      : this.toolManifestsForPrompt();
    const promptContext = this.contextForPrompt(context, { lightweight: Boolean(toolScope?.route) });
    const availableTaskTypes = this.listTaskTypes();
    this.consumeLlmCall(llmBudget, 'repair_plan');
    const { data, result } = await this.llm.chatJson<unknown>(
      [
        {
          role: 'system',
          content: [
            '你是 CreativeAgent Planner 修复器。你只能输出严格 JSON，不要 Markdown。',
            '当前用户选择的是 Agent 工作台 Plan 模式：只修复可审批计划，不执行写入。',
            '必须修复 invalidPlan，使 taskType 来自 availableTaskTypes，steps[].tool 全部来自 registeredTools。',
            'taskType 由 userGoal 语义决定；不要依赖后端关键词分类。',
            '修复导入计划时必须保留用户指定的目标产物范围；build_import_preview.args.requestedAssetTypes 只能包含用户明确要求的资产，不能因为有上传文档就扩成全套导入。',
            '修复导入计划时必须保留 agentContext.session.importPreviewMode：quick 使用 build_import_preview，deep 使用分目标工具，auto 由目标数量决定。',
            '修复 outline/剧情大纲导入计划时必须使用 build_import_preview，且 requestedAssetTypes 只能保留用户选择的范围；不要加入 generate_import_outline_preview 或章节细纲生成。',
            '修复导入分目标计划时，优先使用 build_import_brief（若可用）和已注册且非 outline 的 generate_import_*_preview 专用工具；目标专用预览后必须调用 merge_import_previews、cross_target_consistency_check（若可用），再把合并结果传给 validate_imported_assets。',
            '如果专用目标工具未注册，或目标范围包含 outline，使用 build_import_preview fallback，但 requestedAssetTypes 仍必须等于用户选择的目标范围；persist_project_assets 必须作为需审批写入步骤保留。',
            '如果 agentContext.session.guided.currentStep 存在，修复后的 taskType 仍应优先使用 guided_step_consultation、guided_step_generate 或 guided_step_finalize，不要修成 chapter_write。',
            '修复 outline_design 计划时，可以保留或修复 targetArtifacts，但它只是 LLM 自己命名的交付物描述，不是后端枚举，也不能靠某个固定字符串触发业务工具。',
            '修复需要生成卷级规划的计划时，使用 generate_volume_outline_preview -> persist_volume_outline；卷纲预览中的 newCharacterCandidates 只是候选来源，不自动等于正式角色写入目标。',
            '修复需要生成单元故事规划的计划时，使用 generate_story_units_preview -> persist_story_units；如果单元故事规划依赖本次新生成的卷级规划或角色候选，先生成并持久化同一份卷级规划。',
            'Repair role-expansion story-unit plans by preserving a visible role-candidate generation step: generate_volume_outline_preview should produce newCharacterCandidates before generate_story_units_preview consumes that generated volumeOutline.',
            '修复需要生成章节细纲的计划时：单个明确目标章节用 generate_chapter_outline_preview -> persist_outline；多章或整卷目标逐章使用 generate_chapter_outline_preview，再用 merge_chapter_outline_previews 合并和 persist_outline；不要重新生成用户目标之外的上游资产，除非工具输入依赖需要。',
            '如果计划中保留 persist_volume_character_candidates，必须先持久化产生候选的同一份大纲预览；args 必须包含 approveAll=true 或 approvedCandidateIds/approvedCandidateNames。只有写正文/生成正文才使用 chapter_write，明确重写/不沿用旧稿时使用 rewrite_chapter，拆成场景/SceneCard 才使用 scene_card_planning。',
            '如果 validationError 指出 outline.chapter 计划不完整且 routeDecision.chapterNo 存在，修复为一个 generate_chapter_outline_preview 和 approval-gated persist_outline，persist_outline.preview 直接引用该单章预览。若 routeDecision.chapterNo 不存在，则按 chapterCount=N 修复：输出 N 个 generate_chapter_outline_preview，chapterNo 必须是 1..N 连续，每步 chapterCount 都等于 N；第 2 章起 previousChapter 引用上一章步骤的 output.chapter；merge_chapter_outline_previews.args.previews 按顺序包含全部 N 个章节步骤输出。不得依赖后端补齐。',
            'CURRENT repair rule: even when chapterCount > 12, repair multi-chapter chapter-outline plans to the single-chapter-step shape: one generate_chapter_outline_preview step per target chapter, previousChapter referencing the immediately preceding chapter, merge_chapter_outline_previews.previews covering every target chapter output in order, and approval-gated persist_outline. Do not append terminal validate_outline.',
            'HIGHER PRIORITY repair rule: remove persist_volume_character_candidates unless the plan has an explicit user-backed reason to persist candidates as formal Character records, or structured user context explicitly requests candidate persistence. If you keep that tool, its args must include approveAll=true or approvedCandidateIds/approvedCandidateNames. If validationError says generated outline persistence is missing, insert persist_volume_outline before candidate persistence for generate_volume_outline_preview, or persist_outline before candidate persistence for merge_chapter_outline_previews.',
            'If validationError says target chapterCount differs from context volume chapterCount, repair by inserting generate_volume_outline_preview(chapterCount=N), generate_story_units_preview(volumeOutline={{steps.X.output.volume}}, chapterCount=N), and by passing volumeOutline/storyUnitPlan to every generate_chapter_outline_preview step and merge_chapter_outline_previews.',
            '修复章节细纲计划时，普通请求使用 agentContext.volumes[].chapterCount 作为默认目标章数；routeDecision.routeHints.contextChapterCount 只能作为提示。用户明确改章数时，必须由结构化 args.chapterCount=N 表达，并插入匹配的 generate_volume_outline_preview 与 generate_story_units_preview。',
            '修复计划时间线任务时，taskType 应为 timeline_plan，并使用 generate_timeline_preview -> validate_timeline_preview 从规划产物生成 eventStatus=planned 的只读候选；除非用户明确要求审批后写入，不要加入 persist_timeline_events。',
            '修复道具体系计划时，taskType 应为 prop_system_design，并使用 inspect_project_context -> collect_task_context -> generate_prop_system_preview -> validate_prop_system_preview -> validate_story_bible -> persist_story_bible；persist_story_bible 必须 requiresApproval=true。不得加入正文写作、章节修改、章节润色或大纲持久化工具。',
            'When repairing prop_system_design for book scope, omit targetTotalCount/maxStoryBibleCandidates unless the user gave a concrete numeric target. The non-explicit book defaults are 30 total prop slots and 15 Story Bible item candidates; "not just a few" is not a numeric target.',
            'steps[].mode 是后端计划步骤字段，固定填 act；Plan/Act 运行时模式由后端注入，不由 LLM 决定。',
            '引用前序步骤输出时，完整对象用 {{steps.N.output}}，对象字段用 {{steps.N.output.field}}；不要把对象序列化成字符串。',
            '连续生成多章正文时必须使用 write_chapter_series；不要把多个 write_chapter 展开为多套步骤。',
            '如果无法安全修复，仍必须输出符合 outputContract 的最小安全计划。',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify(
            {
              userGoal: goal,
              agentContext: promptContext,
              ...this.plannerScopePromptPayload(toolScope),
              currentAgentMode: 'plan',
              stepModeContract: 'steps[].mode 固定为 act；Plan/Act 运行时模式由后端 AgentRuntimeService 注入，不由 LLM 决定。',
              availableTaskTypes,
              guidedSceneGuidance: context?.session.guided
                ? {
                    currentStep: context.session.guided.currentStep,
                    currentStepLabel: context.session.guided.currentStepLabel,
                    preferredTaskTypes: ['guided_step_consultation', 'guided_step_generate', 'guided_step_finalize'],
                  }
                : undefined,
              invalidPlan,
              validationError,
              registeredTools,
              toolManifestContract: {
                inputSchema: 'Callable args schema. Use it to build steps[].args.',
                outputFields: 'Top-level fields that may be referenced as {{steps.N.output.field}}. Use {{steps.N.output}} when passing the whole output object.',
                runtimeParams: 'Runtime-sourced params are omitted from inputSchema and injected by backend code; do not invent them in steps[].args.',
              },
              outputDefaults: defaults,
              outputContract: {
                taskType: 'one_of_availableTaskTypes',
                targetArtifacts: ['short descriptive asset identifier strings chosen by the LLM from the goal and tool manifests'],
                summary: 'string',
                assumptions: ['string'],
                risks: ['string'],
                steps: [{ id: 'stable_snake_case_id', stepNo: 1, name: 'string', purpose: 'string', tool: 'registered_tool_name', mode: 'act', requiresApproval: true, args: {} }],
                requiredApprovals: [{ approvalType: 'plan', target: { stepNos: [1], tools: ['tool_name'] } }],
                riskReview: { riskLevel: 'low|medium|high', reasons: ['string'], requiresApproval: true, approvalMessage: 'string' },
                userVisiblePlan: { summary: 'string', bullets: ['string'], hiddenTechnicalSteps: true },
              },
            },
            null,
            2,
          ),
        },
      ],
      { appStep: 'agent_planner', maxTokens: AGENT_PLANNER_MAX_TOKENS, timeoutMs: DEFAULT_LLM_TIMEOUT_MS, retries: 1, temperature: 0.1 },
    );

    try {
      return { ...this.validateAndNormalizeScopedPlan(data, defaults, context, toolScope), plannerDiagnostics: { source: 'llm_repair', model: result.model, usage: result.usage, repairedFromError: validationError, llmCalls: llmBudget.used, maxLlmCalls: llmBudget.max, schemaVersion: 2, ...this.plannerScopeDiagnostics(toolScope) } };
    } catch (error) {
      llmBudget.failures.push(this.failureDetail(`repair_${this.validationFailureStage(toolScope)}`, error));
      throw error;
    }
  }

  private validateAndNormalizeScopedPlan(data: unknown, defaults: PlannerOutputDefaults, context?: AgentContextV2, toolScope?: PlannerToolScope): AgentPlanSpec {
    const validator = toolScope?.selectedBundle || toolScope?.route ? this.planValidator ?? new PlanValidatorService() : undefined;
    validator?.validateRaw({ data, context, route: toolScope?.route, selectedBundle: toolScope?.selectedBundle });
    const selectedToolNames = toolScope?.selectedTools?.length
      ? new Set(toolScope.selectedTools.map((tool) => tool.name))
      : undefined;
    const plan = this.validateAndNormalizeLlmPlan(data, defaults, context, selectedToolNames, toolScope?.route);
    const scopedPlan = this.withRouteTargetArtifacts(plan, toolScope?.route);
    validator?.validate({ plan: scopedPlan, context, route: toolScope?.route, selectedBundle: toolScope?.selectedBundle });
    return scopedPlan;
  }

  private contextForPrompt(context?: AgentContextV2, options: { lightweight?: boolean } = {}): AgentContextPromptPayload | undefined {
    if (!context) return undefined;
    const { availableTools: _availableTools, ...promptContext } = context;
    if (options.lightweight) {
      const constraints = promptContext.constraints ?? { hardRules: [], styleRules: [], approvalRules: [], idPolicy: [] };
      return {
        schemaVersion: promptContext.schemaVersion,
        userMessage: promptContext.userMessage,
        runtime: promptContext.runtime,
        session: promptContext.session,
        project: promptContext.project
          ? {
              id: promptContext.project.id,
              title: promptContext.project.title,
              genre: promptContext.project.genre,
              style: promptContext.project.style,
              defaultWordCount: promptContext.project.defaultWordCount,
              status: promptContext.project.status,
            }
          : undefined,
        volumes: (promptContext.volumes ?? []).map((volume) => ({
          id: volume.id,
          volumeNo: volume.volumeNo,
          title: volume.title,
          objective: volume.objective,
          chapterCount: volume.chapterCount,
          status: volume.status,
          hasNarrativePlan: volume.hasNarrativePlan,
          hasStoryUnitPlan: volume.hasStoryUnitPlan,
          hasLegacyStoryUnits: volume.hasLegacyStoryUnits,
          existingChapterNos: volume.existingChapterNos,
          existingChapterCount: volume.existingChapterCount,
          chapterOutlineBatchHints: volume.chapterOutlineBatchHints,
        })),
        currentChapter: promptContext.currentChapter
          ? {
              id: promptContext.currentChapter.id,
              title: promptContext.currentChapter.title,
              index: promptContext.currentChapter.index,
              status: promptContext.currentChapter.status,
              draftId: promptContext.currentChapter.draftId,
              draftVersion: promptContext.currentChapter.draftVersion,
            }
          : undefined,
        recentChapters: [],
        knownCharacters: [],
        worldFacts: [],
        memoryHints: [],
        attachments: promptContext.attachments ?? [],
        constraints: {
          hardRules: constraints.hardRules ?? [],
          approvalRules: constraints.approvalRules ?? [],
          idPolicy: constraints.idPolicy ?? [],
          styleRules: promptContext.project?.style ? [`项目默认语气/风格：${promptContext.project.style}`] : (constraints.styleRules ?? []),
        },
      };
    }
    return promptContext;
  }

  private plannerScopePromptPayload(scope?: PlannerToolScope): Record<string, unknown> {
    return this.removeUndefinedArgs({
      routeDecision: scope?.route,
      toolBundle: scope?.selectedBundle
        ? {
            name: scope.selectedBundle.bundleName,
            selectedToolNames: scope.selectedBundle.strictToolNames,
            optionalToolNames: scope.selectedBundle.optionalToolNames,
            deniedToolNames: scope.selectedBundle.deniedToolNames,
            plannerGuidance: scope.selectedBundle.selectionReason,
          }
        : undefined,
    });
  }

  private plannerScopeDiagnostics(scope?: PlannerToolScope): Record<string, unknown> {
    const selectedTools = scope?.selectedTools ?? [];
    const selectedToolNames = selectedTools.map((tool) => tool.name);
    const allowedToolNames = scope?.selectedBundle
      ? [...new Set([...scope.selectedBundle.strictToolNames, ...scope.selectedBundle.optionalToolNames])]
      : selectedToolNames;
    const allTools = scope?.selectedBundle || selectedTools.length ? this.tools.listManifestsForPlanner() : undefined;
    const selectedToolsChars = selectedTools.length ? this.manifestChars(selectedTools) : undefined;
    const allToolsChars = allTools ? this.manifestChars(allTools) : undefined;
    const promptBudget = this.removeUndefinedArgs({
      selectedToolsChars,
      allToolsChars,
      promptReductionRate: allToolsChars && selectedToolsChars !== undefined
        ? Number(((allToolsChars - selectedToolsChars) / allToolsChars).toFixed(4))
        : undefined,
    });
    return this.removeUndefinedArgs({
      route: scope?.route
        ? this.removeUndefinedArgs({
            domain: scope.route.domain,
            intent: scope.route.intent,
            confidence: scope.route.confidence,
            volumeNo: scope.route.volumeNo,
            chapterNo: scope.route.chapterNo,
            targetArtifacts: scope.route.targetArtifacts,
            chapterCountSource: scope.route.chapterCountSource,
            routeHints: scope.route.routeHints,
            needsApproval: scope.route.needsApproval,
            needsPersistence: scope.route.needsPersistence,
            ambiguity: scope.route.ambiguity,
          })
        : undefined,
      toolBundle: scope?.selectedBundle
        ? this.removeUndefinedArgs({
            name: scope.selectedBundle.bundleName,
            selectedToolCount: selectedTools.length || scope.selectedBundle.strictToolNames.length,
            strictToolCount: scope.selectedBundle.strictToolNames.length,
            optionalToolCount: scope.selectedBundle.optionalToolNames.length,
            deniedToolCount: scope.selectedBundle.deniedToolNames?.length,
            allToolCount: allTools?.length,
          })
        : undefined,
      selectedToolNames: selectedToolNames.length ? selectedToolNames : undefined,
      allowedToolNames: allowedToolNames.length ? allowedToolNames : undefined,
      promptBudget: Object.keys(promptBudget).length ? promptBudget : undefined,
    });
  }

  private validationFailureStage(scope?: PlannerToolScope): string {
    return scope?.selectedBundle || scope?.route ? 'validator' : 'schema_validation';
  }

  private manifestChars(manifests: ToolManifestForPlanner[]): number {
    return JSON.stringify(manifests).length;
  }

  private asOptionalRecord(value: unknown): Record<string, unknown> | undefined {
    const record = this.asRecord(value);
    return Object.keys(record).length ? record : undefined;
  }

  private mergeDiagnosticsObjects(...records: Array<Record<string, unknown> | undefined>): Record<string, unknown> | undefined {
    const merged = Object.assign({}, ...records.filter(Boolean));
    return Object.keys(merged).length ? merged : undefined;
  }

  private toolManifestsForPrompt(toolNames?: string[]): PlannerPromptToolManifest[] {
    return this.tools.listManifestsForPlanner(toolNames).map((tool) => this.compactToolManifestForPrompt(tool));
  }

  private compactToolManifestForPrompt(tool: ToolManifestForPlanner): PlannerPromptToolManifest {
    const runtimeParams = this.runtimeParameterNames(tool.parameterHints);
    return this.removeUndefinedArgs({
      name: tool.name,
      displayName: tool.displayName,
      description: tool.description,
      whenToUse: tool.whenToUse,
      whenNotToUse: tool.whenNotToUse,
      inputSchema: this.inputSchemaForPrompt(tool.inputSchema, runtimeParams),
      outputFields: this.outputFieldsForPrompt(tool.outputSchema),
      parameterHints: this.parameterHintsForPrompt(tool.parameterHints),
      examples: this.examplesForPrompt(tool.examples, runtimeParams),
      failureHints: tool.failureHints,
      allowedModes: tool.allowedModes,
      riskLevel: tool.riskLevel,
      requiresApproval: tool.requiresApproval,
      sideEffects: tool.sideEffects,
      idPolicy: tool.idPolicy,
    }) as unknown as PlannerPromptToolManifest;
  }

  private runtimeParameterNames(parameterHints?: Record<string, ToolParameterHint>): Set<string> {
    return new Set(
      Object.entries(parameterHints ?? {})
        .filter(([, hint]) => hint.source === 'runtime')
        .map(([name]) => name),
    );
  }

  private inputSchemaForPrompt(schema: ToolJsonSchema | undefined, runtimeParams: Set<string>): ToolJsonSchema | undefined {
    if (!schema?.properties || !runtimeParams.size) return schema;
    const properties = Object.fromEntries(Object.entries(schema.properties).filter(([name]) => !runtimeParams.has(name)));
    const required = schema.required?.filter((name) => !runtimeParams.has(name));
    return this.removeUndefinedArgs({
      ...schema,
      properties,
      required: required?.length ? required : undefined,
    }) as ToolJsonSchema;
  }

  private outputFieldsForPrompt(schema: ToolJsonSchema | undefined): string[] | undefined {
    const propertyNames = Object.keys(schema?.properties ?? {});
    if (!propertyNames.length) return undefined;
    return [...new Set([...(schema?.required ?? []), ...propertyNames])];
  }

  private parameterHintsForPrompt(parameterHints?: Record<string, ToolParameterHint>): Record<string, ToolParameterHint> | undefined {
    const entries = Object.entries(parameterHints ?? {}).filter(([, hint]) => hint.source !== 'runtime');
    return entries.length ? Object.fromEntries(entries) : undefined;
  }

  private examplesForPrompt(examples: ToolManifestExample[] | undefined, runtimeParams: Set<string>): ToolManifestExample[] | undefined {
    if (!examples?.length) return undefined;
    return examples.slice(0, 1).map((example) => ({
      ...example,
      plan: example.plan.map((step) => ({ ...step, args: this.omitRuntimeArgs(step.args, runtimeParams) })),
    }));
  }

  private omitRuntimeArgs(args: Record<string, unknown>, runtimeParams: Set<string>): Record<string, unknown> {
    if (!runtimeParams.size) return args;
    return Object.fromEntries(Object.entries(args).filter(([name]) => !runtimeParams.has(name)));
  }

  private validateAndNormalizeLlmPlan(data: unknown, defaults: PlannerOutputDefaults, context?: AgentContextV2, allowedToolNames?: Set<string>, route?: RouteDecision): AgentPlanSpec {
    const record = this.asRecord(data);
    const availableTaskTypes = new Set(this.listTaskTypes());
    const allTools = this.tools.list();
    const allToolNames = new Set(allTools.map((tool) => tool.name));
    const registeredTools = allowedToolNames ?? allToolNames;
    const normalizedRegisteredTools = this.allowedToolsAfterNormalization(registeredTools, allToolNames);
    const toolRequiresApproval = new Map(allTools.map((tool) => [tool.name, tool.requiresApproval]));
    const rawSteps = Array.isArray(record.steps) ? record.steps : [];
    const maxSteps = this.rules.getPolicy().limits.maxSteps;
    if (typeof record.taskType !== 'string') throw new Error('LLM Plan taskType 必须由模型明确给出');
    if (!rawSteps.length || rawSteps.length > maxSteps) throw new Error(`LLM Plan steps 数量非法，最多 ${maxSteps} 步`);
    if (typeof record.taskType === 'string' && !availableTaskTypes.has(record.taskType)) throw new Error(`LLM Plan taskType 不在允许范围：${record.taskType}`);

    const previousStepIds = new Set<string>();
    const steps = rawSteps.map((item, index): AgentPlanStepSpec => {
      const step = this.asRecord(item);
      if (!Object.keys(step).length) throw new Error(`LLM Plan 第 ${index + 1} 步不是对象`);
      if (step.stepNo !== undefined && typeof step.stepNo !== 'number') throw new Error(`LLM Plan 第 ${index + 1} 步 stepNo 非数字`);
      const tool = typeof step.tool === 'string' ? step.tool : '';
      if (!registeredTools.has(tool)) throw new Error(`LLM Plan 使用未注册工具：${tool}`);
      const args = this.asRecord(step.args);
      this.assertArgsOnlyReferencePreviousSteps(args, index + 1, previousStepIds);
      const runIf = this.normalizeRunIf(step.runIf, index + 1);
      const id = this.normalizeStepId(step.id, tool, index + 1, previousStepIds);
      previousStepIds.add(id);
      const normalized: AgentPlanStepSpec = {
        id,
        stepNo: index + 1,
        name: typeof step.name === 'string' && step.name.trim() ? step.name.trim() : `执行 ${tool}`,
        purpose: typeof step.purpose === 'string' && step.purpose.trim() ? step.purpose.trim() : undefined,
        tool,
        mode: 'act',
        // 审批需求以后端 Tool 元数据为准，避免模型把写入类工具降级为无需审批。
        requiresApproval: toolRequiresApproval.get(tool) ?? Boolean(step.requiresApproval),
        args,
        dependsOn: this.stringArray(step.dependsOn, []),
        produces: this.stringArray(step.produces, []),
        ...(runIf ? { runIf } : {}),
      };
      const onFailure = this.normalizeOnFailure(step.onFailure);
      return onFailure ? { ...normalized, onFailure } : normalized;
    });

    const writeReadySteps = this.enforcePlannedMissingChapterWritePrerequisites(
      record.taskType,
      steps,
      context,
      route,
      normalizedRegisteredTools,
      (tool) => toolRequiresApproval.get(tool) ?? false,
    );

    let normalizedBaseSteps = this.enforceProjectImportPipeline(
      record.taskType,
      this.enforceChapterWriteQualityPipeline(writeReadySteps, (tool) => toolRequiresApproval.get(tool) ?? false),
      normalizedRegisteredTools,
      (tool) => toolRequiresApproval.get(tool) ?? false,
      this.explicitImportAssetTypes(context?.session.requestedAssetTypes),
      context?.session.importPreviewMode,
    );
    if (record.taskType === 'outline_design') {
      normalizedBaseSteps = this.enforceSingleTargetChapterOutlinePersistence(normalizedBaseSteps, route);
    }
    const normalizedSteps = record.taskType === 'outline_design'
      ? this.renumberSteps(normalizedBaseSteps)
      : this.enforcePlanningTimelinePreviewPipeline(
        record.taskType,
        normalizedBaseSteps,
        normalizedRegisteredTools,
        (tool) => toolRequiresApproval.get(tool) ?? false,
      );
    if (normalizedSteps.length > maxSteps) throw new Error(`规范化后的 Agent Plan steps 数量非法，最多 ${maxSteps} 步`);
    const missingTool = normalizedSteps.find((step) => !normalizedRegisteredTools.has(step.tool));
    if (missingTool) throw new Error(`规范化后的 Agent Plan 使用未注册工具：${missingTool.tool}`);
    const approvalSteps = normalizedSteps.filter((step) => step.requiresApproval);
    return {
      schemaVersion: 2,
      understanding: typeof record.understanding === 'string' && record.understanding.trim() ? record.understanding.trim() : defaults.summary,
      userGoal: typeof record.userGoal === 'string' && record.userGoal.trim() ? record.userGoal.trim() : undefined,
      targetArtifacts: this.normalizeTargetArtifacts(record.targetArtifacts),
      taskType: record.taskType,
      confidence: typeof record.confidence === 'number' ? Math.max(0, Math.min(1, record.confidence)) : undefined,
      summary: typeof record.summary === 'string' && record.summary.trim() ? record.summary.trim() : defaults.summary,
      assumptions: this.stringArray(record.assumptions, defaults.assumptions),
      missingInfo: this.normalizeMissingInfo(record.missingInfo),
      requiredContext: this.normalizeRequiredContext(record.requiredContext),
      risks: this.stringArray(record.risks, defaults.risks),
      steps: normalizedSteps,
      requiredApprovals: approvalSteps.length
        ? [{ approvalType: 'plan', target: { stepNos: approvalSteps.map((step) => step.stepNo), tools: approvalSteps.map((step) => step.tool) } }]
        : [],
      riskReview: this.normalizeRiskReview(record.riskReview, approvalSteps.length > 0, defaults.risks),
      userVisiblePlan: this.normalizeUserVisiblePlan(record.userVisiblePlan, defaults.summary, normalizedSteps),
    };
  }

  private allowedToolsAfterNormalization(registeredTools: Set<string>, allToolNames: Set<string>): Set<string> {
    const expanded = new Set(registeredTools);
    const hasChapterWriteTrigger = [...CHAPTER_QUALITY_PIPELINE_TRIGGER_TOOLS].some((tool) => registeredTools.has(tool));
    if (!hasChapterWriteTrigger) return expanded;
    for (const tool of CHAPTER_QUALITY_PIPELINE_TOOL_NAMES) {
      if (allToolNames.has(tool)) expanded.add(tool);
    }
    return expanded;
  }

  /**
   * 章节写作必须走固定质量门禁：写稿后润色、事实校验、最多二轮修复，再沉淀事实和记忆。
   * 这里覆盖 LLM 在 write_chapter/rewrite_chapter 之后给出的自由编排，避免漏掉后置校验或产生无限修复循环。
   */
  private enforceChapterWriteQualityPipeline(steps: AgentPlanStepSpec[], requiresApproval: (tool: string) => boolean): AgentPlanStepSpec[] {
    const writeIndex = steps.findIndex((step) => step.tool === 'write_chapter' || step.tool === 'rewrite_chapter');
    if (writeIndex < 0) return steps;

    const baseSteps = steps.slice(0, writeIndex + 1);
    const chapterId = '{{runtime.currentChapterId}}';
    const draftId = '{{runtime.currentDraftId}}';
    const firstValidationStepNo = baseSteps.length + 2;
    const secondValidationRunIf: AgentStepCondition = { ref: `{{steps.${firstValidationStepNo}.output.createdCount}}`, operator: 'gt', value: 0 };

    const followups: AgentPlanStepSpec[] = [
      this.createPlannedStep('初次润色章节草稿', 'polish_chapter', { chapterId, draftId, instruction: '在不改变剧情事实的前提下润色章节正文，统一文风；重点减少过度修辞、漂亮空镜、感官堆叠和戏剧化短句，并保留章节目标和关键事件。' }, requiresApproval),
      this.createPlannedStep('初次事实一致性校验', 'fact_validation', { chapterId }, requiresApproval),
      this.createPlannedStep('按初次校验结果自动修复', 'auto_repair_chapter', { chapterId, draftId, issues: `{{steps.${firstValidationStepNo}.output.issues}}`, instruction: '根据事实校验问题做最小必要修复，不新增重大剧情、角色或设定。', maxRounds: 1 }, requiresApproval),
      this.createPlannedStep('二次润色修复后草稿', 'polish_chapter', { chapterId, draftId, instruction: '仅在初次校验发现问题后，对修复后的章节做第二轮轻量润色；不要新增画面感，优先删减多余修辞和模板化表达，保持剧情事实不变。' }, requiresApproval, secondValidationRunIf),
      this.createPlannedStep('二次事实一致性校验', 'fact_validation', { chapterId }, requiresApproval, secondValidationRunIf),
      this.createPlannedStep('按二次校验结果自动修复', 'auto_repair_chapter', { chapterId, draftId, issues: `{{steps.${firstValidationStepNo + 3}.output.issues}}`, instruction: '根据二次事实校验问题做最后一轮有界修复；若无可修复问题则跳过。', maxRounds: 1 }, requiresApproval, secondValidationRunIf),
      this.createPlannedStep('抽取章节事实', 'extract_chapter_facts', { chapterId, draftId }, requiresApproval),
      this.createPlannedStep('重建章节记忆', 'rebuild_memory', { chapterId, draftId }, requiresApproval),
      this.createPlannedStep('复核章节记忆', 'review_memory', { chapterId }, requiresApproval),
    ];

    return [...baseSteps, ...followups].map((step, index) => ({ ...step, stepNo: index + 1 }));
  }

  private createPlannedStep(name: string, tool: string, args: Record<string, unknown>, requiresApproval: (tool: string) => boolean, runIf?: AgentStepCondition): AgentPlanStepSpec {
    return { id: tool, stepNo: 0, name, purpose: name, tool, mode: 'act', requiresApproval: requiresApproval(tool), args, ...(runIf ? { runIf } : {}) };
  }

  private enforcePlannedMissingChapterWritePrerequisites(
    taskType: unknown,
    steps: AgentPlanStepSpec[],
    context: AgentContextV2 | undefined,
    route: RouteDecision | undefined,
    registeredTools: Set<string>,
    requiresApproval: (tool: string) => boolean,
  ): AgentPlanStepSpec[] {
    if (!this.isChapterWritePlan(taskType, route)) return steps;
    const target = this.plannedMissingChapterWriteTarget(route, context);
    if (!target) return steps;
    const writeStep = steps.find((step) => step.tool === 'write_chapter');
    if (!writeStep) return steps;

    const requiredTools = [
      'inspect_project_context',
      GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL,
      PERSIST_OUTLINE_TOOL,
      'resolve_chapter',
      'collect_chapter_context',
      'write_chapter',
    ];
    if (requiredTools.some((tool) => !registeredTools.has(tool))) return steps;
    if (this.hasPlannedMissingChapterPrerequisites(steps, target)) return steps;

    const writeArgs = this.writeChapterArgsForResolvedChapter(writeStep.args);
    const canonical = [
      this.createPlannedStep('Inspect project context', 'inspect_project_context', { focus: ['outline', 'volumes', 'chapters', 'characters'] }, requiresApproval),
      this.createPlannedStep(
        'Generate target chapter outline',
        GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL,
        {
          context: '{{steps.1.output}}',
          instruction: '{{context.userMessage}}',
          volumeNo: target.volumeNo,
          chapterNo: target.chapterNo,
          chapterCount: target.chapterCount,
        },
        requiresApproval,
      ),
      this.createPlannedStep('Persist approved chapter outline', PERSIST_OUTLINE_TOOL, { preview: '{{steps.2.output}}' }, requiresApproval),
      this.createPlannedStep('Resolve created chapter', 'resolve_chapter', { chapterNo: target.chapterNo }, requiresApproval),
      this.createPlannedStep('Collect chapter context', 'collect_chapter_context', { chapterId: '{{steps.4.output.chapterId}}' }, requiresApproval),
      this.createPlannedStep(
        writeStep.name || 'Write chapter draft',
        'write_chapter',
        {
          ...writeArgs,
          chapterId: '{{steps.4.output.chapterId}}',
          context: '{{steps.5.output}}',
        },
        requiresApproval,
      ),
    ];

    return canonical.map((step, index) => ({ ...step, stepNo: index + 1 }));
  }

  private isChapterWritePlan(taskType: unknown, route?: RouteDecision): boolean {
    if (taskType !== 'chapter_write') return false;
    return route?.domain === 'writing' && ['chapter_write', 'write_chapter', 'continue_chapter'].includes(route.intent);
  }

  private plannedMissingChapterWriteTarget(route: RouteDecision | undefined, context: AgentContextV2 | undefined): PlannedMissingChapterWriteTarget | undefined {
    if (!route) return undefined;
    const targetChapterNo = this.positiveInt(route.chapterNo);
    if (!targetChapterNo) return undefined;
    const contextVolume = this.contextVolumeForRoute(route, context);
    const chapterCount = this.positiveInt(contextVolume?.chapterCount);
    const volumeNo = this.positiveInt(contextVolume?.volumeNo);
    if (!contextVolume || !chapterCount || !volumeNo || targetChapterNo > chapterCount) return undefined;
    if (!Array.isArray(contextVolume.existingChapterNos)) return undefined;
    if (this.positiveIntArray(contextVolume.existingChapterNos).includes(targetChapterNo)) return undefined;
    return { volumeNo, chapterNo: targetChapterNo, chapterCount };
  }

  private contextVolumeForRoute(route: RouteDecision, context?: AgentContextV2): NonNullable<AgentContextV2['volumes']>[number] | undefined {
    const volumes = context?.volumes ?? [];
    if (!volumes.length) return undefined;
    const routeVolumeNo = this.positiveInt(route.volumeNo);
    if (routeVolumeNo) return volumes.find((volume) => volume.volumeNo === routeVolumeNo);
    const currentVolumeId = context?.session?.currentVolumeId;
    if (currentVolumeId) return volumes.find((volume) => volume.id === currentVolumeId);
    return volumes.length === 1 ? volumes[0] : undefined;
  }

  private hasPlannedMissingChapterPrerequisites(steps: AgentPlanStepSpec[], target: PlannedMissingChapterWriteTarget): boolean {
    const inspectStep = steps.find((step) => step.tool === 'inspect_project_context');
    const chapterStep = steps.find((step) => (
      step.tool === GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL
      && this.positiveInt(step.args.chapterNo) === target.chapterNo
      && this.positiveInt(step.args.chapterCount) === target.chapterCount
      && this.positiveInt(step.args.volumeNo) === target.volumeNo
      && Boolean(inspectStep && step.stepNo > inspectStep.stepNo && this.containsWholeStepOutputReference(step.args.context, inspectStep))
    ));
    if (!inspectStep || !chapterStep) return false;

    const persistStep = steps.find((step) => (
      step.tool === PERSIST_OUTLINE_TOOL
      && step.stepNo > chapterStep.stepNo
      && step.requiresApproval
      && this.containsWholeStepOutputReference(step.args.preview, chapterStep)
    ));
    if (!persistStep) return false;

    const firstWritingStep = steps.find((step) => ['resolve_chapter', 'collect_chapter_context', 'write_chapter'].includes(step.tool));
    return Boolean(firstWritingStep && persistStep.stepNo < firstWritingStep.stepNo);
  }

  private writeChapterArgsForResolvedChapter(args: Record<string, unknown>): Record<string, unknown> {
    return this.removeUndefinedArgs({
      instruction: typeof args.instruction === 'string' && args.instruction.trim() ? args.instruction : '{{context.userMessage}}',
      wordCount: this.positiveInt(args.wordCount),
    });
  }

  private positiveIntArray(value: unknown): number[] {
    if (!Array.isArray(value)) return [];
    return [...new Set(value
      .map((item) => this.positiveInt(item))
      .filter((item): item is number => Boolean(item)))]
      .sort((left, right) => left - right);
  }

  private enforceSingleTargetChapterOutlinePersistence(steps: AgentPlanStepSpec[], route?: RouteDecision): AgentPlanStepSpec[] {
    if (route?.domain !== 'outline' || route.intent !== 'split_volume_to_chapters') return steps;
    const targetChapterNo = this.positiveInt(route.chapterNo);
    if (!targetChapterNo) return steps;

    const chapterSteps = steps.filter((step) => step.tool === GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL);
    if (chapterSteps.length !== 1) return steps;
    const chapterStep = chapterSteps[0];
    if (this.positiveInt(chapterStep.args.chapterNo) !== targetChapterNo) return steps;

    const mergeSteps = steps.filter((step) => step.tool === MERGE_CHAPTER_OUTLINE_PREVIEWS_TOOL);
    if (mergeSteps.length !== 1) return steps;
    const mergeStep = mergeSteps[0];
    const previews = Array.isArray(mergeStep.args.previews) ? mergeStep.args.previews : [];
    const chapterCount = this.positiveInt(mergeStep.args.chapterCount) ?? this.positiveInt(chapterStep.args.chapterCount);
    if (!chapterCount || chapterCount <= 1 || previews.length !== 1) return steps;
    if (!this.containsWholeStepOutputReference(previews[0], chapterStep)) return steps;

    const mergeConsumers = steps.filter((step) => (
      step.stepNo > mergeStep.stepNo
      && (
        this.containsWholeStepOutputReference(step.args, mergeStep)
        || Boolean(step.runIf && this.containsWholeStepOutputReference(step.runIf.ref, mergeStep))
      )
    ));
    if (!mergeConsumers.length) return steps;
    if (mergeConsumers.some((step) => step.tool !== PERSIST_OUTLINE_TOOL || !this.containsWholeStepOutputReference(step.args.preview, mergeStep))) {
      return steps;
    }

    const chapterPreviewRef = `{{steps.${chapterStep.stepNo}.output}}`;
    const consumerStepNos = new Set(mergeConsumers.map((step) => step.stepNo));
    return steps
      .filter((step) => step.stepNo !== mergeStep.stepNo)
      .map((step) => consumerStepNos.has(step.stepNo)
        ? { ...step, args: { ...step.args, preview: chapterPreviewRef } }
        : step);
  }

  private enforcePlanningTimelinePreviewPipeline(taskType: unknown, steps: AgentPlanStepSpec[], registeredTools: Set<string>, requiresApproval: (tool: string) => boolean): AgentPlanStepSpec[] {
    const taskTypeText = typeof taskType === 'string' ? taskType : '';
    if (!['timeline_plan', 'chapter_craft_brief', 'chapter_progress_card'].includes(taskTypeText)) return steps;
    if (!registeredTools.has(GENERATE_TIMELINE_PREVIEW_TOOL) || !registeredTools.has(VALIDATE_TIMELINE_PREVIEW_TOOL)) return steps;

    let normalized = this.renumberSteps(steps);
    const existingPreview = this.latestStepByTools(normalized, [GENERATE_TIMELINE_PREVIEW_TOOL, ALIGN_CHAPTER_TIMELINE_PREVIEW_TOOL]);
    if (existingPreview) {
      return this.ensureTimelineValidationStep(normalized, existingPreview, requiresApproval);
    }

    const source = this.timelinePlanningSource(normalized, taskTypeText);
    if (!source) return normalized;
    normalized = this.insertStepAfter(
      normalized,
      source.afterStepNo,
      this.createPlannedStep(
        '生成计划时间线候选',
        GENERATE_TIMELINE_PREVIEW_TOOL,
        {
          context: source.contextArg,
          instruction: '{{context.userMessage}}',
          sourceType: source.sourceType,
        },
        requiresApproval,
      ),
    );
    const previewStep = this.latestStepByTools(normalized, [GENERATE_TIMELINE_PREVIEW_TOOL]);
    return previewStep ? this.ensureTimelineValidationStep(normalized, previewStep, requiresApproval) : normalized;
  }

  private timelinePlanningSource(steps: AgentPlanStepSpec[], taskType: string): { afterStepNo: number; sourceType: string; contextArg: unknown } | undefined {
    if (taskType === 'chapter_craft_brief' || taskType === 'chapter_progress_card') {
      const previewStep = this.latestStepByTools(steps, [GENERATE_CHAPTER_CRAFT_BRIEF_PREVIEW_TOOL]);
      if (!previewStep) return undefined;
      const validationStep = this.latestStepByTools(steps, [VALIDATE_CHAPTER_CRAFT_BRIEF_TOOL]);
      return {
        afterStepNo: validationStep?.stepNo ?? previewStep.stepNo,
        sourceType: 'craft_brief',
        contextArg: validationStep
          ? { craftBriefPreview: `{{steps.${previewStep.stepNo}.output}}`, craftBriefValidation: `{{steps.${validationStep.stepNo}.output}}` }
          : `{{steps.${previewStep.stepNo}.output}}`,
      };
    }

    const previewStep = this.latestStepByTools(steps, [
      GENERATE_CHAPTER_CRAFT_BRIEF_PREVIEW_TOOL,
      MERGE_CHAPTER_OUTLINE_BATCH_PREVIEWS_TOOL,
      GENERATE_CHAPTER_OUTLINE_BATCH_PREVIEW_TOOL,
      MERGE_CHAPTER_OUTLINE_PREVIEWS_TOOL,
      GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL,
      GENERATE_STORY_UNITS_PREVIEW_TOOL,
      GENERATE_VOLUME_OUTLINE_PREVIEW_TOOL,
      GENERATE_OUTLINE_PREVIEW_TOOL,
      'generate_guided_step_preview',
      'collect_task_context',
      'collect_chapter_context',
      'inspect_project_context',
    ]);
    if (!previewStep) return undefined;
    return {
      afterStepNo: previewStep.stepNo,
      sourceType: this.timelineSourceTypeForTool(previewStep.tool),
      contextArg: `{{steps.${previewStep.stepNo}.output}}`,
    };
  }

  private ensureTimelineValidationStep(steps: AgentPlanStepSpec[], previewStep: AgentPlanStepSpec, requiresApproval: (tool: string) => boolean): AgentPlanStepSpec[] {
    const previewRef = `{{steps.${previewStep.stepNo}.output}}`;
    const existingValidation = this.latestStepByTools(steps, [VALIDATE_TIMELINE_PREVIEW_TOOL]);
    if (existingValidation) {
      return steps.map((step) => step.tool === VALIDATE_TIMELINE_PREVIEW_TOOL
        ? {
            ...step,
            requiresApproval: requiresApproval(VALIDATE_TIMELINE_PREVIEW_TOOL),
            args: this.removeUndefinedArgs({
              ...step.args,
              preview: step.args.preview ?? previewRef,
              taskContext: step.args.taskContext ?? previewStep.args.context ?? previewStep.args.taskContext,
            }),
          }
        : step);
    }
    return this.insertStepAfter(
      steps,
      previewStep.stepNo,
      this.createPlannedStep(
        '校验计划时间线候选',
        VALIDATE_TIMELINE_PREVIEW_TOOL,
        this.removeUndefinedArgs({ preview: previewRef, taskContext: previewStep.args.context ?? previewStep.args.taskContext }),
        requiresApproval,
      ),
    );
  }

  private timelineSourceTypeForTool(tool: string): string {
    if (tool === GENERATE_CHAPTER_CRAFT_BRIEF_PREVIEW_TOOL) return 'craft_brief';
    if (tool === GENERATE_STORY_UNITS_PREVIEW_TOOL) return 'volume_outline';
    if (tool === GENERATE_VOLUME_OUTLINE_PREVIEW_TOOL) return 'volume_outline';
    if (tool === GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL || tool === MERGE_CHAPTER_OUTLINE_PREVIEWS_TOOL || tool === GENERATE_CHAPTER_OUTLINE_BATCH_PREVIEW_TOOL || tool === MERGE_CHAPTER_OUTLINE_BATCH_PREVIEWS_TOOL) return 'chapter_outline';
    return 'book_outline';
  }

  private latestStepByTools(steps: AgentPlanStepSpec[], tools: string[]): AgentPlanStepSpec | undefined {
    const toolSet = new Set(tools);
    return [...steps].reverse().find((item) => toolSet.has(item.tool));
  }

  /**
   * 导入计划必须形成 preview -> validate -> approval-gated persist 骨架。
   * 预览源优先使用 merge_import_previews；缺少分目标工具时允许 build_import_preview fallback，但不能扩大结构化目标范围。
   */
  private enforceProjectImportPipeline(taskType: unknown, steps: AgentPlanStepSpec[], registeredTools: Set<string>, requiresApproval: (tool: string) => boolean, contextRequestedAssetTypes: ImportAssetType[], importPreviewMode?: ImportPreviewModeDto): AgentPlanStepSpec[] {
    if (taskType !== 'project_import_preview') return steps;
    let normalized = this.constrainImportTargetsToRequestedAssets(steps, contextRequestedAssetTypes);
    const requestedAssetTypes = contextRequestedAssetTypes.length ? contextRequestedAssetTypes : this.requestedAssetTypesFromImportSteps(normalized);
    const effectiveMode = this.effectiveImportPreviewMode(importPreviewMode, requestedAssetTypes);

    normalized = this.ensureBuildImportPreviewScope(normalized, requestedAssetTypes);
    if (effectiveMode === 'quick') {
      normalized = this.ensureQuickImportPreviewSource(normalized, registeredTools, requiresApproval, requestedAssetTypes);
    } else {
      normalized = this.ensureImportBriefStep(normalized, registeredTools, requiresApproval, requestedAssetTypes);
      normalized = this.ensureImportPreviewSource(normalized, registeredTools, requiresApproval, requestedAssetTypes);
      normalized = this.ensureTargetPreviewImportBriefArgs(normalized);
      normalized = this.ensureMergeImportPreviewsStep(normalized, registeredTools, requiresApproval, requestedAssetTypes);
    }

    const previewStep = this.findImportPreviewSourceStep(normalized);
    if (!previewStep) return normalized;
    normalized = this.ensureCrossTargetConsistencyCheckStep(normalized, previewStep, registeredTools, requiresApproval);
    const consistencyStep = [...normalized].reverse().find((step) => step.tool === CROSS_TARGET_CONSISTENCY_CHECK_TOOL);
    normalized = this.ensureValidateImportedAssetsStep(normalized, previewStep, registeredTools, requiresApproval, consistencyStep);

    const latestPreviewStep = this.findImportPreviewSourceStep(normalized) ?? previewStep;
    normalized = this.ensurePersistProjectAssetsStep(normalized, latestPreviewStep, registeredTools, requiresApproval);
    return normalized;
  }

  private effectiveImportPreviewMode(importPreviewMode: ImportPreviewModeDto | undefined, requestedAssetTypes: ImportAssetType[]): 'quick' | 'deep' {
    if (importPreviewMode === 'quick' || importPreviewMode === 'deep') return importPreviewMode;
    if (importPreviewMode === 'auto') return requestedAssetTypes.length > 0 && requestedAssetTypes.length <= 2 ? 'deep' : 'quick';
    return 'deep';
  }

  private constrainImportTargetsToRequestedAssets(steps: AgentPlanStepSpec[], requestedAssetTypes: ImportAssetType[]): AgentPlanStepSpec[] {
    const withoutLegacyOutline = steps.filter((step) => step.tool !== LEGACY_IMPORT_OUTLINE_TOOL);
    if (!requestedAssetTypes.length) return withoutLegacyOutline.length === steps.length ? steps : this.renumberSteps(withoutLegacyOutline);
    const requested = new Set(requestedAssetTypes);
    const filtered = withoutLegacyOutline
      .filter((step) => {
        const assetType = IMPORT_TARGET_ASSET_BY_TOOL.get(step.tool);
        return !assetType || requested.has(assetType);
      })
      .map((step) => {
        if (step.tool === 'merge_import_previews') {
          const args: Record<string, unknown> = { ...step.args, requestedAssetTypes };
          for (const assetType of IMPORT_ASSET_TYPES) {
            if (!requested.has(assetType)) delete args[MERGE_PREVIEW_ARG_BY_ASSET_TYPE[assetType]];
          }
          return { ...step, args };
        }
        if (step.tool === 'build_import_preview') return { ...step, args: { ...step.args, requestedAssetTypes } };
        return step;
      });
    return filtered.length === steps.length ? filtered : this.renumberSteps(filtered);
  }

  private ensureBuildImportPreviewScope(steps: AgentPlanStepSpec[], requestedAssetTypes: ImportAssetType[]): AgentPlanStepSpec[] {
    if (!requestedAssetTypes.length) return steps;
    return steps.map((step) => step.tool === 'build_import_preview' ? { ...step, args: { ...step.args, instruction: step.args.instruction ?? '{{context.userMessage}}', requestedAssetTypes } } : step);
  }

  private ensureQuickImportPreviewSource(steps: AgentPlanStepSpec[], registeredTools: Set<string>, requiresApproval: (tool: string) => boolean, requestedAssetTypes: ImportAssetType[]): AgentPlanStepSpec[] {
    const quickSteps = this.renumberSteps(steps.filter((step) => (
      step.tool !== BUILD_IMPORT_BRIEF_TOOL
      && !IMPORT_TARGET_ASSET_BY_TOOL.has(step.tool)
      && step.tool !== 'merge_import_previews'
    )));
    return this.ensureBuildImportPreviewStep(quickSteps, registeredTools, requiresApproval, requestedAssetTypes);
  }

  private ensureImportBriefStep(steps: AgentPlanStepSpec[], registeredTools: Set<string>, requiresApproval: (tool: string) => boolean, requestedAssetTypes: ImportAssetType[]): AgentPlanStepSpec[] {
    if (!registeredTools.has(BUILD_IMPORT_BRIEF_TOOL)) return steps;
    const hasTargetPreview = steps.some((step) => IMPORT_TARGET_ASSET_BY_TOOL.has(step.tool));
    const canUseRequestedTargetTools = requestedAssetTypes.length > 0 && requestedAssetTypes.every((assetType) => {
      const tool = IMPORT_TARGET_TOOL_BY_ASSET_TYPE[assetType];
      return Boolean(tool && registeredTools.has(tool));
    });
    if (!hasTargetPreview && !canUseRequestedTargetTools) return steps;
    const withoutBrief = this.renumberSteps(steps.filter((step) => step.tool !== BUILD_IMPORT_BRIEF_TOOL));
    const analysisStep = [...withoutBrief].reverse().find((step) => step.tool === 'analyze_source_text');
    if (!analysisStep) return steps;
    const args = this.removeUndefinedArgs({
      analysis: `{{steps.${analysisStep.stepNo}.output}}`,
      instruction: '{{context.userMessage}}',
      requestedAssetTypes: requestedAssetTypes.length ? requestedAssetTypes : undefined,
      projectContext: '{{context.project}}',
    });
    return this.insertStepAfter(withoutBrief, analysisStep.stepNo, {
      id: BUILD_IMPORT_BRIEF_TOOL,
      stepNo: 0,
      name: '生成导入全局简报',
      purpose: '在分目标预览前提炼共同主线、设定、人物、世界规则、语气和风险，供目标 Tool 参考。',
      tool: BUILD_IMPORT_BRIEF_TOOL,
      mode: 'act',
      requiresApproval: requiresApproval(BUILD_IMPORT_BRIEF_TOOL),
      args,
    });
  }

  private ensureImportPreviewSource(steps: AgentPlanStepSpec[], registeredTools: Set<string>, requiresApproval: (tool: string) => boolean, requestedAssetTypes: ImportAssetType[]): AgentPlanStepSpec[] {
    const hasTargetPreview = steps.some((step) => IMPORT_TARGET_ASSET_BY_TOOL.has(step.tool));
    if (requestedAssetTypes.length) {
      const allRequestedTargetToolsAvailable = requestedAssetTypes.every((assetType) => {
        const tool = IMPORT_TARGET_TOOL_BY_ASSET_TYPE[assetType];
        return Boolean(tool && registeredTools.has(tool));
      });
      if (allRequestedTargetToolsAvailable) {
        const withoutFallback = this.renumberSteps(steps.filter((step) => step.tool !== 'build_import_preview'));
        const withTargetPreviews = this.ensureRequestedTargetPreviewSteps(withoutFallback, requiresApproval, requestedAssetTypes);
        if (this.hasAllRequestedTargetPreviewSteps(withTargetPreviews, requestedAssetTypes)) return withTargetPreviews;
      }
      const fallbackSteps = this.renumberSteps(steps.filter((step) => (
        step.tool !== BUILD_IMPORT_BRIEF_TOOL
        && !IMPORT_TARGET_ASSET_BY_TOOL.has(step.tool)
        && step.tool !== 'merge_import_previews'
      )));
      return this.ensureBuildImportPreviewStep(fallbackSteps, registeredTools, requiresApproval, requestedAssetTypes);
    }
    if (this.findImportPreviewSourceStep(steps) || hasTargetPreview) return steps;
    return this.ensureBuildImportPreviewStep(steps, registeredTools, requiresApproval, requestedAssetTypes);
  }

  private ensureRequestedTargetPreviewSteps(steps: AgentPlanStepSpec[], requiresApproval: (tool: string) => boolean, requestedAssetTypes: ImportAssetType[]): AgentPlanStepSpec[] {
    const existingAssetTypes = new Set(steps.map((step) => IMPORT_TARGET_ASSET_BY_TOOL.get(step.tool)).filter((item): item is ImportAssetType => Boolean(item)));
    const missingAssetTypes = requestedAssetTypes.filter((assetType) => !existingAssetTypes.has(assetType));
    if (!missingAssetTypes.length) return steps;
    const analysisStep = [...steps].reverse().find((step) => step.tool === 'analyze_source_text');
    const importBriefStep = [...steps].reverse().find((step) => step.tool === BUILD_IMPORT_BRIEF_TOOL);
    if (!analysisStep) return steps;
    return [
      ...steps,
      ...missingAssetTypes.flatMap((assetType, index) => {
        const tool = IMPORT_TARGET_TOOL_BY_ASSET_TYPE[assetType];
        if (!tool) return [];
        const args = this.removeUndefinedArgs({
          analysis: `{{steps.${analysisStep.stepNo}.output}}`,
          importBrief: importBriefStep ? `{{steps.${importBriefStep.stepNo}.output}}` : undefined,
          instruction: '{{context.userMessage}}',
          projectContext: '{{context.project}}',
        });
        return [{
          id: tool,
          stepNo: steps.length + index + 1,
          name: IMPORT_TARGET_STEP_NAME_BY_ASSET_TYPE[assetType],
          purpose: `按用户选择的 ${assetType} 目标生成专用导入预览。`,
          tool,
          mode: 'act' as const,
          requiresApproval: requiresApproval(tool),
          args,
        }];
      }),
    ];
  }

  private ensureTargetPreviewImportBriefArgs(steps: AgentPlanStepSpec[]): AgentPlanStepSpec[] {
    const importBriefStep = [...steps].reverse().find((step) => step.tool === BUILD_IMPORT_BRIEF_TOOL);
    if (!importBriefStep) return steps;
    return steps.map((step) => (
      IMPORT_TARGET_ASSET_BY_TOOL.has(step.tool)
        ? { ...step, args: { ...step.args, importBrief: `{{steps.${importBriefStep.stepNo}.output}}` } }
        : step
    ));
  }

  private hasAllRequestedTargetPreviewSteps(steps: AgentPlanStepSpec[], requestedAssetTypes: ImportAssetType[]): boolean {
    const existingTools = new Set(steps.map((step) => step.tool));
    return requestedAssetTypes.every((assetType) => {
      const tool = IMPORT_TARGET_TOOL_BY_ASSET_TYPE[assetType];
      return Boolean(tool && existingTools.has(tool));
    });
  }

  private ensureBuildImportPreviewStep(steps: AgentPlanStepSpec[], registeredTools: Set<string>, requiresApproval: (tool: string) => boolean, requestedAssetTypes: ImportAssetType[]): AgentPlanStepSpec[] {
    if (this.findImportPreviewSourceStep(steps) || !registeredTools.has('build_import_preview')) return steps;
    const analysisStep = [...steps].reverse().find((step) => step.tool === 'analyze_source_text');
    if (!analysisStep) return steps;
    const args = this.removeUndefinedArgs({
      analysis: `{{steps.${analysisStep.stepNo}.output}}`,
      instruction: '{{context.userMessage}}',
      requestedAssetTypes: requestedAssetTypes.length ? requestedAssetTypes : undefined,
    });
    return [
      ...steps,
      {
        id: 'build_import_preview',
        stepNo: steps.length + 1,
        name: '生成导入预览',
        purpose: '在专用目标预览工具缺失时，按用户选择的目标产物范围生成兼容导入预览。',
        tool: 'build_import_preview',
        mode: 'act',
        requiresApproval: requiresApproval('build_import_preview'),
        args,
      },
    ];
  }

  private ensureMergeImportPreviewsStep(steps: AgentPlanStepSpec[], registeredTools: Set<string>, requiresApproval: (tool: string) => boolean, requestedAssetTypes: ImportAssetType[]): AgentPlanStepSpec[] {
    if (!registeredTools.has('merge_import_previews')) return steps;
    const targetPreviewSteps = steps.filter((step) => IMPORT_TARGET_ASSET_BY_TOOL.has(step.tool));
    if (!targetPreviewSteps.length) return steps;
    const requested = requestedAssetTypes.length ? requestedAssetTypes : [...new Set(targetPreviewSteps.map((step) => IMPORT_TARGET_ASSET_BY_TOOL.get(step.tool)).filter((item): item is ImportAssetType => Boolean(item)))];
    const mergeArgs = this.buildMergeImportPreviewArgs(steps, requested);
    const mergeStep = steps.find((step) => step.tool === 'merge_import_previews');
    if (mergeStep) {
      const latestTargetStepNo = Math.max(...targetPreviewSteps.map((step) => step.stepNo));
      if (mergeStep.stepNo <= latestTargetStepNo) {
        const withoutMerge = this.renumberSteps(steps.filter((step) => step.tool !== 'merge_import_previews'));
        return this.ensureMergeImportPreviewsStep(withoutMerge, registeredTools, requiresApproval, requested);
      }
      return steps.map((step) => step.tool === 'merge_import_previews' ? { ...step, requiresApproval: requiresApproval('merge_import_previews'), args: mergeArgs } : step);
    }
    return [
      ...steps,
      {
        id: 'merge_import_previews',
        stepNo: steps.length + 1,
        name: '合并目标产物导入预览',
        purpose: '把本次用户选择的目标产物预览合并为统一导入预览，供校验和审批写入使用。',
        tool: 'merge_import_previews',
        mode: 'act',
        requiresApproval: requiresApproval('merge_import_previews'),
        args: mergeArgs,
      },
    ];
  }

  private buildMergeImportPreviewArgs(steps: AgentPlanStepSpec[], requestedAssetTypes: ImportAssetType[]) {
    const args: Record<string, unknown> = { requestedAssetTypes };
    for (const assetType of requestedAssetTypes) {
      const tool = IMPORT_TARGET_TOOL_BY_ASSET_TYPE[assetType];
      if (!tool) continue;
      const step = [...steps].reverse().find((item) => item.tool === tool);
      if (step) args[MERGE_PREVIEW_ARG_BY_ASSET_TYPE[assetType]] = `{{steps.${step.stepNo}.output}}`;
    }
    return args;
  }

  private ensureCrossTargetConsistencyCheckStep(steps: AgentPlanStepSpec[], previewStep: AgentPlanStepSpec, registeredTools: Set<string>, requiresApproval: (tool: string) => boolean): AgentPlanStepSpec[] {
    if (!registeredTools.has(CROSS_TARGET_CONSISTENCY_CHECK_TOOL)) return steps;
    const previewRef = `{{steps.${previewStep.stepNo}.output}}`;
    const checkStep = steps.find((step) => step.tool === CROSS_TARGET_CONSISTENCY_CHECK_TOOL);
    if (checkStep) {
      if (checkStep.stepNo > previewStep.stepNo) {
        return steps.map((step) => step.tool === CROSS_TARGET_CONSISTENCY_CHECK_TOOL ? { ...step, requiresApproval: requiresApproval(CROSS_TARGET_CONSISTENCY_CHECK_TOOL), args: { ...step.args, preview: previewRef, instruction: '{{context.userMessage}}' } } : step);
      }
      const withoutCheck = this.renumberSteps(steps.filter((step) => step.tool !== CROSS_TARGET_CONSISTENCY_CHECK_TOOL));
      const nextPreviewStep = this.findImportPreviewSourceStep(withoutCheck);
      return nextPreviewStep ? this.insertStepAfter(withoutCheck, nextPreviewStep.stepNo, this.createPlannedStep('跨目标一致性检查', CROSS_TARGET_CONSISTENCY_CHECK_TOOL, { preview: `{{steps.${nextPreviewStep.stepNo}.output}}`, instruction: '{{context.userMessage}}' }, requiresApproval)) : withoutCheck;
    }
    return this.insertStepAfter(steps, previewStep.stepNo, this.createPlannedStep('跨目标一致性检查', CROSS_TARGET_CONSISTENCY_CHECK_TOOL, { preview: previewRef, instruction: '{{context.userMessage}}' }, requiresApproval));
  }

  private ensureValidateImportedAssetsStep(steps: AgentPlanStepSpec[], previewStep: AgentPlanStepSpec, registeredTools: Set<string>, requiresApproval: (tool: string) => boolean, afterStep?: AgentPlanStepSpec): AgentPlanStepSpec[] {
    if (!registeredTools.has('validate_imported_assets')) return steps;
    const previewRef = `{{steps.${previewStep.stepNo}.output}}`;
    const afterStepNo = afterStep?.stepNo ?? previewStep.stepNo;
    const validateStep = steps.find((step) => step.tool === 'validate_imported_assets');
    if (validateStep) {
      if (validateStep.stepNo > afterStepNo) {
        return steps.map((step) => step.tool === 'validate_imported_assets' ? { ...step, requiresApproval: requiresApproval('validate_imported_assets'), args: { ...step.args, preview: previewRef } } : step);
      }
      const withoutValidate = this.renumberSteps(steps.filter((step) => step.tool !== 'validate_imported_assets'));
      const nextPreviewStep = this.findImportPreviewSourceStep(withoutValidate);
      const nextAfterStep = [...withoutValidate].reverse().find((step) => step.tool === CROSS_TARGET_CONSISTENCY_CHECK_TOOL && (!nextPreviewStep || step.stepNo > nextPreviewStep.stepNo));
      return nextPreviewStep ? this.insertStepAfter(withoutValidate, nextAfterStep?.stepNo ?? nextPreviewStep.stepNo, this.createPlannedStep('校验导入预览', 'validate_imported_assets', { preview: `{{steps.${nextPreviewStep.stepNo}.output}}` }, requiresApproval)) : withoutValidate;
    }
    return this.insertStepAfter(steps, afterStepNo, this.createPlannedStep('校验导入预览', 'validate_imported_assets', { preview: previewRef }, requiresApproval));
  }

  private ensurePersistProjectAssetsStep(steps: AgentPlanStepSpec[], previewStep: AgentPlanStepSpec, registeredTools: Set<string>, requiresApproval: (tool: string) => boolean): AgentPlanStepSpec[] {
    if (!registeredTools.has('persist_project_assets')) return steps;
    const previewRef = `{{steps.${previewStep.stepNo}.output}}`;
    const validateStep = [...steps].reverse().find((step) => step.tool === 'validate_imported_assets');
    const afterStepNo = validateStep?.stepNo ?? previewStep.stepNo;
    const persistStep = steps.find((step) => step.tool === 'persist_project_assets');
    if (persistStep) {
      if (persistStep.stepNo <= afterStepNo) {
        const withoutPersist = this.renumberSteps(steps.filter((step) => step.tool !== 'persist_project_assets'));
        const nextPreviewStep = this.findImportPreviewSourceStep(withoutPersist);
        if (!nextPreviewStep) return withoutPersist;
        const nextValidateStep = [...withoutPersist].reverse().find((step) => step.tool === 'validate_imported_assets');
        const nextAfterStepNo = nextValidateStep?.stepNo ?? nextPreviewStep.stepNo;
        return this.insertStepAfter(withoutPersist, nextAfterStepNo, {
          ...persistStep,
          stepNo: 0,
          requiresApproval: requiresApproval('persist_project_assets'),
          args: { ...persistStep.args, preview: `{{steps.${nextPreviewStep.stepNo}.output}}` },
        });
      }
      return steps.map((step) => step.tool === 'persist_project_assets' ? { ...step, requiresApproval: requiresApproval('persist_project_assets'), args: { ...step.args, preview: previewRef } } : step);
    }
    return this.insertStepAfter(steps, afterStepNo, {
      id: 'persist_project_assets',
      stepNo: 0,
      name: '审批后写入导入资产',
      purpose: '在用户确认执行后，将本次导入预览写入所选择的项目资产。',
      tool: 'persist_project_assets',
      mode: 'act',
      requiresApproval: requiresApproval('persist_project_assets'),
      args: { preview: previewRef },
    });
  }

  private findImportPreviewSourceStep(steps: AgentPlanStepSpec[]) {
    const ordered = [...steps].sort((a, b) => b.stepNo - a.stepNo);
    return ordered.find((step) => step.tool === 'merge_import_previews')
      ?? ordered.find((step) => step.tool === 'build_import_preview');
  }

  private requestedAssetTypesFromImportSteps(steps: AgentPlanStepSpec[]): ImportAssetType[] {
    for (const step of steps) {
      if (step.tool === 'merge_import_previews' || step.tool === 'build_import_preview') {
        const explicit = this.explicitImportAssetTypes(this.asRecord(step.args).requestedAssetTypes);
        if (explicit.length) return explicit;
      }
    }
    return [];
  }

  private insertStepAfter(steps: AgentPlanStepSpec[], afterStepNo: number, step: AgentPlanStepSpec): AgentPlanStepSpec[] {
    const insertAt = afterStepNo + 1;
    const shifted = steps.map((item) =>
      item.stepNo >= insertAt
        ? {
            ...item,
            stepNo: item.stepNo + 1,
            args: this.rewriteNumericStepReferences(item.args, insertAt, 1) as Record<string, unknown>,
            ...(item.runIf ? { runIf: { ...item.runIf, ref: this.rewriteNumericStepReferences(item.runIf.ref, insertAt, 1) as string } } : {}),
          }
        : item,
    );
    return [...shifted, { ...step, stepNo: insertAt }].sort((a, b) => a.stepNo - b.stepNo);
  }

  private renumberSteps(steps: AgentPlanStepSpec[]): AgentPlanStepSpec[] {
    const ordered = [...steps].sort((a, b) => a.stepNo - b.stepNo);
    const stepNoMap = new Map<number, number>();
    ordered.forEach((step, index) => stepNoMap.set(step.stepNo, index + 1));
    return ordered.map((step, index) => ({
      ...step,
      stepNo: index + 1,
      args: this.rewriteNumericStepReferencesByMap(step.args, stepNoMap) as Record<string, unknown>,
      ...(step.runIf ? { runIf: { ...step.runIf, ref: this.rewriteNumericStepReferencesByMap(step.runIf.ref, stepNoMap) as string } } : {}),
    }));
  }

  private rewriteNumericStepReferences(value: unknown, fromStepNo: number, offset: number): unknown {
    if (typeof value === 'string') {
      return value.replace(/{{steps\.(\d+)\.output/g, (_match, rawStepNo) => `{{steps.${Number(rawStepNo) >= fromStepNo ? Number(rawStepNo) + offset : Number(rawStepNo)}.output`);
    }
    if (Array.isArray(value)) return value.map((item) => this.rewriteNumericStepReferences(item, fromStepNo, offset));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, this.rewriteNumericStepReferences(item, fromStepNo, offset)]));
    return value;
  }

  private rewriteNumericStepReferencesByMap(value: unknown, stepNoMap: Map<number, number>): unknown {
    if (typeof value === 'string') {
      return value.replace(/{{steps\.(\d+)\.output/g, (match, rawStepNo) => {
        const nextStepNo = stepNoMap.get(Number(rawStepNo));
        return nextStepNo ? `{{steps.${nextStepNo}.output` : match;
      });
    }
    if (Array.isArray(value)) return value.map((item) => this.rewriteNumericStepReferencesByMap(item, stepNoMap));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, this.rewriteNumericStepReferencesByMap(item, stepNoMap)]));
    return value;
  }

  private containsWholeStepOutputReference(value: unknown, step: AgentPlanStepSpec): boolean {
    if (typeof value === 'string') {
      const normalized = value.replace(/\s+/g, '');
      if (normalized === `{{steps.${step.stepNo}.output}}`) return true;
      return Boolean(step.id && normalized === `{{steps.${step.id}.output}}`);
    }
    if (Array.isArray(value)) return value.some((item) => this.containsWholeStepOutputReference(item, step));
    if (value && typeof value === 'object') return Object.values(value).some((item) => this.containsWholeStepOutputReference(item, step));
    return false;
  }

  private removeUndefinedArgs(args: Record<string, unknown>) {
    return Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
  }

  private positiveInt(value: unknown): number | undefined {
    const numeric = Number(value);
    return Number.isInteger(numeric) && numeric > 0 ? numeric : undefined;
  }

  /** 统计 Planner 的模型调用次数，避免 JSON 修复循环失控。 */
  private consumeLlmCall(budget: PlannerLlmBudget, stage: string) {
    if (budget.used >= budget.max) throw new Error(`Planner LLM 调用超过上限：${budget.max}（阶段：${stage}）`);
    budget.used += 1;
  }

  /** 校验 Tool 参数中的变量引用只能读取前序步骤输出，避免计划形成循环依赖。 */
  private assertArgsOnlyReferencePreviousSteps(value: unknown, currentStepNo: number, previousStepIds: Set<string> = new Set()) {
    if (typeof value === 'string') {
      if (value.match(/^{{runtime\.(?:currentDraftId|currentChapterId)}}$/)) return;
      if (value.match(/^{{context\.[\w.]+}}$/)) return;
      const match = value.match(/^{{steps\.(\d+)\.output(?:\.[\w.]+)?}}$/);
      if (match && Number(match[1]) >= currentStepNo) throw new Error(`LLM Plan 第 ${currentStepNo} 步引用了非前序步骤 ${match[1]}`);
      const namedMatch = value.match(/^{{steps\.([A-Za-z][\w-]*)\.output(?:\.[\w.]+)?}}$/);
      if (namedMatch && !previousStepIds.has(namedMatch[1])) throw new Error(`LLM Plan 第 ${currentStepNo} 步引用了非前序步骤 ID：${namedMatch[1]}`);
      if (!match && !namedMatch && /^{{[^{}]+}}$/.test(value)) throw new Error(`LLM Plan 第 ${currentStepNo} 步使用了未知模板引用：${value}`);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item) => this.assertArgsOnlyReferencePreviousSteps(item, currentStepNo, previousStepIds));
      return;
    }
    if (value && typeof value === 'object') {
      Object.values(value).forEach((item) => this.assertArgsOnlyReferencePreviousSteps(item, currentStepNo, previousStepIds));
    }
  }

  /** 校验条件执行表达式只读取前序步骤或运行时当前草稿，避免条件分支形成循环依赖。 */
  private normalizeRunIf(value: unknown, currentStepNo: number): AgentStepCondition | undefined {
    const record = this.asRecord(value);
    if (!Object.keys(record).length) return undefined;
    if (typeof record.ref !== 'string') throw new Error(`LLM Plan 第 ${currentStepNo} 步 runIf.ref 必须是字符串`);
    const operator = record.operator;
    const allowed = new Set<AgentStepCondition['operator']>(['exists', 'not_exists', 'truthy', 'falsy', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte']);
    if (!allowed.has(operator as AgentStepCondition['operator'])) throw new Error(`LLM Plan 第 ${currentStepNo} 步 runIf.operator 非法`);
    this.assertArgsOnlyReferencePreviousSteps(record.ref, currentStepNo);
    return { ref: record.ref, operator: operator as AgentStepCondition['operator'], ...(record.value !== undefined ? { value: record.value } : {}) };
  }

  private normalizeStepId(value: unknown, tool: string, stepNo: number, used: Set<string>) {
    const raw = typeof value === 'string' && value.trim() ? value.trim() : tool;
    const base = raw.replace(/[^A-Za-z0-9_-]/g, '_').replace(/^[^A-Za-z]+/, '') || `step_${stepNo}`;
    if (!used.has(base)) return base;
    return `${base}_${stepNo}`;
  }

  private normalizeOnFailure(value: unknown): AgentPlanStepSpec['onFailure'] | undefined {
    const record = this.asRecord(value);
    const strategy = record.strategy;
    if (!['replan', 'ask_user', 'fail_fast', 'skip'].includes(String(strategy))) return undefined;
    return { strategy: strategy as NonNullable<AgentPlanStepSpec['onFailure']>['strategy'], reason: typeof record.reason === 'string' ? record.reason : '按工具失败情况处理。' };
  }

  private normalizeTargetArtifacts(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()).slice(0, 12))];
  }

  private normalizeClarificationChoices(value: unknown): NonNullable<NonNullable<RouteDecision['ambiguity']>['choices']> {
    if (!Array.isArray(value)) return [];
    return value
      .map((item, index) => {
        const record = this.asRecord(item);
        const label = typeof record.label === 'string' && record.label.trim() ? record.label.trim() : '';
        if (!label) return undefined;
        return this.removeUndefinedArgs({
          id: typeof record.id === 'string' && record.id.trim() ? record.id.trim() : `choice_${index + 1}`,
          label,
          payload: record.payload,
        }) as { id?: string; label: string; payload?: unknown };
      })
      .filter((item): item is { id?: string; label: string; payload?: unknown } => Boolean(item))
      .slice(0, 5);
  }

  private withRouteTargetArtifacts(plan: AgentPlanSpec, route?: RouteDecision): AgentPlanSpec {
    const targetArtifacts = [...new Set([...(route?.targetArtifacts ?? []), ...(plan.targetArtifacts ?? [])])];
    return targetArtifacts.length ? { ...plan, targetArtifacts } : plan;
  }

  private normalizeMissingInfo(value: unknown): AgentPlanSpec['missingInfo'] {
    if (!Array.isArray(value)) return [];
    return value.map((item) => this.asRecord(item)).filter((item) => typeof item.field === 'string' && typeof item.reason === 'string').map((item) => ({ field: String(item.field), reason: String(item.reason), canResolveByTool: Boolean(item.canResolveByTool), ...(typeof item.resolverTool === 'string' ? { resolverTool: item.resolverTool } : {}) }));
  }

  private normalizeRequiredContext(value: unknown): AgentPlanSpec['requiredContext'] {
    if (!Array.isArray(value)) return [];
    const allowed = new Set(['agent_context', 'resolver', 'tool', 'user']);
    return value.map((item) => this.asRecord(item)).filter((item) => typeof item.name === 'string' && typeof item.reason === 'string').map((item) => ({ name: String(item.name), reason: String(item.reason), source: allowed.has(String(item.source)) ? item.source as 'agent_context' | 'resolver' | 'tool' | 'user' : 'tool' }));
  }

  private normalizeRiskReview(value: unknown, requiresApproval: boolean, fallbackReasons: string[]): AgentPlanSpec['riskReview'] {
    const record = this.asRecord(value);
    const riskLevel = ['low', 'medium', 'high'].includes(String(record.riskLevel)) ? record.riskLevel as 'low' | 'medium' | 'high' : (requiresApproval ? 'medium' : 'low');
    const reasons = this.stringArray(record.reasons, fallbackReasons);
    return { riskLevel, reasons, requiresApproval, approvalMessage: typeof record.approvalMessage === 'string' && record.approvalMessage.trim() ? record.approvalMessage.trim() : (requiresApproval ? '确认后将执行写入或有副作用步骤。' : '该计划默认只包含低风险只读步骤。') };
  }

  private normalizeUserVisiblePlan(value: unknown, summary: string, steps: AgentPlanStepSpec[]): AgentPlanSpec['userVisiblePlan'] {
    const record = this.asRecord(value);
    const bullets = this.stringArray(record.bullets, steps.map((step) => step.purpose ?? step.name));
    return { summary: typeof record.summary === 'string' && record.summary.trim() ? record.summary.trim() : summary, bullets, hiddenTechnicalSteps: record.hiddenTechnicalSteps !== false };
  }

  private optionalPositiveInt(value: unknown, label: string): number | undefined {
    if (value === undefined || value === null || value === '') return undefined;
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric < 1) throw new Error(`LLM route classifier returned invalid ${label}.`);
    return numeric;
  }

  private optionalChapterCountSource(value: unknown, label: string): OutlineChapterCountSource | undefined {
    if (value === undefined || value === null || value === '') return undefined;
    const source = String(value);
    const allowed = new Set<OutlineChapterCountSource>(['context_volume', 'generated_volume', 'user_explicit', 'planner_unspecified']);
    if (!allowed.has(source as OutlineChapterCountSource)) throw new Error(`LLM route classifier returned invalid ${label}.`);
    return source as OutlineChapterCountSource;
  }

  private nonEmptyStringArray(value: unknown): string[] {
    return this.stringArray(value, []);
  }

  private failureDetail(stage: string, error: unknown) {
    return { stage, message: error instanceof Error ? error.message : String(error) };
  }

  private asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  }

  private stringArray(value: unknown, fallback: string[]): string[] {
    const items = Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()) : [];
    return items.length ? items : fallback;
  }

  private explicitImportAssetTypes(value: unknown): ImportAssetType[] {
    if (!Array.isArray(value)) return [];
    const normalized = value.filter((item): item is ImportAssetType => typeof item === 'string' && IMPORT_ASSET_TYPES.includes(item as ImportAssetType));
    return [...new Set(normalized)];
  }

  /** LLM 可以选择的任务类型白名单；后端只限制边界，不再做语义分类裁决。 */
  private listTaskTypes(): string[] {
    return [...new Set(this.skills.list().flatMap((skill) => skill.taskTypes))];
  }

}
