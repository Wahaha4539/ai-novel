import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { GenerationProfileSnapshot } from '../generation-profile/generation-profile.defaults';
import { RetrievalHit } from '../memory/retrieval.service';
import { ChapterContextPack, PlannedTimelineEvent } from './context-pack.types';

export interface ChapterPromptContext {
  project: { id: string; title: string; genre: string | null; tone: string | null; synopsis: string | null; outline: string | null };
  volume?: { volumeNo: number; title: string | null; objective: string | null; synopsis: string | null; narrativePlan?: Prisma.JsonValue | null } | null;
  styleProfile?: { pov?: string | null; tense?: string | null; proseStyle?: string | null; pacing?: string | null } | null;
  chapter: { chapterNo: number; title: string | null; objective: string | null; conflict: string | null; outline: string | null; craftBrief?: Prisma.JsonValue | null; revealPoints?: string | null; foreshadowPlan?: string | null; expectedWordCount: number | null };
  characters: Array<{ name: string; roleType: string | null; personalityCore: string | null; motivation: string | null; speechStyle: string | null }>;
  plannedForeshadows: Array<{ title: string; detail: string | null; status: string; scope?: string | null; firstSeenChapterNo: number | null; lastSeenChapterNo: number | null }>;
  previousChapters: Array<{ chapterNo: number; title: string | null; content: string }>;
  hardFacts: string[];
  contextPack: ChapterContextPack;
  generationProfile?: GenerationProfileSnapshot;
  targetWordCount?: number;
}

export interface BuiltChapterPrompt {
  system: string;
  user: string;
  debug: Record<string, unknown>;
}

const MAX_PREVIOUS_CONTEXT_TOTAL = 4_500;
const MAX_PREVIOUS_CHAPTER_EXCERPT = 1_600;
const MAX_SCENE_CARDS_IN_PROMPT = 8;
const PROJECT_SYNOPSIS_PROMPT_LIMIT = 1_200;
const PROJECT_OUTLINE_PROMPT_LIMIT = 1_200;
const VOLUME_OBJECTIVE_PROMPT_LIMIT = 700;
const VOLUME_SYNOPSIS_PROMPT_LIMIT = 1_600;
const VOLUME_NARRATIVE_PLAN_PROMPT_LIMIT = 1_200;
const LOREBOOK_HITS_IN_PROMPT = 5;
const MEMORY_HITS_IN_PROMPT = 4;
const STRUCTURED_HITS_IN_PROMPT = 6;
const LOREBOOK_HIT_CONTENT_LIMIT = 500;
const MEMORY_HIT_CONTENT_LIMIT = 700;
const STRUCTURED_HIT_CONTENT_LIMIT = 700;

/**
 * API 内章节提示词构建服务，迁移 Worker PromptBuilder 的上下文拼装能力。
 * 输入结构化创作上下文；输出 system/user prompt 和调试摘要；不直接调用 LLM 或写库。
 */
@Injectable()
export class PromptBuilderService {
  constructor(private readonly prisma: PrismaService) {}

  /** 构建章节写作 Prompt；缺少正式 PromptTemplate 时直接报错，避免低质量模板影响正文。 */
  async buildChapterPrompt(context: ChapterPromptContext): Promise<BuiltChapterPrompt> {
    const template = await this.prisma.promptTemplate.findFirst({
      where: { stepKey: 'write_chapter', OR: [{ projectId: context.project.id }, { projectId: null }], isDefault: true },
      orderBy: [{ projectId: 'desc' }, { version: 'desc' }],
    });
    if (!template?.systemPrompt || !template?.userTemplate) throw new BadRequestException('缺少默认 write_chapter PromptTemplate，已拒绝使用内置兜底模板生成正文。');
    const system = template.systemPrompt;
    const userTemplate = template.userTemplate;
    const user = [
      userTemplate,
      this.buildProjectSection(context),
      this.buildVolumeSection(context),
      this.buildStyleSection(context),
      this.buildLengthContractSection(context),
      this.buildNaturalProseSection(),
      this.buildCharacterSection(context),
      this.buildChapterSection(context),
      this.buildCraftBriefSection(context),
      this.buildSceneExecutionSection(context),
      this.buildPlannedTimelineSection(context),
      this.buildStateSliceSection(context),
      this.buildContextLayerNotice(),
      this.buildGenerationProfileSection(context),
      this.buildForeshadowSection(context),
      this.buildFactsSection(context),
      this.buildUserIntentSection(context),
      this.buildLorebookSection(context),
      this.buildMemorySection(context),
      this.buildRelationshipSection(context),
      this.buildTimelineSection(context),
      this.buildWritingRulesSection(context),
      this.buildStructuredContextSection(context),
      this.buildPreviousChaptersSection(context),
      this.buildFinalOutputContractSection(context),
    ].join('\n\n');
    const verifiedTimelineHits = context.contextPack.verifiedContext.structuredHits.filter((hit) => hit.sourceType === 'timeline_event');
    const plannedTimelineEvents = context.contextPack.planningContext?.plannedTimelineEvents ?? [];
    const craftBriefDiagnostics = this.extractCraftBriefDiagnostics(context.chapter.craftBrief);
    const stateSliceDiagnostics = this.extractStateSliceDiagnostics(context.contextPack.planningContext?.stateSlice);

    return {
      system,
      user,
      debug: {
        promptSource: 'db',
        contextPackVersion: context.contextPack.schemaVersion,
        lorebookCount: context.contextPack.verifiedContext.lorebookHits.length,
        memoryCount: context.contextPack.verifiedContext.memoryHits.length,
        structuredCount: context.contextPack.verifiedContext.structuredHits.length,
        relationshipEdgeCount: context.contextPack.verifiedContext.structuredHits.filter((hit) => hit.sourceType === 'relationship_edge').length,
        timelineEventCount: verifiedTimelineHits.length,
        verifiedTimelineEventCount: verifiedTimelineHits.length,
        plannedTimelineEventCount: plannedTimelineEvents.length,
        timelineLayerCounts: { verifiedActive: verifiedTimelineHits.length, plannedCurrent: plannedTimelineEvents.length },
        verifiedTimelineSourceTrace: verifiedTimelineHits.map((hit) => hit.sourceTrace),
        plannedTimelineSourceTrace: plannedTimelineEvents.map((event) => event.sourceTrace),
        writingRuleCount: context.contextPack.verifiedContext.structuredHits.filter((hit) => hit.sourceType === 'writing_rule').length,
        verifiedContextCount: context.contextPack.verifiedContext.lorebookHits.length + context.contextPack.verifiedContext.memoryHits.length + context.contextPack.verifiedContext.structuredHits.length,
        previousChapterCount: context.previousChapters.length,
        foreshadowCount: context.plannedForeshadows.length,
        sceneCardCount: context.contextPack.planningContext?.sceneCards.length ?? 0,
        sceneCardSourceTrace: context.contextPack.planningContext?.sceneCards.map((scene) => scene.sourceTrace) ?? [],
        microBeatCount: craftBriefDiagnostics.microBeatCount,
        microBeatSourceTrace: craftBriefDiagnostics.microBeatSourceTrace,
        materialRefCount: craftBriefDiagnostics.materialRefs.length,
        materialRefs: craftBriefDiagnostics.materialRefs,
        stateSliceCounts: stateSliceDiagnostics.counts,
        stateSliceWarnings: stateSliceDiagnostics.warnings,
        stateSliceSourceTrace: stateSliceDiagnostics.sourceTrace,
        hasVolume: Boolean(context.volume),
        hasStyleProfile: Boolean(context.styleProfile),
        hasCraftBrief: this.hasRecordContent(context.chapter.craftBrief),
        generationProfile: context.generationProfile ?? context.contextPack.generationProfile,
        craftBriefSource: this.hasRecordContent(context.chapter.craftBrief)
          ? 'chapter.craftBrief'
          : this.extractExecutionCardMarkdown(context.chapter.outline)
            ? 'chapter.outline'
            : 'none',
        targetWordCount: context.targetWordCount ?? context.chapter.expectedWordCount ?? 3500,
      },
    };
  }

