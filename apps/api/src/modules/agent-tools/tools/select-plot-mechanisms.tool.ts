import { BadRequestException, Injectable } from '@nestjs/common';
import { BaseTool, ToolContext } from '../base-tool';
import type { ToolManifestV2 } from '../tool-manifest.types';
import { DEFAULT_LLM_TIMEOUT_MS } from '../../llm/llm-timeout.constants';
import { LlmGatewayService } from '../../llm/llm-gateway.service';
import type { LlmChatMessage } from '../../llm/dto/llm-chat.dto';
import {
  PLOT_MECHANISM_PATTERN_TYPES,
  PLOT_MECHANISM_PATTERN_TYPE_SET,
} from '../../plot-mechanisms/plot-mechanism.constants';
import {
  PlotMechanismsService,
  type PlotMechanismCandidate,
  type PlotMechanismSummary,
} from '../../plot-mechanisms/plot-mechanisms.service';
import { recordToolLlmUsage } from './import-preview-llm-usage';

const DEFAULT_SELECTED_PLOT_MECHANISM_LIMIT = 3;
const MAX_SELECTED_PLOT_MECHANISM_LIMIT = 12;
const SUMMARY_LIMIT_PER_CATEGORY = 50;
const SUMMARY_TOTAL_LIMIT = 150;

const PLOT_MECHANISM_CATEGORY_LABELS: Record<string, { label: string; description: string }> = {
  plot_funny: { label: '搞笑', description: '误会、反差、话术错位、制度荒诞等轻喜剧机制' },
  plot_meme: { label: '梗点', description: '可传播的记忆点、口头禅、名场面或重复回收桥段' },
  plot_horror: { label: '惊悚', description: '危险逼近、感官不安、未知威胁和压迫升级' },
  plot_mystery: { label: '悬疑', description: '线索误读、证词冲突、信息反转和公平揭示' },
  plot_burning: { label: '燃点', description: '逆势反击、公开选择、代价承担和气势爆发' },
  plot_satisfying: { label: '爽点', description: '压抑释放、能力兑现、资源翻盘和清晰回报' },
  plot_romance: { label: '感情', description: '暧昧推进、关系选择、信任试探和情绪确认' },
  plot_angst: { label: '虐点', description: '误解、牺牲、无法解释的选择和情绪代价' },
  plot_power: { label: '权谋', description: '规则博弈、阵营试探、筹码交换和局势反制' },
  plot_adventure: { label: '冒险/探索', description: '进入未知区域、环境阻力、发现和撤离压力' },
};

interface SelectPlotMechanismsInput {
  instruction?: string;
  requestedCategories?: string[] | string;
  limit?: number;
  volumeNo?: number;
  chapterNo?: number;
  chapterObjective?: string;
  chapterConflict?: string;
  targetMood?: string[];
  progressTypes?: string[];
}

interface SelectPlotMechanismsOutput {
  candidates: PlotMechanismCandidate[];
  selectedCategories: string[];
  categoryRationale: string[];
  selectionRationale: string[];
  riskNotes: string[];
  sourceTrace: PlotMechanismCandidate['sourceTrace'][];
  diagnostics: {
    totalActive: number;
    summaryCandidateCount: number;
    returned: number;
    capped: boolean;
    categorySelectionSource: 'explicit' | 'llm';
  };
}

interface CategorySelectionResult {
  requestedCategories: string[];
  categoryRationale: string[];
}

interface IdSelectionResult {
  selectedIds: string[];
  selectionRationale: string[];
  riskNotes: string[];
}

