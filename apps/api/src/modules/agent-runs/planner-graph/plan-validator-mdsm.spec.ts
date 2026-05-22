import assert from 'node:assert/strict';
import type { AgentContextV2 } from '../agent-context-builder.service';
import type { AgentPlanSpec } from '../agent-planner.service';
import { PlanValidatorService } from './plan-validator.service';
import type { RouteDecision } from './planner-graph.state';
import { mdsmToolBundles } from './tool-bundles/mdsm.tool-bundle';

function plan(steps: Array<{ tool: string; args?: Record<string, unknown>; requiresApproval?: boolean }>): AgentPlanSpec {
  return {
    taskType: 'story_material_development',
    summary: 'mdsm validator test',
    assumptions: [],
    risks: [],
    requiredApprovals: [],
    steps: steps.map((step, index) => ({
      stepNo: index + 1,
      name: step.tool,
      tool: step.tool,
      mode: 'act' as const,
      requiresApproval: step.requiresApproval ?? false,
      args: step.args ?? {},
    })),
  };
}

const storyMaterialRoute: RouteDecision = {
  domain: 'story_material',
  intent: 'story_material_development',
  confidence: 0.9,
  reasons: ['test'],
  needsApproval: true,
  needsPersistence: true,
};

const microbeatsRoute: RouteDecision = {
  domain: 'story_material',
  intent: 'chapter_microbeats',
  confidence: 0.9,
  reasons: ['test'],
  needsApproval: true,
  needsPersistence: true,
};

const context = {
  session: { selectedDeconstructionNoteId: '11111111-1111-4111-8111-111111111111' },
} as AgentContextV2;

const validator = new PlanValidatorService();

assert.throws(
  () => validator.validate({
    route: storyMaterialRoute,
    context,
    plan: plan([
      {
        tool: 'generate_story_material_preview',
        args: {
          deconstructionNotes: [{ title: 'Inline note', noteType: 'plot_unit', content: '{{context.session.selectedText}}' }],
          targetCount: 1,
          materialTypes: ['plot_unit'],
        },
      },
      { tool: 'validate_story_material', args: { preview: '{{steps.1.output}}' } },
      { tool: 'persist_story_material', args: { validation: '{{steps.2.output}}' }, requiresApproval: true },
    ]),
  }),
  /inline deconstructionNotes/,
);

assert.throws(
  () => validator.validate({
    route: storyMaterialRoute,
    context,
    plan: plan([
      { tool: 'generate_story_material_preview', args: { deconstructionNoteIds: ['note-1'], targetCount: 1, materialTypes: ['plot_unit'] } },
      { tool: 'validate_story_material', args: { preview: '{{steps.1.output}}' } },
      { tool: 'persist_story_material', args: { validation: '{{steps.2.output}}' }, requiresApproval: true },
    ]),
  }),
  /selectedDeconstructionNoteId.*persist_deconstruction_note.*UUID/,
);

assert.throws(
  () => validator.validate({
    route: storyMaterialRoute,
    context,
    plan: plan([
      { tool: 'generate_deconstruction_note_preview', args: { sourceText: '{{context.session.selectedText}}' } },
      { tool: 'validate_deconstruction_note', args: { preview: '{{steps.1.output}}' } },
      { tool: 'persist_deconstruction_note', args: { validation: '{{steps.2.output}}' }, requiresApproval: true },
      { tool: 'generate_story_material_preview', args: { deconstructionNoteIds: ['{{steps.persist_deconstruction_note.output.notes.0.id}}'], targetCount: 1, materialTypes: ['plot_unit'] } },
      { tool: 'validate_story_material', args: { preview: '{{steps.4.output}}' } },
      { tool: 'persist_story_material', args: { validation: '{{steps.5.output}}' }, requiresApproval: true },
    ]),
  }),
  /deconstructionNoteIds entry/,
);

assert.doesNotThrow(
  () => validator.validate({
    route: storyMaterialRoute,
    context,
    plan: plan([
      { tool: 'generate_story_material_preview', args: { deconstructionNoteIds: ['{{context.session.selectedDeconstructionNoteId}}'], targetCount: 1, materialTypes: ['plot_unit'] } },
      { tool: 'validate_story_material', args: { preview: '{{steps.1.output}}' } },
      { tool: 'persist_story_material', args: { validation: '{{steps.2.output}}' }, requiresApproval: true },
    ]),
  }),
);

