import { Injectable } from '@nestjs/common';
import { IMPORT_ASSET_TYPES, type ImportAssetType } from '../../agent-tools/tools/import-preview.types';
import { isPlatformPlanningProfileKey } from '../../agent-tools/tools/platform-planning-profiles';
import type { AgentContextV2 } from '../agent-context-builder.service';
import type { AgentPlanSpec } from '../agent-planner.service';
import type { RouteDecision, SelectedToolBundle } from './planner-graph.state';

export interface PlanValidatorInput {
  plan: AgentPlanSpec;
  context?: AgentContextV2;
  route?: RouteDecision;
  selectedBundle?: SelectedToolBundle;
}

export interface RawPlanValidatorInput {
  data: unknown;
  context?: AgentContextV2;
  route?: RouteDecision;
  selectedBundle?: SelectedToolBundle;
}

const LEGACY_IMPORT_OUTLINE_TOOL = 'generate_import_outline_preview';

const IMPORT_TARGET_TOOL_BY_ASSET_TYPE: Partial<Record<ImportAssetType, string>> = {
  projectProfile: 'generate_import_project_profile_preview',
  characters: 'generate_import_characters_preview',
  worldbuilding: 'generate_import_worldbuilding_preview',
  writingRules: 'generate_import_writing_rules_preview',
};

const IMPORT_TARGET_ASSET_BY_TOOL = new Map<string, ImportAssetType>(
  Object.entries(IMPORT_TARGET_TOOL_BY_ASSET_TYPE).flatMap(([assetType, tool]) => (tool ? [[tool, assetType as ImportAssetType]] : [])),
);

const WRITE_TOOL_NAMES = new Set([
  'write_chapter',
  'write_chapter_series',
  'rewrite_chapter',
  'polish_chapter',
  'auto_repair_chapter',
  'extract_chapter_facts',
  'rebuild_memory',
  'ai_quality_review',
]);

const CHAPTER_QUALITY_PIPELINE_TRIGGER_TOOLS = new Set(['write_chapter', 'rewrite_chapter']);
const CHAPTER_QUALITY_PIPELINE_TOOL_NAMES = [
  'polish_chapter',
  'fact_validation',
  'auto_repair_chapter',
  'extract_chapter_facts',
  'rebuild_memory',
  'review_memory',
];

const GENERATE_VOLUME_OUTLINE_PREVIEW_TOOL = 'generate_volume_outline_preview';
const GENERATE_STORY_UNITS_PREVIEW_TOOL = 'generate_story_units_preview';
const GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL = 'generate_chapter_outline_preview';
const MERGE_CHAPTER_OUTLINE_PREVIEWS_TOOL = 'merge_chapter_outline_previews';
const SEGMENT_CHAPTER_OUTLINE_BATCHES_TOOL = 'segment_chapter_outline_batches';
const GENERATE_CHAPTER_OUTLINE_BATCH_PREVIEW_TOOL = 'generate_chapter_outline_batch_preview';
const MERGE_CHAPTER_OUTLINE_BATCH_PREVIEWS_TOOL = 'merge_chapter_outline_batch_previews';
const PERSIST_VOLUME_CHARACTER_CANDIDATES_TOOL = 'persist_volume_character_candidates';
const PERSIST_VOLUME_OUTLINE_TOOL = 'persist_volume_outline';
const PERSIST_OUTLINE_TOOL = 'persist_outline';
const PERSIST_STORY_UNITS_TOOL = 'persist_story_units';
const GENERATE_POWER_SYSTEM_PREVIEW_TOOL = 'generate_power_system_preview';
const VALIDATE_POWER_SYSTEM_PREVIEW_TOOL = 'validate_power_system_preview';
const GENERATE_PROP_SYSTEM_PREVIEW_TOOL = 'generate_prop_system_preview';
const VALIDATE_PROP_SYSTEM_PREVIEW_TOOL = 'validate_prop_system_preview';
const VALIDATE_STORY_BIBLE_TOOL = 'validate_story_bible';
const PERSIST_STORY_BIBLE_TOOL = 'persist_story_bible';
const GENERATE_DECONSTRUCTION_NOTE_PREVIEW_TOOL = 'generate_deconstruction_note_preview';
const VALIDATE_DECONSTRUCTION_NOTE_TOOL = 'validate_deconstruction_note';
const PERSIST_DECONSTRUCTION_NOTE_TOOL = 'persist_deconstruction_note';
const GENERATE_STORY_MATERIAL_PREVIEW_TOOL = 'generate_story_material_preview';
const VALIDATE_STORY_MATERIAL_TOOL = 'validate_story_material';
const PERSIST_STORY_MATERIAL_TOOL = 'persist_story_material';
const GENERATE_CHAPTER_MICROBEAT_PREVIEW_TOOL = 'generate_chapter_microbeat_preview';
const VALIDATE_CHAPTER_MICROBEATS_TOOL = 'validate_chapter_microbeats';
const PERSIST_CHAPTER_MICROBEATS_TOOL = 'persist_chapter_microbeats';
const PROP_SYSTEM_BOOK_TOTAL_RANGE = { min: 30, max: 50 };
const PROP_SYSTEM_BOOK_STORY_BIBLE_RANGE = { min: 15, max: 25 };
const PLATFORM_AWARE_OUTLINE_TOOLS = new Set([
  GENERATE_VOLUME_OUTLINE_PREVIEW_TOOL,
  GENERATE_STORY_UNITS_PREVIEW_TOOL,
  GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL,
]);
const OUTLINE_PERSIST_TOOLS = new Set([PERSIST_VOLUME_OUTLINE_TOOL, PERSIST_OUTLINE_TOOL, PERSIST_STORY_UNITS_TOOL]);

interface ChapterRange {
  start: number;
  end: number;
}

@Injectable()
export class PlanValidatorService {
  validateRaw(input: RawPlanValidatorInput): void {
    const plan = this.rawPlan(input.data);
    if (!plan) return;
    this.assertBundleTools(plan, input.selectedBundle);
    this.assertPlatformPlanningProfileKeys(plan);
    this.assertVolumeCharacterCandidateSelection(plan);
    this.assertVolumeCharacterCandidateOutlinePersistence(plan);
    this.assertRouteBoundaries(plan, input.route, input.context);
    this.assertImportScope(plan, input.route, input.context);
    this.assertMdsmBoundaries(plan, input.route, input.context);
  }

  validate(input: PlanValidatorInput): void {
    this.assertBundleTools(input.plan, input.selectedBundle, { allowPlannerInjectedQualityTools: true });
    this.assertWriteApproval(input.plan);
    this.assertPlatformPlanningProfileKeys(input.plan);
    this.assertVolumeCharacterCandidateSelection(input.plan);
    this.assertVolumeCharacterCandidateOutlinePersistence(input.plan);
    this.assertRouteBoundaries(input.plan, input.route, input.context);
    this.assertSingleTargetOutlineDoesNotUsePartialMerge(input.plan, input.route);
    this.assertImportScope(input.plan, input.route, input.context);
    this.assertMdsmBoundaries(input.plan, input.route, input.context);
  }