@Injectable()
export class SelectPlotMechanismsTool implements BaseTool<SelectPlotMechanismsInput, SelectPlotMechanismsOutput> {
  name = 'select_plot_mechanisms';
  description = 'Read-only LLM-assisted selection from the global built-in plot mechanism library for chapter outline or Chapter.craftBrief planning. It does not write database records or prose.';
  inputSchema = {
    type: 'object' as const,
    properties: {
      instruction: { type: 'string' as const },
      requestedCategories: {
        type: ['array', 'string'] as const,
        items: { type: 'string' as const },
      },
      limit: { type: 'number' as const },
      volumeNo: { type: 'number' as const },
      chapterNo: { type: 'number' as const },
      chapterObjective: { type: 'string' as const },
      chapterConflict: { type: 'string' as const },
      targetMood: { type: 'array' as const, items: { type: 'string' as const } },
      progressTypes: { type: 'array' as const, items: { type: 'string' as const } },
    },
  };
  outputSchema = {
    type: 'object' as const,
    required: ['candidates', 'selectedCategories', 'categoryRationale', 'selectionRationale', 'riskNotes', 'sourceTrace', 'diagnostics'],
    properties: {
      candidates: { type: 'array' as const, items: { type: 'object' as const } },
      selectedCategories: { type: 'array' as const, items: { type: 'string' as const } },
      categoryRationale: { type: 'array' as const, items: { type: 'string' as const } },
      selectionRationale: { type: 'array' as const, items: { type: 'string' as const } },
      riskNotes: { type: 'array' as const, items: { type: 'string' as const } },
      sourceTrace: { type: 'array' as const, items: { type: 'object' as const } },
      diagnostics: { type: 'object' as const },
    },
  };
  allowedModes: Array<'plan' | 'act'> = ['plan', 'act'];
  riskLevel: 'low' = 'low';
  requiresApproval = false;
  sideEffects: string[] = [];
  manifest: ToolManifestV2 = {
    name: this.name,
    displayName: '挑选剧情机制',
    description: '让 LLM 先选择机制分类，再阅读所选分类的全局内置轻量概况并挑选机制 ID，最后只返回这些 ID 对应的详情和 sourceTrace；工具只读，不写库，不生成正文。',
    whenToUse: [
      '用户说剧情不水、加搞笑、加悬疑、加燃点、加爽点、从剧情库挑桥段时，先用本工具选择机制，再生成或重写章节细纲/Chapter.craftBrief。',
      '需要在章节规划前从全局共享剧情机制库中挑 1-3 个只读计划资产时使用。',
    ],
    whenNotToUse: [
      '用户要求写正文时仍走 write_chapter 或 write_chapter_series。',
      '用户要求拆场景或编辑 SceneCard 时仍走 SceneCard 链路。',
      '不要用本工具持久化剧情机制、创建 ChapterPattern、导入种子或在 LLM 失败后确定性补剧情。',
    ],
    inputSchema: this.inputSchema,
    outputSchema: this.outputSchema,
    parameterHints: {
      instruction: { source: 'user_message', description: '用户原话，例如“第 12 章更悬疑但不要水”。LLM 用它选择分类和 ID。' },
      requestedCategories: { source: 'user_message', description: '可选显式分类，如 plot_mystery。未提供时由 LLM 先选择分类，后端不按关键词猜语义。' },
      limit: { source: 'user_message', description: '最多返回多少个详情；默认 3，最高 12。单章生成通常传 3。' },
      chapterNo: { source: 'user_message', description: '目标章节号，仅作为 LLM 选择上下文，不由后端做语义判断。' },
      chapterObjective: { source: 'previous_step', description: '可选章节目标，帮助 LLM 判断机制是否服务本章目标。' },
      chapterConflict: { source: 'previous_step', description: '可选章节冲突，帮助 LLM 判断机制是否能制造不可逆变化。' },
    },
    examples: [
      {
        user: '从剧情机制库里挑 1-3 个适合第 12 章的机制，帮我重写这一章细纲，让剧情更悬疑但不要水。',
        plan: [
          { tool: 'inspect_project_context', args: { focus: ['outline', 'volumes', 'chapters', 'characters'] } },
          { tool: 'select_plot_mechanisms', args: { chapterNo: 12, instruction: '{{context.userMessage}}', limit: 3 } },
          { tool: 'generate_chapter_outline_preview', args: { context: '{{steps.1.output}}', chapterNo: 12, instruction: '{{context.userMessage}}', plotMechanismCandidates: '{{steps.2.output.candidates}}' } },
        ],
      },
    ],
    allowedModes: this.allowedModes,
    riskLevel: this.riskLevel,
    requiresApproval: this.requiresApproval,
    sideEffects: this.sideEffects,
  };

  constructor(
    private readonly llm: LlmGatewayService,
    private readonly plotMechanismsService: PlotMechanismsService,
  ) {}