assert.doesNotThrow(
  () => validator.validateRaw({
    route: storyMaterialRoute,
    context,
    data: {
      taskType: 'story_material_development',
      summary: 'raw mdsm plan with stable step id references',
      steps: [
        {
          id: 'generate_plot_unit_story_material_preview',
          tool: 'generate_story_material_preview',
          args: {
            deconstructionNoteIds: ['{{context.session.selectedDeconstructionNoteId}}'],
            targetCount: 1,
            materialTypes: ['plot_unit'],
          },
        },
        {
          id: 'validate_plot_unit_story_material',
          tool: 'validate_story_material',
          args: { preview: '{{steps.generate_plot_unit_story_material_preview.output}}' },
        },
        {
          id: 'persist_validated_story_material',
          tool: 'persist_story_material',
          requiresApproval: true,
          args: {
            validation: '{{steps.validate_plot_unit_story_material.output}}',
            preview: '{{steps.generate_plot_unit_story_material_preview.output}}',
          },
        },
      ],
    },
  }),
);

assert.doesNotThrow(
  () => validator.validate({
    route: storyMaterialRoute,
    plan: plan([
      { tool: 'generate_deconstruction_note_preview', args: { sourceText: '{{context.session.selectedText}}' } },
      { tool: 'validate_deconstruction_note', args: { preview: '{{steps.1.output}}' } },
      { tool: 'persist_deconstruction_note', args: { preview: '{{steps.1.output}}', validation: '{{steps.2.output}}' }, requiresApproval: true },
      { tool: 'generate_story_material_preview', args: { deconstructionNoteIds: ['{{steps.persist_deconstruction_note.output.persistedNotes.0.id}}'], targetCount: 1, materialTypes: ['plot_unit'] } },
      { tool: 'validate_story_material', args: { preview: '{{steps.4.output}}' } },
      { tool: 'persist_story_material', args: { validation: '{{steps.5.output}}' }, requiresApproval: true },
    ]),
  }),
);

assert.doesNotThrow(
  () => validator.validate({
    route: storyMaterialRoute,
    plan: plan([
      { tool: 'read_source_document', args: { attachment: '{{context.attachments.0}}' } },
      { tool: 'generate_deconstruction_note_preview', args: { sourceDocument: '{{steps.1.output}}' } },
      { tool: 'validate_deconstruction_note', args: { preview: '{{steps.2.output}}' } },
      { tool: 'persist_deconstruction_note', args: { preview: '{{steps.2.output}}', validation: '{{steps.3.output}}' }, requiresApproval: true },
      { tool: 'generate_story_material_preview', args: { deconstructionNoteIds: ['{{steps.persist_deconstruction_note.output.persistedNotes.0.id}}'], targetCount: 1, materialTypes: ['plot_unit'] } },
      { tool: 'validate_story_material', args: { preview: '{{steps.5.output}}' } },
      { tool: 'persist_story_material', args: { validation: '{{steps.6.output}}' }, requiresApproval: true },
    ]),
  }),
);

assert.throws(
  () => validator.validate({
    route: microbeatsRoute,
    plan: {
      ...plan([
        { tool: 'generate_chapter_microbeat_preview' },
        { tool: 'persist_chapter_microbeats', requiresApproval: true },
      ]),
      taskType: 'chapter_microbeats',
    },
  }),
  /validate_chapter_microbeats/,
);

assert.doesNotThrow(
  () => validator.validate({
    route: microbeatsRoute,
    plan: {
      ...plan([
        { tool: 'resolve_chapter' },
        { tool: 'collect_chapter_context' },
        { tool: 'generate_chapter_microbeat_preview' },
        { tool: 'validate_chapter_microbeats', args: { preview: '{{steps.3.output}}' } },
        { tool: 'persist_chapter_microbeats', args: { validation: '{{steps.4.output}}' }, requiresApproval: true },
      ]),
      taskType: 'chapter_microbeats',
    },
  }),
);

const microbeatBundle = mdsmToolBundles.find((bundle) => bundle.name === 'mdsm.chapter_microbeats');
assert.ok(microbeatBundle);
assert.match(microbeatBundle.plannerGuidance.join('\n'), /collect_chapter_context\.output\.chapter\.craftBrief/);
assert.match(microbeatBundle.plannerGuidance.join('\n'), /select_story_materials/);

const storyMaterialBundle = mdsmToolBundles.find((bundle) => bundle.name === 'mdsm.story_material');
assert.ok(storyMaterialBundle);
assert.match(storyMaterialBundle.plannerGuidance.join('\n'), /read_source_document/);
assert.match(storyMaterialBundle.plannerGuidance.join('\n'), /sourceDocument/);

console.log('plan validator mdsm: ok');