  private assertBundleTools(plan: AgentPlanSpec, selectedBundle?: SelectedToolBundle, options: { allowPlannerInjectedQualityTools?: boolean } = {}): void {
    if (!selectedBundle) return;
    const allowed = this.allowedToolsForBundle(plan, selectedBundle, options);
    const outside = plan.steps.map((step) => step.tool).filter((tool) => !allowed.has(tool));
    if (outside.length) {
      throw new Error(`PlanValidator blocked bundle-outside tools for ${selectedBundle.bundleName}: ${[...new Set(outside)].join(', ')}`);
    }
  }

  private allowedToolsForBundle(plan: AgentPlanSpec, selectedBundle: SelectedToolBundle, options: { allowPlannerInjectedQualityTools?: boolean }): Set<string> {
    const allowed = new Set([...selectedBundle.strictToolNames, ...selectedBundle.optionalToolNames]);
    if (!options.allowPlannerInjectedQualityTools) return allowed;
    const planTools = new Set(plan.steps.map((step) => step.tool));
    const bundleTools = new Set([...selectedBundle.strictToolNames, ...selectedBundle.optionalToolNames]);
    const hasWriteTriggerInPlan = [...CHAPTER_QUALITY_PIPELINE_TRIGGER_TOOLS].some((tool) => planTools.has(tool));
    const bundleCanTriggerQualityPipeline = [...CHAPTER_QUALITY_PIPELINE_TRIGGER_TOOLS].some((tool) => bundleTools.has(tool));
    if (!hasWriteTriggerInPlan || !bundleCanTriggerQualityPipeline) return allowed;
    for (const tool of CHAPTER_QUALITY_PIPELINE_TOOL_NAMES) allowed.add(tool);
    return allowed;
  }

  private assertWriteApproval(plan: AgentPlanSpec): void {
    const unsafe = plan.steps.filter((step) => (WRITE_TOOL_NAMES.has(step.tool) || step.tool.startsWith('persist_')) && !step.requiresApproval);
    if (unsafe.length) throw new Error(`PlanValidator blocked write tools without approval: ${unsafe.map((step) => step.tool).join(', ')}`);
  }

  private assertVolumeCharacterCandidateSelection(plan: AgentPlanSpec): void {
    const invalid = plan.steps.filter((step) => {
      if (step.tool !== PERSIST_VOLUME_CHARACTER_CANDIDATES_TOOL) return false;
      const args = step.args ?? {};
      return args.approveAll !== true
        && !this.nonEmptyStringArray(args.approvedCandidateIds).length
        && !this.nonEmptyStringArray(args.approvedCandidateNames).length;
    });
    if (invalid.length) {
      throw new Error('PlanValidator blocked persist_volume_character_candidates without explicit approvedCandidateIds/approvedCandidateNames or approveAll=true.');
    }
  }

  private assertPlatformPlanningProfileKeys(plan: AgentPlanSpec): void {
    const keyedOutlineSteps: Array<{ stepNo: number; key: string }> = [];
    for (const step of plan.steps) {
      const key = step.args?.platformPlanningProfileKey;
      if (key === undefined || key === null || key === '') continue;
      if (!isPlatformPlanningProfileKey(key)) {
        throw new Error(`PlanValidator blocked invalid platformPlanningProfileKey at step ${step.stepNo}: ${String(key)}.`);
      }
      if (PLATFORM_AWARE_OUTLINE_TOOLS.has(step.tool)) keyedOutlineSteps.push({ stepNo: step.stepNo, key });
    }

    const distinct = [...new Set(keyedOutlineSteps.map((item) => item.key))];
    if (distinct.length <= 1) return;
    const entersOutlinePersistChain = plan.steps.some((step) => OUTLINE_PERSIST_TOOLS.has(step.tool));
    if (entersOutlinePersistChain) {
      throw new Error(`PlanValidator blocked conflicting platformPlanningProfileKey values in one outline persistence chain: ${distinct.join(', ')}.`);
    }
  }

  private assertVolumeCharacterCandidateOutlinePersistence(plan: AgentPlanSpec): void {
    const candidateSteps = plan.steps.filter((step) => step.tool === PERSIST_VOLUME_CHARACTER_CANDIDATES_TOOL);
    if (!candidateSteps.length) return;

    for (const candidateStep of candidateSteps) {
      const previewStepNo = this.resolveStepOutputReference(plan, candidateStep.args?.preview);
      if (!previewStepNo) continue;
      const previewStep = plan.steps.find((step) => step.stepNo === previewStepNo);
      if (!previewStep) continue;

      if (previewStep.tool === GENERATE_VOLUME_OUTLINE_PREVIEW_TOOL) {
        this.assertPersistStepBeforeCandidate(plan, {
          candidateStepNo: candidateStep.stepNo,
          previewStepNo,
          persistTool: PERSIST_VOLUME_OUTLINE_TOOL,
          message: 'PlanValidator blocked persist_volume_character_candidates from a generated volume outline before persist_volume_outline. Persist the same generated outline preview before writing official Character records.',
        });
      }

      if (previewStep.tool === MERGE_CHAPTER_OUTLINE_PREVIEWS_TOOL) {
        this.assertPersistStepBeforeCandidate(plan, {
          candidateStepNo: candidateStep.stepNo,
          previewStepNo,
          persistTool: PERSIST_OUTLINE_TOOL,
          message: 'PlanValidator blocked persist_volume_character_candidates from a merged chapter outline before persist_outline. Persist the same merged outline preview before writing official Character records.',
        });
      }
    }
  }

  private assertSingleTargetOutlineDoesNotUsePartialMerge(plan: AgentPlanSpec, route?: RouteDecision): void {
    if (route?.domain !== 'outline' || route.intent !== 'split_volume_to_chapters') return;
    const targetChapterNo = this.positiveInt(route.chapterNo);
    if (!targetChapterNo) return;
    const chapterSteps = plan.steps.filter((step) => step.tool === GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL);
    if (chapterSteps.length !== 1) return;
    const chapterStep = chapterSteps[0];
    if (this.positiveInt(chapterStep.args.chapterNo) !== targetChapterNo) return;

    const invalidMerge = plan.steps.find((step) => {
      if (step.tool !== MERGE_CHAPTER_OUTLINE_PREVIEWS_TOOL) return false;
      const chapterCount = this.positiveInt(step.args.chapterCount);
      if (!chapterCount || chapterCount <= 1) return false;
      const previews = Array.isArray(step.args.previews) ? step.args.previews : [];
      if (previews.length !== 1) return false;
      return this.resolveStepOutputReference(plan, previews[0]) === chapterStep.stepNo;
    });
    if (invalidMerge) {
      throw new Error('PlanValidator blocked explicit single-chapter outline plan that sends one preview into merge_chapter_outline_previews; persist the generate_chapter_outline_preview output directly.');
    }
  }

  private assertPersistStepBeforeCandidate(
    plan: AgentPlanSpec,
    input: { candidateStepNo: number; previewStepNo: number; persistTool: string; message: string },
  ): void {
    const hasPriorPersistForPreview = plan.steps.some((step) => (
      step.tool === input.persistTool
      && step.stepNo < input.candidateStepNo
      && this.resolveStepOutputReference(plan, step.args?.preview) === input.previewStepNo
    ));
    if (!hasPriorPersistForPreview) throw new Error(input.message);
  }

