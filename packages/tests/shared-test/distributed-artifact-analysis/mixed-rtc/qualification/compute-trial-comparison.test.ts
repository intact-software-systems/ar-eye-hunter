import { expect, it } from 'vitest';

import {
    computeTrialComparison,
    type TrialEvidence
} from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/compute-trial-comparison.ts';

const planned = [2, 10, 30, 30, 30, 50, 100];
const attempts: TrialEvidence[] = planned.map((total, index) => {
    const p95 = index * 10;
    const phase = { measured: total, median: 0, p95, max: p95 + 5 };
    return {
        planned: total,
        runId: String(index + 1),
        elapsedMs: 200 + index,
        startupMs: index,
        passed: true,
        stopReason: undefined,
        timing: { connectionMs: phase, layoutMs: { ...phase, p95: 0 }, deliveryMs: { ...phase, p95: 1, max: 1 } }
    };
});

it('requires all authorized cohorts in order even after three successful repeats', () => {
    for (const prefix of [5, 6]) {
        const partial = attempts.slice(0, prefix);
        expect(computeTrialComparison(partial, planned).passed).toBe(false);
        expect(computeTrialComparison(partial, planned.slice(0, prefix)).passed).toBe(true);
    }
    expect(computeTrialComparison(attempts.toReversed(), planned).passed).toBe(false);
    expect(computeTrialComparison(attempts, planned.slice(0, 6)).passed).toBe(false);
    expect(computeTrialComparison(attempts, planned)).toMatchObject({ planned, passed: true });
});

it.each([undefined, '', '1', '3'])('rejects missing or reused run ID %s', (runId) => {
    const copied = attempts.with(3, { ...attempts[3], runId });
    expect(computeTrialComparison(copied, planned)).toMatchObject({ passed: false, repeatability: { passed: 2 } });
});

it('summarizes per-run p95s and startup times for successful repeats only, including zero measurements', () => {
    expect(computeTrialComparison(attempts, planned).repeatability).toMatchObject({
        startupMs: { measured: 3, median: 3, max: 4 },
        connectionP95Ms: { measured: 3, median: 30, max: 40 },
        layoutP95Ms: { measured: 3, median: 0, max: 0 },
        deliveryP95Ms: { measured: 3, median: 1, max: 1 }
    });
});

it('retains failed attempts without inferring readiness from incomplete or missing timings', () => {
    const trial = attempts[3];
    const phase = { measured: 0, median: null, p95: null, max: null };
    for (const timing of [undefined, { connectionMs: phase, layoutMs: phase, deliveryMs: phase }]) {
        const failed: TrialEvidence = { ...trial, passed: false, stopReason: 'workflow', evidenceStopReason: 'controller', timing };
        const comparison = computeTrialComparison([...attempts.slice(0, 3), failed], planned);
        expect(comparison).toMatchObject({ passed: false, repeatability: { attempted: 2, passed: 1, connectionP95Ms: { measured: 1 } } });
        expect(comparison.attempts.at(-1)).toMatchObject({ ...failed, failure: 'controller' });
    }
});

it('reports observed layout skew separately from a generic delivery failure', () => {
    const delivery = { passed: false, sent: 100, received: 88, sendLayouts: { status: 'skew', groups: [], missing: 0 } } as const;
    const failed: TrialEvidence = { ...attempts[2], passed: false, stopReason: 'delivery', delivery };
    const report = computeTrialComparison([...attempts.slice(0, 2), failed], planned);
    expect(report.attempts.at(-1)).toMatchObject({ failure: 'layout-skew', delivery });
});
