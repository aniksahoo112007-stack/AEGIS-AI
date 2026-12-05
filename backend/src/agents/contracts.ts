import type { AgentDefinition, AgentInput, AgentOutput, ExecutionEvent } from '@aegis/shared';

// Legacy provider-neutral interfaces. Phase 04's concrete bounded graph and durable
// admission/decision ledger live in repositories/workflows.ts and agents/tools.ts.
export interface OrchestrationRequest {
  input: AgentInput; agents: readonly AgentDefinition[];
  signal: AbortSignal; emit(event: ExecutionEvent): Promise<void>;
}
export interface OrchestrationResult { outputs: Partial<Record<AgentDefinition['name'], AgentOutput>>; callsUsed: number; tokensUsed: number }
export interface AgentOrchestrator { run(request: OrchestrationRequest): Promise<OrchestrationResult> }
export const orchestrationPolicy = Object.freeze({
  maxAgents: 6, maxProviderCalls: 3, maxOutputTokens: 3600,
  maxWallTimeMs: 30000, allowArbitraryCode: false, allowUnrestrictedDatabase: false,
  consequentialActions: 'not-exposed', externalCommunication: 'not-exposed',
});