  private resolveStepOutputReference(plan: AgentPlanSpec, value: unknown): number | undefined {
    const key = this.stepOutputReferenceKey(value);
    if (!key) return undefined;
    if (/^\d+$/.test(key)) return this.positiveInt(Number(key));

    const byId = plan.steps.find((step) => step.id === key);
    if (byId) return byId.stepNo;

    const byTool = plan.steps.filter((step) => step.tool === key);
    if (byTool.length === 1) return byTool[0].stepNo;
    return undefined;
  }

  private stepOutputReferenceKey(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    return value.match(/\{\{steps\.([A-Za-z0-9_-]+)\.output(?:[.}]|$)/)?.[1];
  }

  private assertRouteBoundaries(plan: AgentPlanSpec, route?: RouteDecision, context?: AgentContextV2): void {
    if (!route) return;
    const tools = new Set(plan.steps.map((step) => step.tool));
    if (route.domain === 'outline' && route.intent === 'generate_volume_outline') {
      this.rejectTools(tools, ['generate_outline_preview', GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL, MERGE_CHAPTER_OUTLINE_PREVIEWS_TOOL, SEGMENT_CHAPTER_OUTLINE_BATCHES_TOOL, GENERATE_CHAPTER_OUTLINE_BATCH_PREVIEW_TOOL, MERGE_CHAPTER_OUTLINE_BATCH_PREVIEWS_TOOL, 'validate_outline', 'persist_outline', 'write_chapter', 'write_chapter_series'], 'volume outline route');
    }
    if (route.domain === 'outline' && route.intent === 'split_volume_to_chapters') {
      if (!tools.has(GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL) && !tools.has(GENERATE_CHAPTER_OUTLINE_BATCH_PREVIEW_TOOL)) {
        throw new Error('PlanValidator blocked outline.chapter route without generate_chapter_outline_preview or generate_chapter_outline_batch_preview');
      }
      this.assertOutlineChapterSplitCompleteness(plan, route, context);
    }
    if (route.domain === 'guided') {
      this.rejectTools(tools, ['write_chapter', 'write_chapter_series', 'rewrite_chapter', 'polish_chapter', 'auto_repair_chapter', 'extract_chapter_facts', 'rebuild_memory'], 'guided route');
    }
    if (route.domain === 'timeline' && !route.needsPersistence) {
      this.rejectTools(tools, ['persist_timeline_events'], 'timeline preview route');
    }
    if (route.intent === 'power_system_design') {
      this.assertPowerSystemDesignBoundaries(plan);
    }
    if (route.intent === 'prop_system_design') {
      this.assertPropSystemDesignBoundaries(plan);
    }
    if (route.domain === 'story_material' && route.intent === 'story_material_development') {
      this.assertStoryMaterialDevelopmentPlan(plan, context);
    }
    if (route.domain === 'story_material' && route.intent === 'chapter_microbeats') {
      this.assertChapterMicrobeatsPlan(plan);
    }
  }

  private assertMdsmBoundaries(plan: AgentPlanSpec, route?: RouteDecision, context?: AgentContextV2): void {
    const tools = new Set(plan.steps.map((step) => step.tool));
    if (tools.has(PERSIST_STORY_MATERIAL_TOOL) || route?.intent === 'story_material_development') {
      this.assertStoryMaterialDevelopmentPlan(plan, context);
    }
    if (tools.has(PERSIST_CHAPTER_MICROBEATS_TOOL) || route?.intent === 'chapter_microbeats') {
      this.assertChapterMicrobeatsPlan(plan);
    }
  }

  private assertStoryMaterialDevelopmentPlan(plan: AgentPlanSpec, context?: AgentContextV2): void {
    const generateSteps = plan.steps.filter((step) => step.tool === GENERATE_STORY_MATERIAL_PREVIEW_TOOL);
    if (!generateSteps.length) {
      throw new Error('PlanValidator blocked story_material_development plan without generate_story_material_preview.');
    }

    for (const generateStep of generateSteps) {
      if (generateStep.args.deconstructionNotes !== undefined) {
        throw new Error('PlanValidator blocked persistable StoryMaterial plan using inline deconstructionNotes; persist DeconstructionNote first or pass selectedDeconstructionNoteId via deconstructionNoteIds.');
      }
      const noteIds = Array.isArray(generateStep.args.deconstructionNoteIds) ? generateStep.args.deconstructionNoteIds : [];
      if (!noteIds.length) {
        throw new Error('PlanValidator blocked StoryMaterial generation without deconstructionNoteIds.');
      }
      for (const value of noteIds) this.assertDeconstructionNoteIdSource(plan, value, context);
    }

    const validationSteps = plan.steps.filter((step) => step.tool === VALIDATE_STORY_MATERIAL_TOOL);
    if (!validationSteps.length) {
      throw new Error('PlanValidator blocked story_material_development plan without validate_story_material.');
    }
    for (const validationStep of validationSteps) {
      const previewStepNo = this.resolveStepOutputReference(plan, validationStep.args.preview);
      if (!previewStepNo) continue;
      const previewStep = plan.steps.find((step) => step.stepNo === previewStepNo);
      if (previewStep?.tool !== GENERATE_STORY_MATERIAL_PREVIEW_TOOL || validationStep.stepNo <= previewStep.stepNo) {
        throw new Error('PlanValidator blocked validate_story_material that does not follow generate_story_material_preview.');
      }
    }

    const persistSteps = plan.steps.filter((step) => step.tool === PERSIST_STORY_MATERIAL_TOOL);
    for (const persistStep of persistSteps) {
      if (!persistStep.requiresApproval) {
        throw new Error('PlanValidator blocked persist_story_material without requiresApproval=true.');
      }
      const validationStepNo = this.resolveStepOutputReference(plan, persistStep.args.validation);
      if (!validationStepNo) {
        throw new Error('PlanValidator blocked persist_story_material without validation output reference.');
      }
      const validationStep = plan.steps.find((step) => step.stepNo === validationStepNo);
      if (validationStep?.tool !== VALIDATE_STORY_MATERIAL_TOOL || persistStep.stepNo <= validationStep.stepNo) {
        throw new Error('PlanValidator blocked persist_story_material before validate_story_material.');
      }
    }
  }

  private assertDeconstructionNoteIdSource(plan: AgentPlanSpec, value: unknown, context?: AgentContextV2): void {
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error('PlanValidator blocked deconstructionNoteIds entry that is not a non-empty string.');
    }
    const normalized = value.replace(/\s+/g, '');
    if (normalized === '{{context.session.selectedDeconstructionNoteId}}') {
      if (!context?.session?.selectedDeconstructionNoteId) {
        throw new Error('PlanValidator blocked selectedDeconstructionNoteId reference because context does not provide one.');
      }
      return;
    }
    if (this.looksLikeUuid(normalized)) return;

    const persistRef = normalized.match(/^\{\{steps\.([A-Za-z0-9_-]+)\.output\.persistedNotes\.(\d+)\.id\}\}$/);
    if (persistRef) {
      const refStepNo = this.resolveStepOutputReference(plan, value);
      const persistStep = refStepNo ? plan.steps.find((step) => step.stepNo === refStepNo) : undefined;
      if (persistStep?.tool !== PERSIST_DECONSTRUCTION_NOTE_TOOL) {
        throw new Error('PlanValidator blocked deconstructionNoteIds reference that does not come from persist_deconstruction_note.persistedNotes.N.id.');
      }
      this.assertPersistedDeconstructionNotePipeline(plan, persistStep);
      return;
    }

    throw new Error('PlanValidator blocked deconstructionNoteIds entry that does not come from selectedDeconstructionNoteId, a previous persist_deconstruction_note output, or a real UUID.');
  }

