import type {
  AgentObservationArtifactContent,
  AgentObservationPayload,
  AgentRun,
  ReplanClarificationChoice,
  ReplanPatchPayload,
} from '../../hooks/useAgentRun';
import { asRecord } from './AgentSharedWidgets';

export interface LatestObservationView {
  observation?: AgentObservationPayload;
  replanPatch?: ReplanPatchPayload;
  createdAt?: string;
}

export interface PendingAgentClarification {
  question: string;
  choices: ReplanClarificationChoice[];
  isPlannerClarification: boolean;
  sourceTool?: string;
  errorCode?: string;
  createdAt?: string;
}

export function extractLatestObservation(run: AgentRun | null): LatestObservationView | undefined {
  const artifact = [...(run?.artifacts ?? [])].reverse().find((item) => item.artifactType === 'agent_observation');
  const artifactContent = asRecord(artifact?.content) as AgentObservationArtifactContent | undefined;
  if (artifactContent?.observation || artifactContent?.replanPatch) return { ...artifactContent, createdAt: artifact?.createdAt };

  const output = asRecord(run?.output);
  if (!output?.latestObservation && !output?.replanPatch) return undefined;
  return {
    observation: output.latestObservation as AgentObservationPayload | undefined,
    replanPatch: output.replanPatch as ReplanPatchPayload | undefined,
  };
}

export function extractLatestClarificationRequest(run: AgentRun | null): LatestObservationView | undefined {
  const artifact = [...(run?.artifacts ?? [])].reverse().find((item) => item.artifactType === 'agent_clarification_request');
  const artifactContent = asRecord(artifact?.content) as AgentObservationArtifactContent | undefined;
  if (artifactContent?.replanPatch) return { ...artifactContent, createdAt: artifact?.createdAt };
  return undefined;
}

export function isPlannerClarification(latest?: LatestObservationView) {
  const observation = latest?.observation;
  return observation?.tool === 'agent_planner.route' || observation?.error?.code === 'PLANNER_NEEDS_CLARIFICATION';
}

export function extractPendingClarification(run: AgentRun | null): PendingAgentClarification | undefined {
  if (run?.status !== 'waiting_review') return undefined;
  const latest = extractLatestClarificationRequest(run) ?? extractLatestObservation(run);
  const patch = latest?.replanPatch;
  if (patch?.action !== 'ask_user') return undefined;

  const question = patch.questionForUser?.trim() || '我需要先确认一个边界，然后再继续生成计划。';
  const choices = Array.isArray(patch.choices) ? patch.choices : [];
  return {
    question,
    choices,
    isPlannerClarification: isPlannerClarification(latest),
    sourceTool: latest?.observation?.tool,
    errorCode: latest?.observation?.error?.code,
    createdAt: latest?.createdAt,
  };
}