  private buildProjectSection(data: ChapterPromptContext): string {
    const project = data.project;
    return [
      '【项目概览】',
      `标题：${project.title}`,
      `类型：${project.genre || '未指定'}`,
      `基调：${project.tone || '未指定'}`,
      project.synopsis ? `故事简介：${this.compactText(project.synopsis, PROJECT_SYNOPSIS_PROMPT_LIMIT)}` : '',
      project.outline ? `故事总纲：${this.compactText(project.outline, PROJECT_OUTLINE_PROMPT_LIMIT)}` : '',
    ].filter(Boolean).join('\n');
  }

  private buildVolumeSection(data: ChapterPromptContext): string {
    const volume = data.volume;
    if (!volume) return '【所属卷】\n未指定分卷';
    const narrativePlan = this.formatJsonObject(volume.narrativePlan, VOLUME_NARRATIVE_PLAN_PROMPT_LIMIT);
    return [
      '【所属卷】',
      `第${volume.volumeNo}卷「${volume.title || '未命名'}」`,
      volume.objective ? `本卷叙事目标：${this.compactText(volume.objective, VOLUME_OBJECTIVE_PROMPT_LIMIT)}` : '',
      volume.synopsis ? `本卷概要：${this.compactText(volume.synopsis, VOLUME_SYNOPSIS_PROMPT_LIMIT)}` : '',
      narrativePlan ? `本卷结构化叙事计划：${narrativePlan}` : '',
    ].filter(Boolean).join('\n');
  }

  private buildStyleSection(data: ChapterPromptContext): string {
    const style = data.styleProfile ?? {};
    return ['【文风设定】', `视角：${style.pov || '第三人称限制'}`, `时态：${style.tense || '过去时'}`, `文风：${style.proseStyle || '冷峻、克制'}`, `节奏：${style.pacing || 'medium'}`].join('\n');
  }

  private buildLengthContractSection(data: ChapterPromptContext): string {
    const targetWordCount = data.targetWordCount ?? data.chapter.expectedWordCount ?? 3500;
    const preferredMin = Math.max(200, Math.round(targetWordCount * 0.9));
    const preferredMax = Math.round(targetWordCount * 1.12);
    const hardMax = Math.round(targetWordCount * 1.2);
    const sceneBudgetMin = Math.max(500, Math.round(targetWordCount * 0.24));
    const sceneBudgetMax = Math.max(sceneBudgetMin + 120, Math.round(targetWordCount * 0.3));
    const closingBudgetMax = Math.max(180, Math.round(targetWordCount * 0.12));
    return [
      '【硬性字数契约】',
      `- 本章目标字数：约 ${targetWordCount} 字；优先落在 ${preferredMin}-${preferredMax} 字。`,
      `- 后端会统计正文实际字数；超过 ${hardMax} 字视为失控扩写，会被拒绝并要求重写。`,
      `- 结构配额：正文只写 3 个主场景；每个主场景约 ${sceneBudgetMin}-${sceneBudgetMax} 字，必要收束不超过 ${closingBudgetMax} 字。`,
      '- 如执行卡或场景卡超过 3 个节点，请合并相邻小节点，不要一张卡扩成一整场。',
      this.asRecordArray(this.asRecord(data.chapter.craftBrief)?.microBeats).length
        ? `- 本章已有 ${this.asRecordArray(this.asRecord(data.chapter.craftBrief)?.microBeats).length} 个 microBeats；按情节点密度分配段落推进，优先完成每个节点的动作、阻力、结果和状态变化，不要额外扩写无关场景。`
        : '',
      '- 每个场景只写完成本章执行卡所需的行动、阻力、转折和结果；不要扩写背景、世界观解释、回忆或旁支对话。',
      '- 写满第三个核心结果后立即收束到本章不可逆后果和下一章钩子；不要为了气氛继续加场、复盘或人物长谈。',
    ].filter(Boolean).join('\n');
  }

  private buildNaturalProseSection(): string {
    return [
      '【自然正文约束】',
      '- 这层约束用于修正“AI 味”：正文要先写人物在压力下做事，再写环境和修辞。',
      '- 开场 500 字内必须落到人物目标、阻碍或可见行动；不要用漂亮空镜、天气/天象/世界观解释拖住第一场。',
      '- 描写只保留会改变判断、行动、危险或代价的细节；同一段不要连续堆颜色、气味、触感和比喻。',
      '- 压低修辞密度：少用“像、仿佛、似乎、好像、宛如、如同、细如”；能用器物反应、动作后果表达，就不用比喻。',
      '- 避免独立成段的戏剧化反转短句，如“不是雨。”这类句式；如果必须保留，后一句必须立刻推动行动或选择。',
      '- 语言允许粗粝、短促、不对称和口语化；不要让每句都像精修文案。',
    ].join('\n');
  }