  private assertPersistedDeconstructionNotePipeline(plan: AgentPlanSpec, persistStep: AgentPlanSpec['steps'][number]): void {
    if (!persistStep.requiresApproval) {
      throw new Error('PlanValidator blocked persist_deconstruction_note without requiresApproval=true.');
    }
    const validationStepNo = this.resolveStepOutputReference(plan, persistStep.args.validation);
    const validationStep = validationStepNo ? plan.steps.find((step) => step.stepNo === validationStepNo) : undefined;
    if (!validationStep || validationStep.tool !== VALIDATE_DECONSTRUCTION_NOTE_TOOL || validationStep.stepNo >= persistStep.stepNo) {
      throw new Error('PlanValidator blocked persist_deconstruction_note before validate_deconstruction_note.');
    }
    const previewStepNo = this.resolveStepOutputReference(plan, persistStep.args.preview ?? validationStep.args.preview);
    const previewStep = previewStepNo ? plan.steps.find((step) => step.stepNo === previewStepNo) : undefined;
    if (!previewStep || previewStep.tool !== GENERATE_DECONSTRUCTION_NOTE_PREVIEW_TOOL || previewStep.stepNo >= validationStep.stepNo) {
      throw new Error('PlanValidator blocked validate_deconstruction_note before generate_deconstruction_note_preview.');
    }
  }

  private assertChapterMicrobeatsPlan(plan: AgentPlanSpec): void {
    const generateStepNo = this.firstStepNo(plan, GENERATE_CHAPTER_MICROBEAT_PREVIEW_TOOL);
    if (!generateStepNo) {
      throw new Error('PlanValidator blocked chapter_microbeats plan without generate_chapter_microbeat_preview.');
    }
    const validationStepNo = this.firstStepNo(plan, VALIDATE_CHAPTER_MICROBEATS_TOOL);
    if (!validationStepNo || validationStepNo <= generateStepNo) {
      throw new Error('PlanValidator blocked chapter_microbeats plan without validate_chapter_microbeats after generation.');
    }
    for (const persistStep of plan.steps.filter((step) => step.tool === PERSIST_CHAPTER_MICROBEATS_TOOL)) {
      if (!persistStep.requiresApproval) {
        throw new Error('PlanValidator blocked persist_chapter_microbeats without requiresApproval=true.');
      }
      if (persistStep.stepNo <= validationStepNo) {
        throw new Error('PlanValidator blocked persist_chapter_microbeats before validate_chapter_microbeats.');
      }
    }
  }

  private assertPowerSystemDesignBoundaries(plan: AgentPlanSpec): void {
    const tools = new Set(plan.steps.map((step) => step.tool));
    this.rejectTools(
      tools,
      [
        'write_chapter',
        'write_chapter_series',
        'rewrite_chapter',
        'polish_chapter',
        'generate_outline_preview',
        GENERATE_VOLUME_OUTLINE_PREVIEW_TOOL,
        GENERATE_STORY_UNITS_PREVIEW_TOOL,
        GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL,
        MERGE_CHAPTER_OUTLINE_PREVIEWS_TOOL,
        PERSIST_VOLUME_OUTLINE_TOOL,
        PERSIST_OUTLINE_TOOL,
        PERSIST_STORY_UNITS_TOOL,
      ],
      'power_system_design route',
    );

    const generateStepNo = this.firstStepNo(plan, GENERATE_POWER_SYSTEM_PREVIEW_TOOL);
    if (!generateStepNo) {
      throw new Error('PlanValidator blocked power_system_design plan without generate_power_system_preview.');
    }

    const persistSteps = plan.steps.filter((step) => step.tool === PERSIST_STORY_BIBLE_TOOL);
    if (!persistSteps.length) return;

    const powerValidationStepNo = this.firstStepNo(plan, VALIDATE_POWER_SYSTEM_PREVIEW_TOOL);
    if (!powerValidationStepNo) {
      throw new Error('PlanValidator blocked power_system_design persist_story_bible without validate_power_system_preview.');
    }
    if (powerValidationStepNo <= generateStepNo) {
      throw new Error('PlanValidator blocked power_system_design plan where validate_power_system_preview runs before generate_power_system_preview.');
    }

    const storyBibleValidationStepNo = this.firstStepNo(plan, VALIDATE_STORY_BIBLE_TOOL);
    if (!storyBibleValidationStepNo) {
      throw new Error('PlanValidator blocked power_system_design persist_story_bible without validate_story_bible.');
    }
    if (storyBibleValidationStepNo <= powerValidationStepNo) {
      throw new Error('PlanValidator blocked power_system_design plan where validate_story_bible runs before validate_power_system_preview.');
    }

    for (const persistStep of persistSteps) {
      if (!persistStep.requiresApproval) {
        throw new Error('PlanValidator blocked power_system_design persist_story_bible without requiresApproval=true.');
      }
      if (persistStep.stepNo <= storyBibleValidationStepNo) {
        throw new Error('PlanValidator blocked power_system_design plan where persist_story_bible runs before power system and Story Bible validation.');
      }
    }
  }

  private assertPropSystemDesignBoundaries(plan: AgentPlanSpec): void {
    const tools = new Set(plan.steps.map((step) => step.tool));
    this.rejectTools(
      tools,
      [
        'write_chapter',
        'write_chapter_series',
        'rewrite_chapter',
        'polish_chapter',
        'generate_outline_preview',
        GENERATE_VOLUME_OUTLINE_PREVIEW_TOOL,
        GENERATE_STORY_UNITS_PREVIEW_TOOL,
        GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL,
        MERGE_CHAPTER_OUTLINE_PREVIEWS_TOOL,
        PERSIST_VOLUME_OUTLINE_TOOL,
        PERSIST_OUTLINE_TOOL,
        PERSIST_STORY_UNITS_TOOL,
      ],
      'prop_system_design route',
    );

    const generateStepNo = this.firstStepNo(plan, GENERATE_PROP_SYSTEM_PREVIEW_TOOL);
    if (!generateStepNo) {
      throw new Error('PlanValidator blocked prop_system_design plan without generate_prop_system_preview.');
    }
    this.assertPropSystemBookScopeQuantity(plan);

    const persistSteps = plan.steps.filter((step) => step.tool === PERSIST_STORY_BIBLE_TOOL);
    if (!persistSteps.length) return;

    const propValidationStepNo = this.firstStepNo(plan, VALIDATE_PROP_SYSTEM_PREVIEW_TOOL);
    if (!propValidationStepNo) {
      throw new Error('PlanValidator blocked prop_system_design persist_story_bible without validate_prop_system_preview.');
    }
    if (propValidationStepNo <= generateStepNo) {
      throw new Error('PlanValidator blocked prop_system_design plan where validate_prop_system_preview runs before generate_prop_system_preview.');
    }

    const storyBibleValidationStepNo = this.firstStepNo(plan, VALIDATE_STORY_BIBLE_TOOL);
    if (!storyBibleValidationStepNo) {
      throw new Error('PlanValidator blocked prop_system_design persist_story_bible without validate_story_bible.');
    }
    if (storyBibleValidationStepNo <= propValidationStepNo) {
      throw new Error('PlanValidator blocked prop_system_design plan where validate_story_bible runs before validate_prop_system_preview.');
    }

    for (const persistStep of persistSteps) {
      if (!persistStep.requiresApproval) {
        throw new Error('PlanValidator blocked prop_system_design persist_story_bible without requiresApproval=true.');
      }
      if (persistStep.stepNo <= storyBibleValidationStepNo) {
        throw new Error('PlanValidator blocked prop_system_design plan where persist_story_bible runs before prop system and Story Bible validation.');
      }
    }
  }

