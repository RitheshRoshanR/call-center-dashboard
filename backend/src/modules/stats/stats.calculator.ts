import type { AgentStatsRow, CallStatsRow, RunStats } from './types.js';

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Pure, deterministic statistics calculator matching the assignment contract.
 * Used for unit verification and parity checks against SQL aggregations.
 */
export function computeRunStats(
  calls: readonly CallStatsRow[],
  agents: readonly AgentStatsRow[],
  slaTargetSeconds = 20,
): RunStats {
  const slaTargetMs = slaTargetSeconds * 1000;

  let totalCalls = 0;
  let answered = 0;
  let abandoned = 0;
  let inProgress = 0;
  let waiting = 0;
  let timedAnswered = 0;
  let totalWaitSeconds = 0;
  let slaMet = 0;

  for (const call of calls) {
    totalCalls++;

    const isAnswered = call.answeredAt !== null;
    const isEnded = call.endedAt !== null;

    if (isAnswered) {
      answered++;
      if (!isEnded) {
        inProgress++;
      }

      if (call.queuedAt !== null && call.answeredAt !== null) {
        const waitMs = call.answeredAt.getTime() - call.queuedAt.getTime();
        timedAnswered++;
        totalWaitSeconds += waitMs / 1000;
        if (waitMs <= slaTargetMs) {
          slaMet++;
        }
      }
    } else if (isEnded) {
      if (call.endReason === 'abandoned') {
        abandoned++;
      }
    } else {
      waiting++;
    }
  }

  const offered = answered + abandoned;
  const avgWaitSeconds = timedAnswered > 0 ? round1(totalWaitSeconds / timedAnswered) : 0;
  const slaPercent = offered > 0 ? round1((100 * slaMet) / offered) : 0;

  const agentCounts = {
    available: 0,
    on_call: 0,
    break: 0,
    offline: 0,
  };

  for (const agent of agents) {
    if (
      agent.status === 'available' ||
      agent.status === 'on_call' ||
      agent.status === 'break' ||
      agent.status === 'offline'
    ) {
      agentCounts[agent.status]++;
    }
  }

  return {
    total_calls: totalCalls,
    answered,
    abandoned,
    in_progress: inProgress,
    waiting,
    avg_wait_seconds: avgWaitSeconds,
    sla_percent: slaPercent,
    agents: agentCounts,
  };
}
