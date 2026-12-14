import { describe, expect, it } from 'vitest';
import { formatWaitSeconds } from '../src/utils/formatters';

describe('formatWaitSeconds', () => {
  it('formats sub-minute waits to 1 decimal and rounds minute rollovers without 60s', () => {
    expect(formatWaitSeconds(null)).toBe('—');
    expect(formatWaitSeconds(19.4)).toBe('19.4s');
    expect(formatWaitSeconds(179.6)).toBe('3m 00s');
    expect(formatWaitSeconds(213.2)).toBe('3m 33s');
  });
});