  private assertPropSystemBookScopeQuantity(plan: AgentPlanSpec): void {
    for (const step of plan.steps.filter((item) => item.tool === GENERATE_PROP_SYSTEM_PREVIEW_TOOL)) {
      const scope = typeof step.args.scope === 'string' ? step.args.scope.trim().toLowerCase() : '';
      if (scope && scope !== 'book') continue;
      const targetTotalCount = this.positiveInt(step.args.targetTotalCount);
      const maxStoryBibleCandidates = this.positiveInt(step.args.maxStoryBibleCandidates);
      if (
        targetTotalCount
        && (targetTotalCount < PROP_SYSTEM_BOOK_TOTAL_RANGE.min || targetTotalCount > PROP_SYSTEM_BOOK_TOTAL_RANGE.max)
      ) {
        throw new Error(
          `PlanValidator blocked prop_system_design book scope targetTotalCount=${targetTotalCount}; use ${PROP_SYSTEM_BOOK_TOTAL_RANGE.min}-${PROP_SYSTEM_BOOK_TOTAL_RANGE.max} or omit it so generate_prop_system_preview applies defaults.`,
        );
      }
      if (
        maxStoryBibleCandidates
        && (maxStoryBibleCandidates < PROP_SYSTEM_BOOK_STORY_BIBLE_RANGE.min || maxStoryBibleCandidates > PROP_SYSTEM_BOOK_STORY_BIBLE_RANGE.max)
      ) {
        throw new Error(
          `PlanValidator blocked prop_system_design book scope maxStoryBibleCandidates=${maxStoryBibleCandidates}; use ${PROP_SYSTEM_BOOK_STORY_BIBLE_RANGE.min}-${PROP_SYSTEM_BOOK_STORY_BIBLE_RANGE.max} or omit it so generate_prop_system_preview applies defaults.`,
        );
      }
    }
  }

  private assertImportScope(plan: AgentPlanSpec, route?: RouteDecision, context?: AgentContextV2): void {
    if (route?.domain !== 'import') return;
    if (plan.steps.some((step) => step.tool === LEGACY_IMPORT_OUTLINE_TOOL)) {
      throw new Error('PlanValidator blocked legacy outline import tool; use build_import_preview for outline document import.');
    }
    const requestedAssetTypes = this.importAssetTypes(context?.session.requestedAssetTypes);
    if (!requestedAssetTypes.length) return;
    const requested = new Set(requestedAssetTypes);
    const targetToolAssets = plan.steps
      .map((step) => IMPORT_TARGET_ASSET_BY_TOOL.get(step.tool))
      .filter((assetType): assetType is ImportAssetType => Boolean(assetType));
    const extraTargetTools = targetToolAssets.filter((assetType) => !requested.has(assetType));
    if (extraTargetTools.length) {
      throw new Error(`PlanValidator blocked import target expansion: ${[...new Set(extraTargetTools)].join(', ')}`);
    }
    for (const step of plan.steps) {
      if (step.tool !== 'build_import_preview' && step.tool !== 'merge_import_previews') continue;
      const explicit = this.importAssetTypes(step.args.requestedAssetTypes);
      if (!explicit.length) {
        throw new Error(`PlanValidator blocked import step without requestedAssetTypes: ${step.tool}`);
      }
      const extra = explicit.filter((assetType) => !requested.has(assetType));
      const missing = requestedAssetTypes.filter((assetType) => !explicit.includes(assetType));
      if (extra.length || missing.length) {
        throw new Error(`PlanValidator blocked import requestedAssetTypes mismatch for ${step.tool}: expected ${requestedAssetTypes.join(', ')}, got ${explicit.join(', ')}`);
      }
    }
  }

  private rejectTools(actualTools: Set<string>, deniedTools: string[], label: string): void {
    const found = deniedTools.filter((tool) => actualTools.has(tool));
    if (found.length) throw new Error(`PlanValidator blocked ${label} tools: ${found.join(', ')}`);
  }

  private firstStepNo(plan: AgentPlanSpec, tool: string): number | undefined {
    return plan.steps.find((step) => step.tool === tool)?.stepNo;
  }

  private assertOutlineChapterSplitCompleteness(plan: AgentPlanSpec, route: RouteDecision, context?: AgentContextV2): void {
    const chapterSteps = plan.steps.filter((step) => step.tool === GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL);
    const batchSteps = plan.steps.filter((step) => step.tool === GENERATE_CHAPTER_OUTLINE_BATCH_PREVIEW_TOOL);
    const chapterCount = this.resolveOutlineChapterCount(plan, route, context);
    const targetChapterNo = this.positiveInt(route.chapterNo) ?? this.inferSingleChapterTargetFromPlan(plan, chapterSteps, batchSteps);
    if (chapterCount) this.assertContextChapterCountAlignment(plan, route, context, chapterCount);
    if (!chapterCount) {
      throw new Error('PlanValidator blocked outline.chapter plan without a structured chapterCount or target Volume.chapterCount.');
    }
    if (targetChapterNo && chapterSteps.length === 1) {
      const stepChapterNo = this.positiveInt(chapterSteps[0].args.chapterNo);
      if (stepChapterNo !== targetChapterNo) {
        throw new Error(`PlanValidator blocked outline.chapter plan for chapter ${targetChapterNo} with mismatched generate_chapter_outline_preview.args.chapterNo.`);
      }
      if (chapterCount && this.positiveInt(chapterSteps[0].args.chapterCount) !== chapterCount) {
        throw new Error(`PlanValidator blocked outline.chapter plan with generate_chapter_outline_preview.args.chapterCount not equal to ${chapterCount}.`);
      }
      return;
    }
    if (plan.steps.some((step) => step.tool === 'generate_outline_preview')) {
      throw new Error(`PlanValidator blocked outline.chapter route using aggregate generate_outline_preview for ${chapterCount} chapters; use explicit chapter steps or chapter-outline batches.`);
    }
    if (chapterSteps.length && batchSteps.length) {
      throw new Error('PlanValidator blocked outline.chapter plan mixing single-chapter and batch chapter outline preview steps.');
    }
    if (batchSteps.length) {
      this.assertBatchOutlineChapterSplitCompleteness(plan, route, context, chapterCount, batchSteps);
      return;
    }
    this.assertSingleOutlineChapterSplitCompleteness(plan, route, chapterCount, chapterSteps);
  }

