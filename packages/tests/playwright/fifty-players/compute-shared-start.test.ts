import { describe, expect, it } from 'vitest';

import { computeSharedStart, type WorkflowJobState } from '../../../../tests/playwright/fifty-players/compute-shared-start.ts';

const PLAN: WorkflowJobState = { name: 'Plan the machines', status: 'completed', started_at: '2026-12-31T07:00:00Z' };
const FIRST = machine(1, 'in_progress', '2026-12-31T07:01:00Z');
const NOW = Date.parse('2026-12-31T07:45:00Z');

function machine(number: number, status: string, startedAt: string): WorkflowJobState {
    return { name: `Rehearse on machine ${number}`, status, started_at: startedAt };
}

describe('computeSharedStart', () => {
    it('waits while a machine has no runner', () => {
        const jobs = [PLAN, FIRST, machine(2, 'queued', '2026-12-31T07:00:30Z')];
        expect(computeSharedStart(jobs, 2, NOW)).toEqual({ kind: 'wait' });
    });

    it('waits while GitHub does not list every machine, or gives no answer', () => {
        expect(computeSharedStart([PLAN, FIRST], 2, NOW)).toEqual({ kind: 'wait' });
        expect(computeSharedStart([], 2, NOW)).toEqual({ kind: 'wait' });
    });

    it('starts twelve minutes after the last machine got its runner, also when another one has ended', () => {
        const jobs = [
            PLAN,
            machine(2, 'in_progress', '2026-12-31T07:40:00Z'),
            machine(1, 'completed', '2026-12-31T07:01:00Z'),
            { name: 'Play live on machine ${{ matrix.machine }}', status: 'completed', started_at: '2026-12-31T09:00:00Z' }
        ];
        expect(computeSharedStart(jobs, 2, NOW)).toEqual({ kind: 'start', startAtEpochMs: Date.parse('2026-12-31T07:52:00Z') });
    });

    it('stops waiting for a machine that can no longer come within an hour of the first', () => {
        const jobs = [FIRST, machine(2, 'queued', '2026-12-31T07:00:30Z')];
        expect(computeSharedStart(jobs, 2, Date.parse('2026-12-31T08:03:00Z'))).toEqual({ kind: 'wait' });
        expect(computeSharedStart(jobs, 2, Date.parse('2026-12-31T08:06:01Z'))).toEqual({ kind: 'too-late' });
    });

    it('gives a last machine the same answer as the ones that stopped waiting for it', () => {
        const now = Date.parse('2026-12-31T08:10:00Z');
        expect(computeSharedStart([FIRST, machine(2, 'in_progress', '2026-12-31T08:01:01Z')], 2, now)).toEqual({ kind: 'too-late' });
        expect(computeSharedStart([FIRST, machine(2, 'in_progress', '2026-12-31T08:01:00Z')], 2, now).kind).toBe('start');
    });
});