  private buildFinalOutputContractSection(data: ChapterPromptContext): string {
    const targetWordCount = data.targetWordCount ?? data.chapter.expectedWordCount ?? 3500;
    const preferredMin = Math.max(200, Math.round(targetWordCount * 0.9));
    const preferredMax = Math.round(targetWordCount * 1.12);
    const hardMin = Math.round(targetWordCount * 0.85);
    const hardMax = Math.round(targetWordCount * 1.3);
    const sceneMax = Math.max(650, Math.round(targetWordCount * 0.3));
    return [
      '【最终输出契约-最后检查】',
      '- 现在开始写正文；不要输出标题、摘要、解释、Markdown、标签或检查清单。',
      `- 目标 ${targetWordCount} 字，优先 ${preferredMin}-${preferredMax} 字；后端接受范围 ${hardMin}-${hardMax} 字，超出会直接失败重写。`,
      `- 只写 3 个主场景；每个主场景控制在 ${sceneMax} 字以内。超过第三个核心结果后立刻收束到本章不可逆后果和下一章钩子。`,
      '- 召回材料和前文只用于事实校准，不要续写或复述召回原文，不要把每条线索都展开成单独长场。',
      `- 如果内部估计正文超过 ${preferredMax} 字，请先删除背景解释、重复心理、额外争执和环境铺陈，再输出。`,
    ].join('\n');
  }

  private buildCharacterSection(data: ChapterPromptContext): string {
    if (!data.characters.length) return '【角色信息】\n- 无登场角色';
    return ['【角色信息】', ...data.characters.slice(0, 12).map((character) => `- ${character.name}（${character.roleType || '未知'}）${[character.personalityCore && `性格：${character.personalityCore}`, character.motivation && `动机：${character.motivation}`, character.speechStyle && `语言风格：${character.speechStyle}`].filter(Boolean).join('｜')}`)].join('\n');
  }

  private buildChapterSection(data: ChapterPromptContext): string {
    const chapter = data.chapter;
    return ['【章节信息】', `章节号：第${chapter.chapterNo}章`, `标题：${chapter.title || '未命名'}`, `目标：${chapter.objective || '无'}`, `冲突：${chapter.conflict || '无'}`, `大纲：${chapter.outline || '无'}`, `目标字数：${data.targetWordCount || chapter.expectedWordCount || 3500}`, chapter.revealPoints ? `揭示点：${chapter.revealPoints}` : '', chapter.foreshadowPlan ? `伏笔计划：${chapter.foreshadowPlan}` : ''].filter(Boolean).join('\n');
  }

