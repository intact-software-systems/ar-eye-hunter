import { expect, it } from 'vitest';
import { eventRecoveryPriority } from '@shared/api/room-events/event-recovery-priority.ts';

it('gives present replacements and deputies successive head starts and skips empty tiers', () => {
    const loss = { absentSince: 1_000, graceMs: 100, tierWindowMs: 50, nextTierAt: null, opened: null };
    const present = { replacement: true, deputy: true };
    expect(eventRecoveryPriority(loss, present, 1_099)).toEqual({ opened: null, nextTierAt: 1_100 });
    expect(eventRecoveryPriority(loss, present, 1_100)).toEqual({ opened: 'replacement', nextTierAt: 1_150 });
    expect(eventRecoveryPriority(loss, present, 1_165)).toEqual({ opened: 'deputy', nextTierAt: 1_200 });
    expect(eventRecoveryPriority(loss, present, 1_201)).toEqual({ opened: 'staff', nextTierAt: null });
    const skipped = eventRecoveryPriority(loss, { replacement: false, deputy: true }, 1_100);
    expect(skipped).toEqual({ opened: 'deputy', nextTierAt: 1_150 });
    expect(eventRecoveryPriority({ ...loss, ...skipped }, present, 1_101)).toEqual(skipped);
    expect(eventRecoveryPriority({ ...loss, ...skipped }, { replacement: true, deputy: false }, 1_105))
        .toEqual({ opened: 'staff', nextTierAt: null });
});