  async run(args: SelectPlotMechanismsInput, context: ToolContext): Promise<SelectPlotMechanismsOutput> {
    const selectedLimit = this.normalizeSelectionLimit(args.limit);
    const categorySelectionSource = this.hasExplicitCategories(args.requestedCategories) ? 'explicit' : 'llm';
    const categorySelection = categorySelectionSource === 'explicit'
      ? {
        requestedCategories: this.normalizeCategories(args.requestedCategories),
        categoryRationale: ['已收到显式剧情机制分类；后端只做分类白名单结构校验，不按语义改写分类。'],
      }
      : await this.selectCategoriesWithLlm(args, context);

    if (!categorySelection.requestedCategories.length) {
      return this.emptyOutput(categorySelection, categorySelectionSource, [
        'LLM 未选择任何机制分类；本次不向后续生成工具传入剧情机制详情。',
      ]);
    }

    const summaryResult = await this.plotMechanismsService.listActiveSummaries({
      projectId: context.projectId,
      requestedCategories: categorySelection.requestedCategories,
      limitPerCategory: SUMMARY_LIMIT_PER_CATEGORY,
      maxTotal: SUMMARY_TOTAL_LIMIT,
    });

    if (!summaryResult.summaries.length) {
      return this.emptyOutput(categorySelection, categorySelectionSource, [
        '所选分类下没有全局内置剧情机制；本次不向后续生成工具传入机制详情。',
      ], summaryResult.diagnostics.totalActive, summaryResult.diagnostics.capped);
    }

    const idSelection = await this.selectIdsWithLlm(args, context, summaryResult.summaries, selectedLimit);
    if (!idSelection.selectedIds.length) {
      return {
        candidates: [],
        selectedCategories: categorySelection.requestedCategories,
        categoryRationale: categorySelection.categoryRationale,
        selectionRationale: idSelection.selectionRationale,
        riskNotes: [
          ...idSelection.riskNotes,
          'LLM 判断没有足够贴合本章的全局内置机制；后续生成可以不用机制，并在 risks 中说明原因。',
        ],
        sourceTrace: [],
        diagnostics: {
          totalActive: summaryResult.diagnostics.totalActive,
          summaryCandidateCount: summaryResult.summaries.length,
          returned: 0,
          capped: summaryResult.diagnostics.capped,
          categorySelectionSource,
        },
      };
    }

    const detailResult = await this.plotMechanismsService.getActiveCandidatesByIds({
      projectId: context.projectId,
      ids: idSelection.selectedIds,
      limit: selectedLimit,
    });

    return {
      candidates: detailResult.candidates,
      selectedCategories: categorySelection.requestedCategories,
      categoryRationale: categorySelection.categoryRationale,
      selectionRationale: idSelection.selectionRationale,
      riskNotes: [
        ...idSelection.riskNotes,
        '剧情机制是只读计划资产，不是正文模板；后续生成每章最多改写使用 1-3 个，也可以不用。',
        'LLM 失败、结构不完整或质量审查失败时必须重试或失败，不使用机制做确定性补剧情 fallback。',
      ],
      sourceTrace: detailResult.candidates.map((candidate) => candidate.sourceTrace),
      diagnostics: {
        totalActive: summaryResult.diagnostics.totalActive,
        summaryCandidateCount: summaryResult.summaries.length,
        returned: detailResult.candidates.length,
        capped: summaryResult.diagnostics.capped,
        categorySelectionSource,
      },
    };
  }

  private async selectCategoriesWithLlm(args: SelectPlotMechanismsInput, context: ToolContext): Promise<CategorySelectionResult> {
    const response = await this.llm.chatJson<unknown>(
      this.buildCategorySelectionMessages(args),
      {
        appStep: 'planner',
        timeoutMs: DEFAULT_LLM_TIMEOUT_MS,
        retries: 0,
        jsonMode: true,
        jsonSchema: this.categorySelectionJsonSchema(),
        maxTokens: 1200,
        temperature: 0.1,
      },
    );
    recordToolLlmUsage(context, 'plot_mechanism_category_selection', response.result);
    return this.normalizeCategorySelection(response.data);
  }

  private async selectIdsWithLlm(
    args: SelectPlotMechanismsInput,
    context: ToolContext,
    summaries: PlotMechanismSummary[],
    selectedLimit: number,
  ): Promise<IdSelectionResult> {
    const response = await this.llm.chatJson<unknown>(
      this.buildIdSelectionMessages(args, summaries, selectedLimit),
      {
        appStep: 'planner',
        timeoutMs: DEFAULT_LLM_TIMEOUT_MS,
        retries: 0,
        jsonMode: true,
        jsonSchema: this.idSelectionJsonSchema(summaries.map((summary) => summary.id), selectedLimit),
        maxTokens: 2200,
        temperature: 0.1,
      },
    );
    recordToolLlmUsage(context, 'plot_mechanism_id_selection', response.result);
    return this.normalizeIdSelection(response.data, summaries.map((summary) => summary.id), selectedLimit);
  }

