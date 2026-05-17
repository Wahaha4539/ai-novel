import assert from 'node:assert/strict';
import type { AgentPlanSpec } from '../agent-planner.service';
import { PlanValidatorService } from './plan-validator.service';

function plan(steps: Array<{ tool: string; args?: Record<string, unknown>; requiresApproval?: boolean }>): AgentPlanSpec {
  return {
    taskType: 'outline_design',
    summary: 'platform validator test',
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

const validator = new PlanValidatorService();

assert.throws(
  () => validator.validate({
    plan: plan([
      { tool: 'inspect_project_context' },
      { tool: 'generate_volume_outline_preview', args: { platformPlanningProfileKey: 'not_a_profile' } },
    ]),
  }),
  /invalid platformPlanningProfileKey/,
);

assert.doesNotThrow(
  () => validator.validate({
    plan: plan([
      { tool: 'inspect_project_context' },
      { tool: 'generate_volume_outline_preview', args: { platformPlanningProfileKey: 'fanqie_like' } },
      { tool: 'generate_story_units_preview', args: { platformPlanningProfileKey: 'fanqie_like' } },
      { tool: 'persist_story_units', requiresApproval: true, args: { preview: '{{steps.3.output}}' } },
    ]),
  }),
);

assert.throws(
  () => validator.validate({
    plan: plan([
      { tool: 'inspect_project_context' },
      { tool: 'generate_volume_outline_preview', args: { platformPlanningProfileKey: 'fanqie_like' } },
      { tool: 'generate_story_units_preview', args: { platformPlanningProfileKey: 'qidian_like' } },
      { tool: 'persist_outline', requiresApproval: true, args: { preview: '{{steps.3.output}}' } },
    ]),
  }),
  /conflicting platformPlanningProfileKey values/,
);

assert.doesNotThrow(
  () => validator.validate({
    plan: plan([
      { tool: 'generate_volume_outline_preview', args: { platformPlanningProfileKey: 'fanqie_like' } },
      { tool: 'generate_volume_outline_preview', args: { platformPlanningProfileKey: 'qidian_like' } },
    ]),
  }),
);

console.log('plan validator platform profile: ok');