  private assertSingleOutlineChapterSplitCompleteness(plan: AgentPlanSpec, _route: RouteDecision, chapterCount: number, chapterSteps: AgentPlanSpec['steps']): void {
    if (chapterSteps.length !== chapterCount) {
      throw new Error(`PlanValidator blocked incomplete outline.chapter plan: expected ${chapterCount} generate_chapter_outline_preview steps, got ${chapterSteps.length}. Return one visible chapter outline step per target chapter; do not rely on backend expansion.`);
    }

    const chapterNos = chapterSteps.map((step) => this.positiveInt(step.args.chapterNo));
    if (chapterNos.some((chapterNo) => !chapterNo)) {
      throw new Error('PlanValidator blocked outline.chapter plan with missing generate_chapter_outline_preview.args.chapterNo.');
    }
    const concreteChapterNos = chapterNos.filter((chapterNo): chapterNo is number => chapterNo !== undefined);
    const duplicateChapterNos = this.duplicates(concreteChapterNos);
    const missingChapterNos = Array.from({ length: chapterCount }, (_, index) => index + 1).filter((chapterNo) => !chapterNos.includes(chapterNo));
    const outOfRangeChapterNos = concreteChapterNos.filter((chapterNo) => chapterNo > chapterCount);
    if (duplicateChapterNos.length || missingChapterNos.length || outOfRangeChapterNos.length) {
      throw new Error(`PlanValidator blocked outline.chapter plan with non-continuous chapterNo sequence: missing [${missingChapterNos.join(', ')}], duplicate [${duplicateChapterNos.join(', ')}], outOfRange [${outOfRangeChapterNos.join(', ')}].`);
    }

    const mismatchedChapterCountSteps = chapterSteps.filter((step) => this.positiveInt(step.args.chapterCount) !== chapterCount);
    if (mismatchedChapterCountSteps.length) {
      throw new Error(`PlanValidator blocked outline.chapter plan with generate_chapter_outline_preview.args.chapterCount not equal to ${chapterCount}.`);
    }

    const volumeNos = [...new Set(chapterSteps.map((step) => this.positiveInt(step.args.volumeNo)).filter((volumeNo): volumeNo is number => Boolean(volumeNo)))];
    if (volumeNos.length > 1) {
      throw new Error(`PlanValidator blocked outline.chapter plan with mixed volumeNo values: ${volumeNos.join(', ')}.`);
    }

    const chapterStepNos = new Set(chapterSteps.map((step) => step.stepNo));
    const mergeSteps = plan.steps.filter((step) => step.tool === MERGE_CHAPTER_OUTLINE_PREVIEWS_TOOL);
    if (!mergeSteps.length) {
      throw new Error(`PlanValidator blocked outline.chapter plan without merge_chapter_outline_previews for ${chapterCount} chapter previews.`);
    }
    const mergeStep = mergeSteps[0];
    if (mergeStep.stepNo <= Math.max(...chapterSteps.map((step) => step.stepNo))) {
      throw new Error('PlanValidator blocked outline.chapter plan where merge_chapter_outline_previews runs before all chapter outline steps.');
    }
    if (this.positiveInt(mergeStep.args.chapterCount) !== chapterCount) {
      throw new Error(`PlanValidator blocked outline.chapter plan with merge_chapter_outline_previews.args.chapterCount not equal to ${chapterCount}.`);
    }
    const previews = Array.isArray(mergeStep.args.previews) ? mergeStep.args.previews : [];
    if (previews.length !== chapterCount) {
      throw new Error(`PlanValidator blocked incomplete outline.chapter merge: expected ${chapterCount} previews, got ${previews.length}. Include every generate_chapter_outline_preview output in order.`);
    }
    const numericPreviewRefs = previews
      .map((preview) => (typeof preview === 'string' ? preview.match(/\{\{steps\.(\d+)\.output\}\}/)?.[1] : undefined))
      .filter((value): value is string => Boolean(value))
      .map((value) => Number(value));
    if (numericPreviewRefs.length && numericPreviewRefs.some((stepNo) => !chapterStepNos.has(stepNo))) {
      throw new Error('PlanValidator blocked outline.chapter merge with previews that do not reference chapter outline step outputs.');
    }
  }

  private assertBatchOutlineChapterSplitCompleteness(plan: AgentPlanSpec, route: RouteDecision, context: AgentContextV2 | undefined, chapterCount: number, batchSteps: AgentPlanSpec['steps']): void {
    const segmentSteps = plan.steps.filter((step) => step.tool === SEGMENT_CHAPTER_OUTLINE_BATCHES_TOOL);
    if (!segmentSteps.length) {
      throw new Error('PlanValidator blocked outline.chapter batch plan without segment_chapter_outline_batches.');
    }
    const segmentStep = segmentSteps[0];
    this.assertStepChapterCount(segmentStep, chapterCount, SEGMENT_CHAPTER_OUTLINE_BATCHES_TOOL);
    if (this.positiveInt(route.volumeNo)) this.assertStepVolumeNo(segmentStep, route.volumeNo, SEGMENT_CHAPTER_OUTLINE_BATCHES_TOOL);
    if (segmentStep.stepNo >= Math.min(...batchSteps.map((step) => step.stepNo))) {
      throw new Error('PlanValidator blocked outline.chapter batch plan where segment_chapter_outline_batches does not run before batch preview steps.');
    }

    const ranges = batchSteps.map((step) => {
      this.assertStepChapterCount(step, chapterCount, GENERATE_CHAPTER_OUTLINE_BATCH_PREVIEW_TOOL);
      if (this.positiveInt(route.volumeNo)) this.assertStepVolumeNo(step, route.volumeNo, GENERATE_CHAPTER_OUTLINE_BATCH_PREVIEW_TOOL);
      const range = this.chapterRange(step.args.chapterRange);
      if (!range) {
        throw new Error('PlanValidator blocked outline.chapter batch plan with missing generate_chapter_outline_batch_preview.args.chapterRange.');
      }
      if (range.end - range.start + 1 > 5) {
        throw new Error(`PlanValidator blocked outline.chapter batch range ${range.start}-${range.end} larger than 5 chapters.`);
      }
      return range;
    });
    this.assertRangeCoverage(ranges, chapterCount, 'outline.chapter batch plan');
    this.assertBatchHints(ranges, route, context, chapterCount);

    const batchStepNos = new Set(batchSteps.map((step) => step.stepNo));
    const mergeSteps = plan.steps.filter((step) => step.tool === MERGE_CHAPTER_OUTLINE_BATCH_PREVIEWS_TOOL);
    if (!mergeSteps.length) {
      throw new Error(`PlanValidator blocked outline.chapter batch plan without merge_chapter_outline_batch_previews for ${chapterCount} chapters.`);
    }
    const mergeStep = mergeSteps[0];
    if (mergeStep.stepNo <= Math.max(...batchSteps.map((step) => step.stepNo))) {
      throw new Error('PlanValidator blocked outline.chapter batch plan where merge_chapter_outline_batch_previews runs before all batch preview steps.');
    }
    this.assertStepChapterCount(mergeStep, chapterCount, MERGE_CHAPTER_OUTLINE_BATCH_PREVIEWS_TOOL);
    if (this.positiveInt(route.volumeNo)) this.assertStepVolumeNo(mergeStep, route.volumeNo, MERGE_CHAPTER_OUTLINE_BATCH_PREVIEWS_TOOL);
    const batchPreviews = Array.isArray(mergeStep.args.batchPreviews) ? mergeStep.args.batchPreviews : [];
    if (batchPreviews.length !== batchSteps.length) {
      throw new Error(`PlanValidator blocked incomplete outline.chapter batch merge: expected ${batchSteps.length} batchPreviews, got ${batchPreviews.length}. Include every generate_chapter_outline_batch_preview output in order.`);
    }
    const numericPreviewRefs = batchPreviews
      .map((preview) => (typeof preview === 'string' ? preview.match(/\{\{steps\.(\d+)\.output\}\}/)?.[1] : undefined))
      .filter((value): value is string => Boolean(value))
      .map((value) => Number(value));
    if (numericPreviewRefs.length && numericPreviewRefs.some((stepNo) => !batchStepNos.has(stepNo))) {
      throw new Error('PlanValidator blocked outline.chapter batch merge with batchPreviews that do not reference batch preview step outputs.');
    }
  }