  private buildCraftBriefSection(data: ChapterPromptContext): string {
    const brief = this.asRecord(data.chapter.craftBrief);
    if (brief && Object.keys(brief).length > 0) {
      const sceneBeats = this.asRecordArray(brief.sceneBeats)
        .map((item, index) => {
          const participants = this.stringArray(item.participants).join('、');
          const continuity = [
            this.text(item.continuesFromChapterNo) ? `承接第${this.text(item.continuesFromChapterNo)}章` : '',
            this.text(item.continuesToChapterNo) ? `延续到第${this.text(item.continuesToChapterNo)}章` : '',
          ].filter(Boolean).join('，');
          return [
            `${index + 1}. [${this.text(item.sceneArcId) || 'scene'} ${this.text(item.scenePart) || ''}] ${this.text(item.location) || '未标地点'}${participants ? `｜人物：${participants}` : ''}${continuity ? `｜${continuity}` : ''}`,
            `   局部目标：${this.text(item.localGoal) || '未写'}`,
            `   可见行动：${this.text(item.visibleAction) || '未写'}`,
            `   阻力：${this.text(item.obstacle) || '未写'}`,
            `   转折：${this.text(item.turningPoint) || '未写'}`,
            `   场景段结果：${this.text(item.partResult) || '未写'}`,
            `   感官锚点：${this.text(item.sensoryAnchor) || '未写'}`,
          ].join('\n');
        });
      const continuityState = this.asRecord(brief.continuityState);
      const storyUnit = this.asRecord(brief.storyUnit);
      const clues = this.asRecordArray(brief.concreteClues)
        .map((item) => {
          const name = this.text(item.name);
          const sensoryDetail = this.text(item.sensoryDetail);
          const laterUse = this.text(item.laterUse);
          return `- ${name || '未命名线索'}${sensoryDetail ? `：${sensoryDetail}` : ''}${laterUse ? `；后续用途：${laterUse}` : ''}`;
        });
      const microBeats = this.asRecordArray(brief.microBeats).map((item, index) => this.formatMicroBeat(item, index));
      const materialRefs = this.asRecordArray(brief.materialRefs).map((item, index) => this.formatMaterialRef(item, index));
      return [
        '【本章执行卡】',
        '来源：Chapter.craftBrief（结构化字段）。本区块是正文执行契约，优先级高于普通大纲摘要。',
        this.text(brief.visibleGoal) ? `表层目标：${this.text(brief.visibleGoal)}` : '',
        this.text(brief.hiddenEmotion) ? `隐藏情绪：${this.text(brief.hiddenEmotion)}` : '',
        this.text(brief.coreConflict) ? `核心冲突：${this.text(brief.coreConflict)}` : '',
        this.text(brief.mainlineTask) ? `主线任务：${this.text(brief.mainlineTask)}` : '',
        this.stringArray(brief.subplotTasks).length ? `支线任务：${this.stringArray(brief.subplotTasks).join('；')}` : '',
        storyUnit && Object.keys(storyUnit).length
          ? [
            '单元故事：',
            this.text(storyUnit.unitId) || this.text(storyUnit.title) ? `- 单元：${[this.text(storyUnit.unitId), this.text(storyUnit.title)].filter(Boolean).join(' / ')}` : '',
            this.asRecord(storyUnit.chapterRange) ? `- 覆盖章节：第${this.text(this.asRecord(storyUnit.chapterRange)?.start) || '?'}-${this.text(this.asRecord(storyUnit.chapterRange)?.end) || '?'}章` : '',
            this.text(storyUnit.chapterRole) ? `- 本章角色：${this.text(storyUnit.chapterRole)}` : '',
            this.text(storyUnit.localGoal) ? `- 单元局部目标：${this.text(storyUnit.localGoal)}` : '',
            this.text(storyUnit.localConflict) ? `- 单元核心冲突：${this.text(storyUnit.localConflict)}` : '',
            this.stringArray(storyUnit.serviceFunctions).length ? `- 叙事功能：${this.stringArray(storyUnit.serviceFunctions).join(' / ')}` : '',
            this.text(storyUnit.mainlineContribution) ? `- 主线贡献：${this.text(storyUnit.mainlineContribution)}` : '',
            this.text(storyUnit.characterContribution) ? `- 人物贡献：${this.text(storyUnit.characterContribution)}` : '',
            this.text(storyUnit.relationshipContribution) ? `- 关系贡献：${this.text(storyUnit.relationshipContribution)}` : '',
            this.text(storyUnit.worldOrThemeContribution) ? `- 世界/主题贡献：${this.text(storyUnit.worldOrThemeContribution)}` : '',
            this.text(storyUnit.unitPayoff) ? `- 单元回报：${this.text(storyUnit.unitPayoff)}` : '',
            this.text(storyUnit.stateChangeAfterUnit) ? `- 单元结束状态变化：${this.text(storyUnit.stateChangeAfterUnit)}` : '',
          ].filter(Boolean).join('\n')
          : '',
        this.text(brief.entryState) ? `入场状态：${this.text(brief.entryState)}` : '',
        sceneBeats.length ? ['场景链：', ...sceneBeats].join('\n') : '',
        this.stringArray(brief.actionBeats).length ? ['行动链：', ...this.stringArray(brief.actionBeats).map((item, index) => `${index + 1}. ${item}`)].join('\n') : '',
        microBeats.length
          ? ['microBeats 情节点树：', '说明：microBeats 是本章正文执行顺序，不是已经发生的事实；写作时逐点落实可见行动、阻力、即时结果和状态变化。', ...microBeats].join('\n')
          : '',
        materialRefs.length ? ['故事素材引用：', ...materialRefs].join('\n') : '',
        clues.length ? ['物证/线索：', ...clues].join('\n') : '',
        this.text(brief.dialogueSubtext) ? `对话潜台词：${this.text(brief.dialogueSubtext)}` : '',
        this.text(brief.characterShift) ? `人物变化：${this.text(brief.characterShift)}` : '',
        this.text(brief.irreversibleConsequence) ? `不可逆后果：${this.text(brief.irreversibleConsequence)}` : '',
        this.text(brief.exitState) ? `离场状态：${this.text(brief.exitState)}` : '',
        this.stringArray(brief.closedLoops).length ? `本章闭合问题：${this.stringArray(brief.closedLoops).join('；')}` : '',
        this.stringArray(brief.openLoops).length ? `留给后文的问题：${this.stringArray(brief.openLoops).join('；')}` : '',
        this.text(brief.handoffToNextChapter) ? `下一章交接：${this.text(brief.handoffToNextChapter)}` : '',
        continuityState && Object.keys(continuityState).length
          ? [
            '连续状态：',
            this.stringArray(continuityState.characterPositions).length ? `- 角色位置：${this.stringArray(continuityState.characterPositions).join('；')}` : '',
            this.stringArray(continuityState.activeThreats).length ? `- 有效威胁：${this.stringArray(continuityState.activeThreats).join('；')}` : '',
            this.stringArray(continuityState.ownedClues).length ? `- 已持有线索：${this.stringArray(continuityState.ownedClues).join('；')}` : '',
            this.stringArray(continuityState.relationshipChanges).length ? `- 关系变化：${this.stringArray(continuityState.relationshipChanges).join('；')}` : '',
            this.text(continuityState.nextImmediatePressure) ? `- 下一紧迫压力：${this.text(continuityState.nextImmediatePressure)}` : '',
          ].filter(Boolean).join('\n')
          : '',
        this.stringArray(brief.progressTypes).length ? `推进类型：${this.stringArray(brief.progressTypes).join(' / ')}` : '',
      ].filter(Boolean).join('\n');
    }

    const markdownCard = this.extractExecutionCardMarkdown(data.chapter.outline);
    if (markdownCard) {
      return [
        '【本章执行卡】',
        '来源：Chapter.outline Markdown（旧项目兼容）。本区块是正文执行契约，必须逐项落地。',
        markdownCard,
      ].join('\n');
    }

    return '【本章执行卡】\n- 未提供结构化执行卡；请严格依据章节目标、冲突与大纲写作，并在正文中落下具体行动、线索和后果。';
  }

  private buildSceneExecutionSection(data: ChapterPromptContext): string {
    const sceneCards = data.contextPack.planningContext?.sceneCards ?? [];
    if (!sceneCards.length) {
      return '【场景执行】\n- 未提供本章场景卡；请依据本章执行卡和章节目标自行组织场景，不要把未登记场景当成已发生事实。';
    }
    const visibleSceneCards = sceneCards.slice(0, MAX_SCENE_CARDS_IN_PROMPT);

    return [
      '【场景执行】',
      '说明：以下 SceneCard 是本章写作计划资产，不是已经发生的正文事实；请按场景顺序落实行动、冲突、线索与结果，并保留可追踪来源。',
      ...(sceneCards.length > MAX_SCENE_CARDS_IN_PROMPT ? [`- SceneCard prompt truncated: showing first ${MAX_SCENE_CARDS_IN_PROMPT} of ${sceneCards.length}; full list remains in retrievalPayload/sourceTrace.`] : []),
      ...visibleSceneCards.map((scene) => this.formatSceneCard(scene)),
    ].join('\n');
  }

