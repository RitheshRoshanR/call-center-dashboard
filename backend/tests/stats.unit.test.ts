import { describe, expect, it } from 'vitest';
import { computeRunStats, round1 } from '../src/modules/stats/stats.calculator.js';

const t = (iso: string) => new Date(iso);

describe('computeRunStats (unit)', () => {
  it('returns all zeros for an empty run', () => {
    expect(computeRunStats([], [])).toEqual({
      total_calls: 0,
      answered: 0,
      abandoned: 0,
      in_progress: 0,
      waiting: 0,
      avg_wait_seconds: 0,
      sla_percent: 0,
      agents: { available: 0, on_call: 0, break: 0, offline: 0 },
    });
  });

  it('excludes missing queuedAt from avg_wait_seconds and counts it outside SLA threshold', () => {
    const stats = computeRunStats(
      [
        // Answered in 10s (has queuedAt, passes SLA)
        {
          queuedAt: t('2026-01-15T23:50:00.000Z'),
          answeredAt: t('2026-01-15T23:50:10.000Z'),
          endedAt: t('2026-01-15T23:51:00.000Z'),
          endReason: 'completed',
        },
        // Answered without queuedAt (excluded from avg_wait_seconds, fails SLA)
        {
          queuedAt: null,
          answeredAt: t('2026-01-15T23:50:30.000Z'),
          endedAt: t('2026-01-15T23:51:30.000Z'),
          endReason: 'completed',
        },
      ],
      [],
    );

    expect(stats.total_calls).toBe(2);
    expect(stats.answered).toBe(2);
    expect(stats.avg_wait_seconds).toBe(10);
    expect(stats.sla_percent).toBe(50);
  });

  it('treats exactly 20.000s as passing SLA and 20.001s as failing SLA', () => {
    const stats = computeRunStats(
      [
        {
          queuedAt: t('2026-01-15T23:50:00.000Z'),
          answeredAt: t('2026-01-15T23:50:20.000Z'),
          endedAt: t('2026-01-15T23:51:00.000Z'),
          endReason: 'completed',
        },
        {
          queuedAt: t('2026-01-15T23:51:00.000Z'),
          answeredAt: t('2026-01-15T23:51:20.001Z'),
          endedAt: t('2026-01-15T23:52:00.000Z'),
          endReason: 'completed',
        },
      ],
      [],
    );

    expect(stats.avg_wait_seconds).toBe(20);
    expect(stats.sla_percent).toBe(50);
  });

  it('includes abandoned calls in SLA denominator without polluting avg_wait_seconds', () => {
    const stats = computeRunStats(
      [
        {
          queuedAt: t('2026-01-15T23:50:00.000Z'),
          answeredAt: t('2026-01-15T23:50:05.000Z'),
          endedAt: t('2026-01-15T23:51:00.000Z'),
          endReason: 'completed',
        },
        {
          queuedAt: t('2026-01-15T23:50:10.000Z'),
          answeredAt: null,
          endedAt: t('2026-01-15T23:50:50.000Z'),
          endReason: 'abandoned',
        },
        {
          queuedAt: t('2026-01-15T23:50:20.000Z'),
          answeredAt: t('2026-01-15T23:50:30.000Z'),
          endedAt: null,
          endReason: null,
        },
        {
          queuedAt: t('2026-01-15T23:50:30.000Z'),
          answeredAt: null,
          endedAt: null,
          endReason: null,
        },
      ],
      [
        { status: 'available' },
        { status: 'on_call' },
        { status: 'break' },
        { status: 'offline' },
        { status: null }, // unannounced agent ignored
      ],
    );

    expect(stats).toEqual({
      total_calls: 4,
      answered: 2,
      abandoned: 1,
      in_progress: 1,
      waiting: 1,
      avg_wait_seconds: 7.5,
      sla_percent: round1((100 * 2) / 3),
      agents: { available: 1, on_call: 1, break: 1, offline: 1 },
    });
  });
});
