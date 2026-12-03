import type { AgentDefinition, AgentInput, AgentOutput, ExecutionEvent } from '@aegis/shared';

// Phase 01 contracts only: no live six-agent workflow or consequential tools are exposed.
export interface OrchestrationRequest {
  input: AgentInput; agents: readonly AgentDefinition[];
  signal: AbortSignal; emit(event: ExecutionEvent): Promise<void>;
}
export interface OrchestrationResult { outputs: Partial<Record<AgentDefinition['name'], AgentOutput>>; callsUsed: number; tokensUsed: number }
export interface AgentOrchestrator { run(request: OrchestrationRequest): Promise<OrchestrationResult> }
export const orchestrationPolicy = Object.freeze({
  maxAgents: 6, maxProviderCalls: 3, maxOutputTokens: 3600,
  maxWallTimeMs: 30000, allowArbitraryCode: false, allowUnrestrictedDatabase: false,
  consequentialActions: 'human-approval-required', externalCommunication: 'human-approval-required',
});