  private resolveOutlineChapterCount(plan: AgentPlanSpec, route: RouteDecision, context?: AgentContextV2): number | undefined {
    const planChapterCount = this.inferOutlineChapterCount(plan);
    if (planChapterCount) return planChapterCount;
    const contextChapterCount = this.positiveInt(this.contextVolumeForRoute(route, context)?.chapterCount);
    if (contextChapterCount) return contextChapterCount;
    return undefined;
  }

  private inferSingleChapterTargetFromPlan(plan: AgentPlanSpec, chapterSteps: AgentPlanSpec['steps'], batchSteps: AgentPlanSpec['steps']): number | undefined {
    if (batchSteps.length || chapterSteps.length !== 1) return undefined;
    if (plan.steps.some((step) => step.tool === MERGE_CHAPTER_OUTLINE_PREVIEWS_TOOL)) return undefined;
    return this.positiveInt(chapterSteps[0].args.chapterNo);
  }

  private inferOutlineChapterCount(plan: AgentPlanSpec): number | undefined {
    const candidates = plan.steps
      .filter((step) => [
        GENERATE_VOLUME_OUTLINE_PREVIEW_TOOL,
        GENERATE_STORY_UNITS_PREVIEW_TOOL,
        GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL,
        MERGE_CHAPTER_OUTLINE_PREVIEWS_TOOL,
        SEGMENT_CHAPTER_OUTLINE_BATCHES_TOOL,
        GENERATE_CHAPTER_OUTLINE_BATCH_PREVIEW_TOOL,
        MERGE_CHAPTER_OUTLINE_BATCH_PREVIEWS_TOOL,
        'generate_outline_preview',
      ].includes(step.tool))
      .map((step) => this.positiveInt(step.args.chapterCount))
      .filter((chapterCount): chapterCount is number => Boolean(chapterCount));
    const unique = [...new Set(candidates)];
    if (unique.length > 1) {
      throw new Error(`PlanValidator blocked outline.chapter plan with mismatched chapterCount values: ${unique.join(', ')}.`);
    }
    return unique[0];
  }