  private buildCategorySelectionMessages(args: SelectPlotMechanismsInput): LlmChatMessage[] {
    return [
      {
        role: 'system',
        content: [
          '你是剧情机制库的分类选择器，只做语义选择，不生成正文、不生成细纲、不写库。',
          '后端不会用关键词或正则判断“悬疑/搞笑/燃点”等复杂创作语义；你必须基于用户目标和章节上下文选择 0-3 个分类。',
          '只返回严格 JSON，字段为 requestedCategories 和 categoryRationale。',
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify({
          task: '先选择最适合当前章节规划的剧情机制分类。',
          allowedCategories: this.categoryDirectory(),
          userInstruction: args.instruction ?? '',
          target: {
            volumeNo: args.volumeNo ?? null,
            chapterNo: args.chapterNo ?? null,
            chapterObjective: args.chapterObjective ?? '',
            chapterConflict: args.chapterConflict ?? '',
            targetMood: args.targetMood ?? [],
            progressTypes: args.progressTypes ?? [],
          },
          selectionRules: [
            '选择 0-3 个分类；如果剧情机制库不适合当前任务，可以返回空数组并解释。',
            '只输出 allowedCategories 中的 patternType。',
            '不要选择具体机制 ID；下一步会给你所选分类下的轻量概况。',
          ],
        }, null, 2),
      },
    ];
  }

  private buildIdSelectionMessages(args: SelectPlotMechanismsInput, summaries: PlotMechanismSummary[], selectedLimit: number): LlmChatMessage[] {
    return [
      {
        role: 'system',
        content: [
          '你是剧情机制库的只读选择器。你会看到所选分类下的全局内置轻量概况目录，请挑选适合当前章节规划的机制 ID。',
          '只能基于给出的 built-in summaries 选择 ID；不要编造 ID，不要生成正文，不要把机制原文当模板。',
          '如果没有合适机制，selectedIds 返回空数组并在 riskNotes 说明。',
          '只返回严格 JSON，字段为 selectedIds、selectionRationale、riskNotes。',
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify({
          task: '从轻量概况中挑选要传给后续生成工具的剧情机制详情。',
          userInstruction: args.instruction ?? '',
          target: {
            volumeNo: args.volumeNo ?? null,
            chapterNo: args.chapterNo ?? null,
            chapterObjective: args.chapterObjective ?? '',
            chapterConflict: args.chapterConflict ?? '',
            targetMood: args.targetMood ?? [],
            progressTypes: args.progressTypes ?? [],
          },
          maxSelectedIds: selectedLimit,
          summaries,
          selectionRules: [
            '优先选择能服务本章 objective/conflict，并能带来不可逆变化或下一章压力的机制。',
            '单章通常选择 1-3 个；除非上游明确要求更宽候选，否则不要把目录照单全选。',
            '不要为了贴分类而牺牲人物一致性；不合适可以不选。',
            '后续生成只会收到你选中 ID 的详细机制，不会收到全量库。',
          ],
        }, null, 2),
      },
    ];
  }

  private categorySelectionJsonSchema() {
    return {
      name: 'plot_mechanism_category_selection',
      description: 'LLM semantic category selection for plot mechanism library.',
      strict: true,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['requestedCategories', 'categoryRationale'],
        properties: {
          requestedCategories: {
            type: 'array',
            items: { type: 'string', enum: [...PLOT_MECHANISM_PATTERN_TYPES] },
            maxItems: 3,
          },
          categoryRationale: {
            type: 'array',
            items: { type: 'string' },
          },
        },
      },
    };
  }

  private idSelectionJsonSchema(availableIds: string[], selectedLimit: number) {
    return {
      name: 'plot_mechanism_id_selection',
      description: 'LLM semantic ID selection from global built-in plot mechanism summaries.',
      strict: true,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['selectedIds', 'selectionRationale', 'riskNotes'],
        properties: {
          selectedIds: {
            type: 'array',
            items: { type: 'string', enum: availableIds },
            maxItems: selectedLimit,
          },
          selectionRationale: {
            type: 'array',
            items: { type: 'string' },
          },
          riskNotes: {
            type: 'array',
            items: { type: 'string' },
          },
        },
      },
    };
  }