  private buildPlannedTimelineSection(data: ChapterPromptContext): string {
    const events = data.contextPack.planningContext?.plannedTimelineEvents ?? [];
    if (!events.length) {
      return '【本章计划时间线】\n- 无本章 planned TimelineEvent；请按章节执行卡和场景计划推进，不要自行补造时间线事实。';
    }
    return [
      '【本章计划时间线】',
      '说明：以下 TimelineEvent 是 current_chapter_planned_timeline，只是本章执行目标，不是已发生事实；不得当作 verified fact、前情事实或已公开知识。',
      ...events.slice(0, 8).map((event) => this.formatPlannedTimelineEvent(event)),
      ...(events.length > 8 ? [`- Planned timeline prompt truncated: showing first 8 of ${events.length}; full list remains in retrievalPayload/sourceTrace.`] : []),
    ].join('\n');
  }

  private buildContextLayerNotice(): string {
    return [
      '【上下文分层说明】',
      '- 【硬事实】、【Lorebook 命中】、【记忆召回】、【结构化事实召回】来自数据库或程序确定性上下文，可作为已验证上下文使用。',
      '- 【最小状态包】中的 verified 只来自当前章之前或当前窗口可见的结构化事实；planned 只代表本章执行计划，不得写成前情事实。',
      '- 【本章用户意图/新增候选】只代表当前写作要求或本章新增候选，不等同于既有世界事实。',
      '- Retrieval Planner 的查询意图、召回诊断和未命中查询默认不进入正文事实区。',
    ].join('\n');
  }

  private buildStateSliceSection(data: ChapterPromptContext): string {
    const stateSlice = data.contextPack.planningContext?.stateSlice;
    if (!stateSlice) {
      return '【最小状态包】\n- 未收集最小状态包；请只依据硬事实、结构化召回、执行卡和场景计划写作，不要自行补造角色状态。';
    }
    const verified = this.asRecord(stateSlice.verified);
    const planned = this.asRecord(stateSlice.planned);
    const diagnostics = this.asRecord(stateSlice.diagnostics);
    const selectors = this.asRecord(stateSlice.selectors);
    const selectorLine = [
      this.stringArray(selectors?.participants).length ? `participants=${this.stringArray(selectors?.participants).join('、')}` : '',
      this.stringArray(selectors?.locations).length ? `locations=${this.stringArray(selectors?.locations).join('、')}` : '',
      this.stringArray(selectors?.items).length ? `items=${this.stringArray(selectors?.items).join('、')}` : '',
      this.stringArray(selectors?.rules).length ? `rules=${this.stringArray(selectors?.rules).join('、')}` : '',
      this.stringArray(selectors?.foreshadowIds).length ? `foreshadowIds=${this.stringArray(selectors?.foreshadowIds).join('、')}` : '',
    ].filter(Boolean).join('｜') || '无结构化 selector';
    const warnings = this.stringArray(diagnostics?.warnings);
    const verifiedLines = [
      ...this.asRecordArray(verified?.characterStates).slice(0, 8).map((row) => this.formatStateSliceCharacterState(row)),
      ...this.asRecordArray(verified?.relationships).slice(0, 6).map((row) => this.formatStateSliceRelationship(row)),
      ...this.asRecordArray(verified?.timelineEvents).slice(0, 6).map((row) => this.formatStateSliceTimelineEvent(row, 'verified')),
      ...this.asRecordArray(verified?.lorebookEntries).slice(0, 6).map((row) => this.formatStateSliceLorebook(row)),
      ...this.asRecordArray(verified?.foreshadowTracks).slice(0, 6).map((row) => this.formatStateSliceForeshadow(row, 'verified')),
    ];
    const plannedLines = [
      ...this.asRecordArray(planned?.timelineEvents).slice(0, 6).map((row) => this.formatStateSliceTimelineEvent(row, 'planned')),
      ...this.asRecordArray(planned?.foreshadowTracks).slice(0, 6).map((row) => this.formatStateSliceForeshadow(row, 'planned')),
    ];
    return [
      '【最小状态包】',
      '说明：这是按结构化参与者、地点、物品、规则和伏笔 ID 收窄后的状态包；verified 可作为当前已知事实，planned 只是本章执行目标，不是已经发生的事实。',
      `Selector：${selectorLine}`,
      warnings.length ? `Diagnostics：${warnings.join('；')}` : '',
      '已验证状态（verified）：',
      ...(verifiedLines.length ? verifiedLines : ['- 无']),
      '本章 planned 状态（不可当作前情事实）：',
      ...(plannedLines.length ? plannedLines : ['- 无']),
    ].filter(Boolean).join('\n');
  }

  private buildGenerationProfileSection(data: ChapterPromptContext): string {
    const profile = data.generationProfile ?? data.contextPack.generationProfile;
    if (!profile) return '【新增事实策略】\n- 允许新增候选：地点、伏笔\n- 禁止新增事实：角色';

    const allowed = [
      ...(profile.allowNewCharacters ? ['角色'] : []),
      ...(profile.allowNewLocations ? ['地点'] : []),
      ...(profile.allowNewForeshadows ? ['伏笔'] : []),
    ];
    const forbidden = [
      ...(!profile.allowNewCharacters ? ['角色'] : []),
      ...(!profile.allowNewLocations ? ['地点'] : []),
      ...(!profile.allowNewForeshadows ? ['伏笔'] : []),
    ];

    return [
      '【新增事实策略】',
      `- 允许新增候选：${allowed.length ? allowed.join('、') : '无'}`,
      `- 禁止新增事实：${forbidden.length ? forbidden.join('、') : '无'}`,
      forbidden.length ? '- 禁止项不得被写成已验证世界事实；如剧情必须触及，只能作为待复核候选处理。' : '',
    ].filter(Boolean).join('\n');
  }

  private buildForeshadowSection(data: ChapterPromptContext): string {
    if (!data.plannedForeshadows.length) return '【本章伏笔计划】\n- 无特定伏笔要求';
    const currentChapterNo = data.chapter.chapterNo;
    return [
      '【本章伏笔计划】',
      '说明：以下 ForeshadowTrack 是本章必须检查的伏笔执行项。写正文时要按 status/scope/章节窗口决定是埋设、推进还是回收。',
      '- scope=chapter 表示章节内伏笔：如果在本章使用，必须在本章内完成铺垫和回收，不要留到后文。',
      '- 如果 lastSeenChapterNo 等于本章章节号，本章就是回收窗口；正文必须给出可见 payoff、答案、后果或情绪回响。',
      ...data.plannedForeshadows.map((item) => {
        const range = [item.firstSeenChapterNo, item.lastSeenChapterNo]
          .filter((value): value is number => typeof value === 'number')
          .join('-');
        const due = item.lastSeenChapterNo === currentChapterNo ? '；本章为回收窗口' : '';
        return `- ${item.title}：status=${item.status}；scope=${item.scope ?? 'unknown'}${range ? `；章节窗口=${range}` : ''}${due}；${item.detail || '无细节'}`;
      }),
    ].join('\n');
  }

