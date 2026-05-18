import assert from 'node:assert/strict';
import type { AgentPlanSpec } from '../agent-planner.service';
import { PlanValidatorService } from './plan-validator.service';
import type { RouteDecision } from './planner-graph.state';

function plan(steps: Array<{ tool: string; args?: Record<string, unknown>; requiresApproval?: boolean }>): AgentPlanSpec {
  return {
    taskType: 'prop_system_design',
    summary: 'prop system validator test',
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

const route: RouteDecision = {
  domain: 'worldbuilding',
  intent: 'prop_system_design',
  confidence: 0.9,
  reasons: ['test'],
  needsApproval: true,
  needsPersistence: true,
};

const validator = new PlanValidatorService();

function validSteps() {
  return [
    { tool: 'inspect_project_context' },
    { tool: 'collect_task_context' },
    { tool: 'generate_prop_system_preview' },
    { tool: 'validate_prop_system_preview' },
    { tool: 'validate_story_bible' },
    { tool: 'persist_story_bible', requiresApproval: true },
  ];
}

assert.throws(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'inspect_project_context' },
      { tool: 'collect_task_context' },
      { tool: 'validate_prop_system_preview' },
    ]),
  }),
  /without generate_prop_system_preview/,
);

assert.throws(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'generate_prop_system_preview' },
      { tool: 'validate_story_bible' },
      { tool: 'persist_story_bible', requiresApproval: true },
    ]),
  }),
  /without validate_prop_system_preview/,
);

assert.throws(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'generate_prop_system_preview' },
      { tool: 'validate_prop_system_preview' },
      { tool: 'persist_story_bible', requiresApproval: true },
    ]),
  }),
  /without validate_story_bible/,
);

assert.throws(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'generate_prop_system_preview' },
      { tool: 'validate_prop_system_preview' },
      { tool: 'validate_story_bible' },
      { tool: 'persist_story_bible', requiresApproval: false },
    ]),
  }),
  /approval|requiresApproval=true/,
);

assert.throws(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'generate_prop_system_preview' },
      { tool: 'write_chapter', requiresApproval: true },
      { tool: 'validate_prop_system_preview' },
    ]),
  }),
  /prop_system_design route tools: write_chapter/,
);

assert.throws(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'generate_prop_system_preview' },
      { tool: 'validate_prop_system_preview' },
      { tool: 'persist_outline', requiresApproval: true },
    ]),
  }),
  /prop_system_design route tools: persist_outline/,
);

assert.throws(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'generate_prop_system_preview' },
      { tool: 'validate_story_bible' },
      { tool: 'validate_prop_system_preview' },
      { tool: 'persist_story_bible', requiresApproval: true },
    ]),
  }),
  /validate_story_bible runs before validate_prop_system_preview/,
);

assert.throws(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'inspect_project_context' },
      { tool: 'collect_task_context' },
      { tool: 'generate_prop_system_preview', args: { scope: 'book', targetTotalCount: 60, maxStoryBibleCandidates: 35 } },
      { tool: 'validate_prop_system_preview' },
      { tool: 'validate_story_bible' },
      { tool: 'persist_story_bible', requiresApproval: true },
    ]),
  }),
  /book scope targetTotalCount=60/,
);

assert.throws(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'inspect_project_context' },
      { tool: 'collect_task_context' },
      { tool: 'generate_prop_system_preview', args: { scope: 'book', targetTotalCount: 40, maxStoryBibleCandidates: 35 } },
      { tool: 'validate_prop_system_preview' },
      { tool: 'validate_story_bible' },
      { tool: 'persist_story_bible', requiresApproval: true },
    ]),
  }),
  /book scope maxStoryBibleCandidates=35/,
);

assert.doesNotThrow(
  () => validator.validate({
    route,
    plan: plan(validSteps()),
  }),
);

assert.doesNotThrow(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'inspect_project_context' },
      { tool: 'collect_task_context' },
      { tool: 'generate_prop_system_preview', args: { scope: 'book', targetTotalCount: 40, maxStoryBibleCandidates: 20 } },
      { tool: 'validate_prop_system_preview' },
      { tool: 'validate_story_bible' },
      { tool: 'persist_story_bible', requiresApproval: true },
    ]),
  }),
);

console.log('plan validator prop system: ok');