  private assertContextChapterCountAlignment(plan: AgentPlanSpec, route: RouteDecision, context: AgentContextV2 | undefined, chapterCount: number): void {
    const contextVolume = this.contextVolumeForRoute(route, context);
    const contextChapterCount = this.positiveInt(contextVolume?.chapterCount);
    if (!contextVolume || !contextChapterCount || contextChapterCount === chapterCount) return;

    const routeVolumeNo = this.positiveInt(route.volumeNo);
    const rebuildStep = plan.steps.find((step) => {
      if (step.tool !== GENERATE_VOLUME_OUTLINE_PREVIEW_TOOL) return false;
      if (this.positiveInt(step.args.chapterCount) !== chapterCount) return false;
      return !routeVolumeNo || this.positiveInt(step.args.volumeNo) === routeVolumeNo;
    });
    const volumeLabel = routeVolumeNo ? `volume ${routeVolumeNo}` : 'target volume';
    if (!rebuildStep) {
      throw new Error(`PlanValidator blocked outline.chapter plan because target chapterCount ${chapterCount} does not match context ${volumeLabel} chapterCount ${contextChapterCount}; include ${GENERATE_VOLUME_OUTLINE_PREVIEW_TOOL}.args.chapterCount=${chapterCount} before chapter splitting.`);
    }

    const prematureConsumers = plan.steps.filter((step) => step.stepNo < rebuildStep.stepNo && (this.requiresRebuiltVolumeOutline(step.tool) || this.requiresRebuiltStoryUnitPlan(step.tool)));
    if (prematureConsumers.length) {
      throw new Error(`PlanValidator blocked outline.chapter plan because ${prematureConsumers.map((step) => step.tool).join(', ')} runs before the rebuilt ${GENERATE_VOLUME_OUTLINE_PREVIEW_TOOL} for target chapterCount ${chapterCount}.`);
    }

    const volumeOutlineConsumers = plan.steps.filter((step) => step.stepNo > rebuildStep.stepNo && this.requiresRebuiltVolumeOutline(step.tool));
    const missingVolumeOutline = volumeOutlineConsumers.filter((step) => !this.referencesStepOutputField(step.args.volumeOutline, rebuildStep, 'volume'));
    if (missingVolumeOutline.length) {
      throw new Error(`PlanValidator blocked outline.chapter plan because target chapterCount ${chapterCount} rebuilds context ${volumeLabel} chapterCount ${contextChapterCount}, but these steps do not pass ${GENERATE_VOLUME_OUTLINE_PREVIEW_TOOL}.output.volume as args.volumeOutline: ${missingVolumeOutline.map((step) => step.tool).join(', ')}.`);
    }

    const storyUnitConsumers = plan.steps.filter((step) => step.stepNo > rebuildStep.stepNo && this.requiresRebuiltStoryUnitPlan(step.tool));
    if (!storyUnitConsumers.length) return;
    const firstStoryUnitConsumerStepNo = Math.min(...storyUnitConsumers.map((step) => step.stepNo));
    const storyUnitStep = plan.steps.find((step) => (
      step.tool === GENERATE_STORY_UNITS_PREVIEW_TOOL
      && step.stepNo > rebuildStep.stepNo
      && step.stepNo < firstStoryUnitConsumerStepNo
      && this.positiveInt(step.args.chapterCount) === chapterCount
      && (!routeVolumeNo || this.positiveInt(step.args.volumeNo) === routeVolumeNo)
      && this.referencesStepOutputField(step.args.volumeOutline, rebuildStep, 'volume')
    ));
    if (!storyUnitStep) {
      throw new Error(`PlanValidator blocked outline.chapter plan because target chapterCount ${chapterCount} differs from context ${volumeLabel} chapterCount ${contextChapterCount}; generate a matching ${GENERATE_STORY_UNITS_PREVIEW_TOOL} from the rebuilt volume before chapter splitting.`);
    }

    const missingStoryUnitPlan = storyUnitConsumers.filter((step) => !this.referencesStepOutputField(step.args.storyUnitPlan, storyUnitStep, 'storyUnitPlan'));
    if (missingStoryUnitPlan.length) {
      throw new Error(`PlanValidator blocked outline.chapter plan because rebuilt ${GENERATE_STORY_UNITS_PREVIEW_TOOL}.output.storyUnitPlan is not passed to: ${missingStoryUnitPlan.map((step) => step.tool).join(', ')}.`);
    }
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

  private requiresRebuiltVolumeOutline(tool: string): boolean {
    return [
      GENERATE_STORY_UNITS_PREVIEW_TOOL,
      SEGMENT_CHAPTER_OUTLINE_BATCHES_TOOL,
      GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL,
      GENERATE_CHAPTER_OUTLINE_BATCH_PREVIEW_TOOL,
      MERGE_CHAPTER_OUTLINE_BATCH_PREVIEWS_TOOL,
    ].includes(tool);
  }

  private requiresRebuiltStoryUnitPlan(tool: string): boolean {
    return [
      SEGMENT_CHAPTER_OUTLINE_BATCHES_TOOL,
      GENERATE_CHAPTER_OUTLINE_PREVIEW_TOOL,
      GENERATE_CHAPTER_OUTLINE_BATCH_PREVIEW_TOOL,
      MERGE_CHAPTER_OUTLINE_BATCH_PREVIEWS_TOOL,
    ].includes(tool);
  }

  private referencesStepOutputField(value: unknown, step: AgentPlanSpec['steps'][number], field: string): boolean {
    if (typeof value !== 'string') return false;
    const normalized = value.replace(/\s+/g, '');
    const refs = [`{{steps.${step.stepNo}.output.${field}}}`];
    if (step.id) refs.push(`{{steps.${step.id}.output.${field}}}`);
    return refs.includes(normalized);
  }

  private assertStepChapterCount(step: AgentPlanSpec['steps'][number], chapterCount: number, tool: string): void {
    if (this.positiveInt(step.args.chapterCount) !== chapterCount) {
      throw new Error(`PlanValidator blocked outline.chapter plan with ${tool}.args.chapterCount not equal to ${chapterCount}.`);
    }
  }

  private assertStepVolumeNo(step: AgentPlanSpec['steps'][number], volumeNo: number | undefined, tool: string): void {
    if (!volumeNo) return;
    const stepVolumeNo = this.positiveInt(step.args.volumeNo);
    if (stepVolumeNo && stepVolumeNo !== volumeNo) {
      throw new Error(`PlanValidator blocked outline.chapter plan with ${tool}.args.volumeNo not equal to ${volumeNo}.`);
    }
  }

  private chapterRange(value: unknown): ChapterRange | undefined {
    const record = this.asRecord(value);
    const start = this.positiveInt(record.start);
    const end = this.positiveInt(record.end);
    if (!start || !end || end < start) return undefined;
    return { start, end };
  }

  private assertRangeCoverage(ranges: ChapterRange[], chapterCount: number, label: string): void {
    const ordered = [...ranges].sort((left, right) => left.start - right.start);
    let expected = 1;
    const duplicatesOrOverlaps: string[] = [];
    const missing: string[] = [];
    const outOfRange: string[] = [];
    for (const range of ordered) {
      if (range.start < expected) duplicatesOrOverlaps.push(`${range.start}-${range.end}`);
      if (range.start > expected) missing.push(`${expected}-${range.start - 1}`);
      if (range.end > chapterCount) outOfRange.push(`${range.start}-${range.end}`);
      expected = Math.max(expected, range.end + 1);
    }
    if (expected <= chapterCount) missing.push(`${expected}-${chapterCount}`);
    if (duplicatesOrOverlaps.length || missing.length || outOfRange.length) {
      throw new Error(`PlanValidator blocked ${label} with invalid chapter coverage: missing [${missing.join(', ')}], overlaps [${duplicatesOrOverlaps.join(', ')}], outOfRange [${outOfRange.join(', ')}].`);
    }
  }

  private assertBatchHints(actualRanges: ChapterRange[], route: RouteDecision, context: AgentContextV2 | undefined, chapterCount: number): void {
    const hintRanges = this.chapterOutlineBatchHintRanges(route, context, chapterCount);
    if (!hintRanges.length) return;
    const sameLength = actualRanges.length === hintRanges.length;
    const sameRanges = sameLength && actualRanges.every((range, index) => range.start === hintRanges[index].start && range.end === hintRanges[index].end);
    if (!sameRanges) {
      throw new Error(`PlanValidator blocked outline.chapter batch plan that does not match story-unit-aware chapterOutlineBatchHints: expected ${this.formatRanges(hintRanges)}, got ${this.formatRanges(actualRanges)}.`);
    }
  }

  private chapterOutlineBatchHintRanges(route: RouteDecision, context: AgentContextV2 | undefined, chapterCount: number): ChapterRange[] {
    const volumes = context?.volumes ?? [];
    if (!volumes.length) return [];
    const routeVolumeNo = this.positiveInt(route.volumeNo);
    const matchingVolumes = routeVolumeNo
      ? volumes.filter((volume) => volume.volumeNo === routeVolumeNo)
      : volumes.filter((volume) => this.positiveInt(volume.chapterCount) === chapterCount);
    if (matchingVolumes.length !== 1) return [];
    const hints = matchingVolumes[0].chapterOutlineBatchHints ?? [];
    const ranges = hints.map((hint) => this.chapterRange(hint.chapterRange)).filter((range): range is ChapterRange => Boolean(range));
    return ranges.length && this.positiveInt(matchingVolumes[0].chapterCount) === chapterCount ? ranges : [];
  }

  private formatRanges(ranges: ChapterRange[]): string {
    return ranges.map((range) => `${range.start}-${range.end}`).join(', ');
  }

  private positiveInt(value: unknown): number | undefined {
    const numeric = Number(value);
    return Number.isInteger(numeric) && numeric > 0 ? numeric : undefined;
  }

  private duplicates(values: number[]): number[] {
    const seen = new Set<number>();
    const duplicated = new Set<number>();
    for (const value of values) {
      if (seen.has(value)) duplicated.add(value);
      seen.add(value);
    }
    return [...duplicated];
  }

  private looksLikeUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
  }

  private importAssetTypes(value: unknown): ImportAssetType[] {
    if (!Array.isArray(value)) return [];
    const normalized = value.filter((item): item is ImportAssetType => typeof item === 'string' && IMPORT_ASSET_TYPES.includes(item as ImportAssetType));
    return [...new Set(normalized)];
  }

  private nonEmptyStringArray(value: unknown): string[] {
    return Array.isArray(value)
      ? value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)
      : [];
  }

  private rawPlan(data: unknown): AgentPlanSpec | undefined {
    const record = this.asRecord(data);
    if (!Array.isArray(record.steps)) return undefined;
    const steps = record.steps.map((item, index) => {
      const step = this.asRecord(item);
      return {
        id: typeof step.id === 'string' && step.id.trim() ? step.id.trim() : undefined,
        stepNo: index + 1,
        name: typeof step.name === 'string' ? step.name : `raw step ${index + 1}`,
        tool: typeof step.tool === 'string' ? step.tool : '',
        mode: 'act' as const,
        requiresApproval: Boolean(step.requiresApproval),
        args: this.asRecord(step.args),
      };
    });
    if (!steps.length) return undefined;
    return {
      targetArtifacts: this.nonEmptyStringArray(record.targetArtifacts),
      taskType: typeof record.taskType === 'string' ? record.taskType : 'raw',
      summary: typeof record.summary === 'string' ? record.summary : 'raw plan',
      assumptions: [],
      risks: [],
      requiredApprovals: [],
      steps,
    };
  }

  private asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  }
}