  private buildFactsSection(data: ChapterPromptContext): string {
    return data.hardFacts.length ? ['【硬事实】', ...data.hardFacts.map((fact) => `- ${fact}`)].join('\n') : '【硬事实】\n- 无';
  }

  private buildUserIntentSection(data: ChapterPromptContext): string {
    const instruction = data.contextPack.userIntent.instruction?.trim();
    return [
      '【本章用户意图/新增候选】',
      '- 说明：以下内容来自章节计划或用户明确要求，可用于推进本章，但若与已验证上下文冲突，以已验证上下文为准。',
      `- 用户附加指令：${instruction || '无'}`,
    ].join('\n');
  }

  private buildLorebookSection(data: ChapterPromptContext): string {
    const hits = data.contextPack.verifiedContext.lorebookHits.slice(0, LOREBOOK_HITS_IN_PROMPT);
    return hits.length ? ['【Lorebook 命中】', ...hits.map((hit) => this.formatRetrievalHit(hit, LOREBOOK_HIT_CONTENT_LIMIT))].join('\n') : '【Lorebook 命中】\n- 无';
  }

  private buildMemorySection(data: ChapterPromptContext): string {
    const hits = data.contextPack.verifiedContext.memoryHits.slice(0, MEMORY_HITS_IN_PROMPT);
    return hits.length ? ['【记忆召回】', ...hits.map((hit) => this.formatRetrievalHit(hit, MEMORY_HIT_CONTENT_LIMIT))].join('\n') : '【记忆召回】\n- 无';
  }

  private buildRelationshipSection(data: ChapterPromptContext): string {
    const hits = this.structuredHitsByType(data, 'relationship_edge').slice(0, 4);
    return hits.length ? ['【人物关系网】', ...hits.map((hit) => this.formatRetrievalHit(hit, 650))].join('\n') : '【人物关系网】\n- 无';
  }

  private buildTimelineSection(data: ChapterPromptContext): string {
    const hits = this.structuredHitsByType(data, 'timeline_event').slice(0, 4);
    return hits.length ? ['【时间线与角色知情范围】', ...hits.map((hit) => this.formatRetrievalHit(hit, 700))].join('\n') : '【时间线与角色知情范围】\n- 无';
  }

  private buildWritingRulesSection(data: ChapterPromptContext): string {
    const hits = this.structuredHitsByType(data, 'writing_rule').slice(0, 5);
    return hits.length ? ['【写作约束】', ...hits.map((hit) => this.formatRetrievalHit(hit, 650))].join('\n') : '【写作约束】\n- 无';
  }

  private buildStructuredContextSection(data: ChapterPromptContext): string {
    const hits = data.contextPack.verifiedContext.structuredHits
      .filter((hit) => !['relationship_edge', 'timeline_event', 'writing_rule'].includes(hit.sourceType))
      .slice(0, STRUCTURED_HITS_IN_PROMPT);
    return hits.length ? ['【结构化事实召回】', ...hits.map((hit) => this.formatRetrievalHit(hit, STRUCTURED_HIT_CONTENT_LIMIT))].join('\n') : '【结构化事实召回】\n- 无';
  }

  private formatSceneCard(scene: NonNullable<ChapterContextPack['planningContext']>['sceneCards'][number]): string {
    const trace = scene.sourceTrace;
    const traceParts = [
      `sourceType=${trace.sourceType}`,
      `sourceId=${trace.sourceId}`,
      `projectId=${trace.projectId}`,
      trace.chapterNo !== undefined ? `chapterNo=${trace.chapterNo}` : '',
      trace.sceneNo !== undefined && trace.sceneNo !== null ? `sceneNo=${trace.sceneNo}` : '',
    ].filter(Boolean).join('｜');
    const fields = [
      scene.locationName ? `地点：${scene.locationName}` : '',
      scene.participants.length ? `参与者：${scene.participants.join('、')}` : '',
      scene.purpose ? `目的：${scene.purpose}` : '',
      scene.conflict ? `冲突：${scene.conflict}` : '',
      scene.emotionalTone ? `情绪：${scene.emotionalTone}` : '',
      scene.keyInformation ? `关键信息：${scene.keyInformation}` : '',
      scene.result ? `结果：${scene.result}` : '',
      scene.relatedForeshadowIds.length ? `relatedForeshadowIds：${scene.relatedForeshadowIds.join('、')}` : '',
      this.formatJsonObject(scene.metadata, 700) ? `metadata：${this.formatJsonObject(scene.metadata, 700)}` : '',
      `状态：${scene.status}`,
    ].filter(Boolean);
    return [`- [${traceParts}] ${scene.sceneNo ?? '?'}｜${scene.title}`, ...fields.map((field) => `  ${field}`)].join('\n');
  }

  private formatPlannedTimelineEvent(event: PlannedTimelineEvent): string {
    const trace = event.sourceTrace;
    const traceParts = [
      `sourceType=${trace.sourceType}`,
      `sourceId=${trace.sourceId}`,
      `projectId=${trace.projectId}`,
      trace.chapterNo !== undefined && trace.chapterNo !== null ? `chapterNo=${trace.chapterNo}` : '',
      `eventStatus=${trace.eventStatus}`,
      trace.sourceKind ? `sourceKind=${trace.sourceKind}` : '',
    ].filter(Boolean).join('｜');
    const fields = [
      event.eventTime ? `时间：${event.eventTime}` : '',
      event.locationName ? `地点：${event.locationName}` : '',
      event.participants.length ? `参与者：${event.participants.join('、')}` : '',
      event.cause ? `原因：${event.cause}` : '',
      event.result ? `结果：${event.result}` : '',
      event.impactScope ? `影响范围：${event.impactScope}` : '',
      `是否公开：${event.isPublic ? '是' : '否'}`,
      event.knownBy.length ? `知情者：${event.knownBy.join('、')}` : '',
      event.unknownBy.length ? `未知者：${event.unknownBy.join('、')}` : '',
      `sourceType：${event.sourceType}`,
    ].filter(Boolean);
    return [`- [${traceParts}] ${event.title}`, ...fields.map((field) => `  ${field}`)].join('\n');
  }