  private normalizeCategorySelection(value: unknown): CategorySelectionResult {
    const record = this.asRecord(value);
    const requestedCategories = this.normalizeCategories(record.requestedCategories);
    const categoryRationale = this.requiredStringArray(record.categoryRationale, 'categoryRationale');
    return { requestedCategories, categoryRationale };
  }

  private normalizeIdSelection(value: unknown, availableIds: string[], selectedLimit: number): IdSelectionResult {
    const record = this.asRecord(value);
    const selectedIds = this.optionalStringArray(record.selectedIds, 'selectedIds');
    const duplicateIds = selectedIds.filter((id, index) => selectedIds.indexOf(id) !== index);
    if (duplicateIds.length) {
      throw new BadRequestException(`selectedIds contains duplicate plot mechanism ids: ${[...new Set(duplicateIds)].join(', ')}`);
    }
    if (selectedIds.length > selectedLimit) {
      throw new BadRequestException(`selectedIds cannot contain more than ${selectedLimit} plot mechanisms.`);
    }
    const available = new Set(availableIds);
    const invalid = selectedIds.filter((id) => !available.has(id));
    if (invalid.length) {
      throw new BadRequestException(`selectedIds contains ids outside the built-in summary list: ${invalid.join(', ')}`);
    }
    const selectionRationale = this.requiredStringArray(record.selectionRationale, 'selectionRationale');
    const riskNotes = this.optionalStringArray(record.riskNotes, 'riskNotes');
    return { selectedIds, selectionRationale, riskNotes };
  }

  private normalizeCategories(value: unknown): string[] {
    const raw = Array.isArray(value) ? value : (typeof value === 'string' ? value.split(',') : []);
    const categories = raw.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
    const invalid = categories.filter((item) => !PLOT_MECHANISM_PATTERN_TYPE_SET.has(item));
    if (invalid.length) {
      throw new BadRequestException(`requestedCategories contains unsupported plot mechanism patternType: ${invalid.join(', ')}`);
    }
    return [...new Set(categories)];
  }

  private normalizeSelectionLimit(value: unknown): number {
    if (value === undefined || value === null || value === '') return DEFAULT_SELECTED_PLOT_MECHANISM_LIMIT;
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new BadRequestException('limit must be a positive integer.');
    }
    return Math.min(parsed, MAX_SELECTED_PLOT_MECHANISM_LIMIT);
  }

  private hasExplicitCategories(value: unknown): boolean {
    if (Array.isArray(value)) return value.length > 0;
    return typeof value === 'string' && value.trim().length > 0;
  }

  private emptyOutput(
    categorySelection: CategorySelectionResult,
    categorySelectionSource: 'explicit' | 'llm',
    riskNotes: string[],
    totalActive = 0,
    capped = false,
  ): SelectPlotMechanismsOutput {
    return {
      candidates: [],
      selectedCategories: categorySelection.requestedCategories,
      categoryRationale: categorySelection.categoryRationale,
      selectionRationale: ['未向后续生成工具传入剧情机制详情。'],
      riskNotes,
      sourceTrace: [],
      diagnostics: {
        totalActive,
        summaryCandidateCount: 0,
        returned: 0,
        capped,
        categorySelectionSource,
      },
    };
  }

  private categoryDirectory() {
    return PLOT_MECHANISM_PATTERN_TYPES.map((patternType) => ({
      patternType,
      label: PLOT_MECHANISM_CATEGORY_LABELS[patternType]?.label ?? patternType,
      description: PLOT_MECHANISM_CATEGORY_LABELS[patternType]?.description ?? '',
    }));
  }

  private requiredStringArray(value: unknown, label: string): string[] {
    const items = this.optionalStringArray(value, label);
    if (!items.length) {
      throw new BadRequestException(`${label} must contain at least one string.`);
    }
    return items;
  }

  private optionalStringArray(value: unknown, label: string): string[] {
    if (!Array.isArray(value)) {
      throw new BadRequestException(`${label} must be an array of strings.`);
    }
    const items = value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
    if (items.length !== value.length) {
      throw new BadRequestException(`${label} must contain only non-empty strings.`);
    }
    return items;
  }

  private asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  }
}
