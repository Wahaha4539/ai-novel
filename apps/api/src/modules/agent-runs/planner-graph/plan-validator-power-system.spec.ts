import assert from 'node:assert/strict';
import type { AgentPlanSpec } from '../agent-planner.service';
import { PlanValidatorService } from './plan-validator.service';
import type { RouteDecision } from './planner-graph.state';

function plan(steps: Array<{ tool: string; args?: Record<string, unknown>; requiresApproval?: boolean }>): AgentPlanSpec {
  return {
    taskType: 'power_system_design',
    summary: 'power system validator test',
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
  intent: 'power_system_design',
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
    { tool: 'generate_power_system_preview' },
    { tool: 'validate_power_system_preview' },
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
      { tool: 'validate_power_system_preview' },
    ]),
  }),
  /without generate_power_system_preview/,
);

assert.throws(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'generate_power_system_preview' },
      { tool: 'validate_story_bible' },
      { tool: 'persist_story_bible', requiresApproval: true },
    ]),
  }),
  /without validate_power_system_preview/,
);

assert.throws(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'generate_power_system_preview' },
      { tool: 'validate_power_system_preview' },
      { tool: 'persist_story_bible', requiresApproval: true },
    ]),
  }),
  /without validate_story_bible/,
);

assert.throws(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'generate_power_system_preview' },
      { tool: 'validate_power_system_preview' },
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
      { tool: 'generate_power_system_preview' },
      { tool: 'write_chapter', requiresApproval: true },
      { tool: 'validate_power_system_preview' },
    ]),
  }),
  /power_system_design route tools: write_chapter/,
);

assert.throws(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'generate_power_system_preview' },
      { tool: 'validate_power_system_preview' },
      { tool: 'persist_outline', requiresApproval: true },
    ]),
  }),
  /power_system_design route tools: persist_outline/,
);

assert.throws(
  () => validator.validate({
    route,
    plan: plan([
      { tool: 'generate_power_system_preview' },
      { tool: 'validate_story_bible' },
      { tool: 'validate_power_system_preview' },
      { tool: 'persist_story_bible', requiresApproval: true },
    ]),
  }),
  /validate_story_bible runs before validate_power_system_preview/,
);

assert.doesNotThrow(
  () => validator.validate({
    route,
    plan: plan(validSteps()),
  }),
);

console.log('plan validator power system: ok');