  private formatStateSliceCharacterState(row: Record<string, unknown>): string {
    const trace = this.formatStateSliceSourceTrace(row.sourceTrace);
    const fields = [
      this.text(row.stateType) ? `类型：${this.text(row.stateType)}` : '',
      this.text(row.stateValue) ? `状态：${this.text(row.stateValue)}` : '',
      this.text(row.summary) ? `摘要：${this.text(row.summary)}` : '',
      this.text(row.status) ? `status=${this.text(row.status)}` : '',
    ].filter(Boolean).join('；');
    return `- [${trace}] 角色状态｜${this.text(row.characterName) || '未知角色'}${fields ? `｜${fields}` : ''}`;
  }

  private formatStateSliceRelationship(row: Record<string, unknown>): string {
    const trace = this.formatStateSliceSourceTrace(row.sourceTrace);
    const pair = [this.text(row.characterAName), this.text(row.characterBName)].filter(Boolean).join(' / ') || '未知关系';
    const fields = [
      this.text(row.relationType) ? `类型：${this.text(row.relationType)}` : '',
      this.text(row.publicState) ? `公开状态：${this.text(row.publicState)}` : '',
      this.text(row.hiddenState) ? `隐藏状态：${this.text(row.hiddenState)}` : '',
      this.text(row.conflictPoint) ? `冲突点：${this.text(row.conflictPoint)}` : '',
      this.text(row.emotionalArc) ? `关系弧线：${this.text(row.emotionalArc)}` : '',
    ].filter(Boolean).join('；');
    return `- [${trace}] 人物关系｜${pair}${fields ? `｜${fields}` : ''}`;
  }

  private formatStateSliceTimelineEvent(row: Record<string, unknown>, layer: 'verified' | 'planned'): string {
    const trace = this.formatStateSliceSourceTrace(row.sourceTrace);
    const participants = this.stringArray(row.participants);
    const knownBy = this.stringArray(row.knownBy);
    const unknownBy = this.stringArray(row.unknownBy);
    const fields = [
      layer === 'planned' ? '层级：planned，本章计划事件，不是已发生事实' : '层级：verified，当前章之前的已确认事件',
      this.text(row.eventTime) ? `时间：${this.text(row.eventTime)}` : '',
      this.text(row.locationName) ? `地点：${this.text(row.locationName)}` : '',
      participants.length ? `参与者：${participants.join('、')}` : '',
      this.text(row.cause) ? `原因：${this.text(row.cause)}` : '',
      this.text(row.result) ? `结果：${this.text(row.result)}` : '',
      this.text(row.impactScope) ? `影响范围：${this.text(row.impactScope)}` : '',
      knownBy.length ? `知情者：${knownBy.join('、')}` : '',
      unknownBy.length ? `未知者：${unknownBy.join('、')}` : '',
    ].filter(Boolean).join('；');
    return `- [${trace}] 时间线｜${this.text(row.title) || '未命名事件'}｜${fields}`;
  }

  private formatStateSliceLorebook(row: Record<string, unknown>): string {
    const trace = this.formatStateSliceSourceTrace(row.sourceTrace);
    const fields = [
      this.text(row.entryType) ? `类型：${this.text(row.entryType)}` : '',
      this.text(row.summary) ? `摘要：${this.text(row.summary)}` : '',
      this.text(row.content) ? `规则/内容：${this.text(row.content)}` : '',
    ].filter(Boolean).join('；');
    return `- [${trace}] 地点/物品/规则｜${this.text(row.title) || '未命名条目'}${fields ? `｜${fields}` : ''}`;
  }

  private formatStateSliceForeshadow(row: Record<string, unknown>, layer: 'verified' | 'planned'): string {
    const trace = this.formatStateSliceSourceTrace(row.sourceTrace);
    const window = [
      this.text(row.firstSeenChapterNo) ? `firstSeen=${this.text(row.firstSeenChapterNo)}` : '',
      this.text(row.lastSeenChapterNo) ? `lastSeen=${this.text(row.lastSeenChapterNo)}` : '',
    ].filter(Boolean).join('，');
    const fields = [
      layer === 'planned' ? '层级：planned，本章伏笔计划，不是已发生事实' : '层级：verified，当前窗口内已登记伏笔',
      this.text(row.status) ? `status=${this.text(row.status)}` : '',
      this.text(row.scope) ? `scope=${this.text(row.scope)}` : '',
      window ? `窗口：${window}` : '',
      this.text(row.detail) ? `细节：${this.text(row.detail)}` : '',
    ].filter(Boolean).join('；');
    return `- [${trace}] 伏笔｜${this.text(row.title) || '未命名伏笔'}｜${fields}`;
  }

  private formatStateSliceSourceTrace(value: unknown): string {
    const trace = this.asRecord(value);
    if (!trace) return 'sourceTrace=missing';
    return [
      this.text(trace.sourceType) ? `sourceType=${this.text(trace.sourceType)}` : '',
      this.text(trace.sourceId) ? `sourceId=${this.text(trace.sourceId)}` : '',
      this.text(trace.projectId) ? `projectId=${this.text(trace.projectId)}` : '',
      this.text(trace.chapterNo) ? `chapterNo=${this.text(trace.chapterNo)}` : '',
      this.text(trace.status) ? `status=${this.text(trace.status)}` : '',
      this.text(trace.selector) ? `selector=${this.text(trace.selector)}` : '',
    ].filter(Boolean).join('｜') || 'sourceTrace=missing';
  }

