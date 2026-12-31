import { describe, expect, it } from 'vitest';

import { computeSharedStart, type WorkflowJobState } from '../../../../tests/playwright/fifty-players/compute-shared-start.ts';

const PLAN: WorkflowJobState = { name: 'Plan the machines', status: 'completed', started_at: '2026-12-31T07:00:00Z' };

function machine(number: number, status: string, startedAt: string): WorkflowJobState {
    return { name: `Rehearse on machine ${number}`, status, started_at: startedAt };
}

describe('computeSharedStart', () => {
    it('gives no start while a machine waits for a runner', () => {
        const jobs = [PLAN, machine(1, 'in_progress', '2026-12-31T07:01:00Z'), machine(2, 'queued', '2026-12-31T07:00:30Z')];
        expect(computeSharedStart(jobs, 2)).toBeUndefined();
    });

    it('gives no start while GitHub does not list every machine', () => {
        expect(computeSharedStart([PLAN, machine(1, 'in_progress', '2026-12-31T07:01:00Z')], 2)).toBeUndefined();
    });

    it('starts twelve minutes after the last machine got its runner, also when another one has ended', () => {
        const jobs = [
            PLAN,
            machine(2, 'in_progress', '2026-12-31T07:40:00Z'),
            machine(1, 'completed', '2026-12-31T07:01:00Z'),
            { name: 'Play live on machine ${{ matrix.machine }}', status: 'completed', started_at: '2026-12-31T09:00:00Z' }
        ];
        expect(computeSharedStart(jobs, 2)).toBe(Date.parse('2026-12-31T07:52:00Z'));
    });
});