  private formatMicroBeat(item: Record<string, unknown>, index: number): string {
    const participants = this.stringArray(item.participants).join('、');
    const stateDelta = this.formatStateDelta(item.stateDelta);
    return [
      `${this.text(item.beatNo) || String(index + 1)}. ${this.text(item.proseFunction) ? `功能=${this.text(item.proseFunction)}｜` : ''}${participants ? `人物：${participants}` : '人物：未写'}`,
      `   可见行动：${this.text(item.visibleAction) || '未写'}`,
      this.text(item.targetObject) ? `   对象：${this.text(item.targetObject)}` : '',
      this.text(item.location) ? `   地点：${this.text(item.location)}` : '',
      `   阻力：${this.text(item.obstacle) || '未写'}`,
      `   即时结果：${this.text(item.immediateResult) || '未写'}`,
      stateDelta ? `   状态变化：${stateDelta}` : '',
    ].filter(Boolean).join('\n');
  }

  private formatMaterialRef(item: Record<string, unknown>, index: number): string {
    const label = this.text(item.storyMaterialId) || `material-${index + 1}`;
    const parts = [
      this.text(item.materialType) ? `type=${this.text(item.materialType)}` : '',
      this.text(item.role) ? `role=${this.text(item.role)}` : '',
      this.text(item.usage) ? `usage=${this.text(item.usage)}` : '',
    ].filter(Boolean).join('｜');
    return `- ${label}${parts ? `｜${parts}` : ''}`;
  }

  private formatStateDelta(value: unknown): string | undefined {
    const record = this.asRecord(value);
    if (!record) return undefined;
    const parts = ['information', 'relationship', 'resource', 'risk', 'position']
      .map((field) => {
        const values = this.stringArray(record[field]);
        return values.length ? `${field}=${values.join('；')}` : '';
      })
      .filter(Boolean);
    return parts.length ? parts.join('｜') : undefined;
  }

  private structuredHitsByType(data: ChapterPromptContext, sourceType: RetrievalHit['sourceType']): RetrievalHit[] {
    return data.contextPack.verifiedContext.structuredHits.filter((hit) => hit.sourceType === sourceType);
  }

  private formatRetrievalHit(hit: RetrievalHit, maxContent = 1200): string {
    const trace = hit.sourceTrace;
    const chapterPart = typeof trace.chapterNo === 'number' ? `｜chapterNo=${trace.chapterNo}` : '';
    const sourceTag = `sourceType=${trace.sourceType}｜sourceId=${trace.sourceId}｜projectId=${trace.projectId}${chapterPart}｜score=${hit.score.toFixed(3)}｜method=${hit.searchMethod}`;
    const content = hit.content.length > maxContent ? `${hit.content.slice(0, maxContent)}...` : hit.content;
    return [`- [${sourceTag}] ${hit.title}: ${content}`, `  召回原因：${hit.reason}`].join('\n');
  }

  private buildPreviousChaptersSection(data: ChapterPromptContext): string {
    if (!data.previousChapters.length) return '【前文回顾】\n本章为首章或前文尚未生成。';
    const lines = ['【前文回顾（只读结尾摘录，禁止续写或复述）】'];
    let totalChars = 0;
    let included = 0;
    for (const chapter of data.previousChapters) {
      const content = this.buildPreviousChapterExcerpt(chapter.content, MAX_PREVIOUS_CONTEXT_TOTAL - totalChars);
      if (!content) continue;
      if (totalChars + content.length > MAX_PREVIOUS_CONTEXT_TOTAL && included > 0) {
        lines.push(`（后续 ${data.previousChapters.length - included} 章因篇幅省略，请参考记忆召回摘要）`);
        break;
      }
      lines.push(`\n=== 第${chapter.chapterNo}章「${chapter.title || '未命名'}」===`);
      lines.push(content);
      totalChars += content.length;
      included += 1;
    }
    return lines.join('\n');
  }

  private buildPreviousChapterExcerpt(content: string, remainingBudget: number): string {
    const text = content.trim();
    if (!text || remainingBudget <= 0) return '';
    const limit = Math.max(400, Math.min(MAX_PREVIOUS_CHAPTER_EXCERPT, remainingBudget));
    if (text.length <= limit) return text;
    return `（仅保留本章结尾摘录；不要把此段当作可续写正文。）\n${text.slice(-limit)}`;
  }

  private asRecord(value: unknown): Record<string, unknown> | undefined {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : undefined;
  }

  private asRecordArray(value: unknown): Array<Record<string, unknown>> {
    return Array.isArray(value)
      ? value.map((item) => this.asRecord(item)).filter((item): item is Record<string, unknown> => Boolean(item))
      : [];
  }

  private stringArray(value: unknown): string[] {
    return Array.isArray(value)
      ? value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)
      : [];
  }

  private text(value: unknown): string | undefined {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return undefined;
  }

  private hasRecordContent(value: unknown): boolean {
    const record = this.asRecord(value);
    return Boolean(record && Object.keys(record).length > 0);
  }

  private formatJsonObject(value: unknown, limit: number): string | undefined {
    const record = this.asRecord(value);
    if (!record || Object.keys(record).length === 0) return undefined;
    const text = JSON.stringify(record);
    return this.compactText(text, limit);
  }

  private extractCraftBriefDiagnostics(value: unknown): { microBeatCount: number; materialRefs: unknown[]; microBeatSourceTrace?: unknown } {
    const brief = this.asRecord(value);
    if (!brief) return { microBeatCount: 0, materialRefs: [] };
    return {
      microBeatCount: this.asRecordArray(brief.microBeats).length,
      materialRefs: this.asRecordArray(brief.materialRefs),
      microBeatSourceTrace: brief.microBeatSourceTrace,
    };
  }

  private extractStateSliceDiagnostics(value: unknown): { counts?: unknown; warnings: string[]; sourceTrace?: unknown } {
    const stateSlice = this.asRecord(value);
    const diagnostics = this.asRecord(stateSlice?.diagnostics);
    return {
      counts: diagnostics?.counts,
      warnings: this.stringArray(diagnostics?.warnings),
      sourceTrace: stateSlice?.sourceTrace,
    };
  }

  private compactText(value: string, limit: number): string {
    const text = value.trim();
    if (text.length <= limit) return text;
    return `${text.slice(0, limit)}...`;
  }

  private extractExecutionCardMarkdown(outline: string | null | undefined): string | undefined {
    if (!outline?.includes('本章执行卡')) return undefined;
    const start = outline.indexOf('本章执行卡');
    const card = outline.slice(Math.max(0, start - 3)).trim();
    return card.length > 3500 ? `${card.slice(0, 3500)}...` : card;
  }
}
