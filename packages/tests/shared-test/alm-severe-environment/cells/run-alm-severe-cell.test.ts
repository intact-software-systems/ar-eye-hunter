import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    resolveAlmSevereCells
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/alm-severe-cells.ts';
import {
    runAlmSevereCell,
    type RunAlmSevereCellInput
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/run-alm-severe-cell.ts';
import type { AlmSevereConditionName } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { toAlmSevereTestCondition } from '../alm-severe-test-conditions.ts';
import { toPageEvent } from '../run/alm-severe-page-watch-fixture.ts';
import { CountingRelays } from '../run/counting-relays-fixture.ts';

const STARTED_AT = 1_800_000_000_000;
const [CELL] = resolveAlmSevereCells('ws');

interface CellRunInput {
    readonly condition: AlmSevereConditionName;
    /** After the cell's start; absent for a cell none of whose roles arm. */
    readonly armedAfterMs?: number;
    readonly sendsAfterMs?: readonly number[];
    readonly runCell: RunAlmSevereCellInput['runCell'];
}

/** Runs the cell to its end; the times of the answer count from its start. */
async function runCell({ condition, armedAfterMs, sendsAfterMs = [], runCell }: CellRunInput) {
    vi.setSystemTime(STARTED_AT);
    const relays = new CountingRelays(STARTED_AT);
    const armed = Promise.withResolvers<void>();
    if (armedAfterMs !== undefined) {
        setTimeout(armed.resolve, armedAfterMs);
    }
    const running = runAlmSevereCell({
        cell: CELL,
        carrier: 'ws',
        parameters: { condition: toAlmSevereTestCondition(condition), seed: 1 },
        relays,
        timers: createDefaultTimers(),
        armed: armed.promise,
        readEvents: async () =>
            sendsAfterMs.map((ms) => toPageEvent('agent-a', 'rallar.browser.messages.send_started', { atEpochMs: STARTED_AT + ms })).concat(
                toPageEvent('agent-a', 'another.topic', { atEpochMs: STARTED_AT })
            ),
        runCell
    });
    await vi.runAllTimersAsync();
    return { record: await running, changes: relays.changes };
}

function endAfter(ms: number, failedChecks: readonly string[] = []): RunAlmSevereCellInput['runCell'] {
    return async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        return failedChecks;
    };
}

describe('one of the lane\'s cells in a severe-environment run', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('has the condition from the moment every role is armed to its end, and states when against its first send', async () => {
        const { record, changes } = await runCell({
            condition: 'past-the-limit',
            armedAfterMs: 3000,
            sendsAfterMs: [2900, 2800, 3100],
            runCell: endAfter(10_000)
        });

        expect(changes).toEqual([[3000, 'impaired'], [10_000, 'unimpaired']]);
        expect(record).toMatchObject({
            scenarioKey: 'missing-recipient-retry',
            feature: 'receipts',
            carrier: 'ws',
            outcome: { kind: 'passed' },
            durationMs: 10_000,
            network: {
                kind: 'changed',
                changedAtEpochMs: STARTED_AT + 3000,
                changedAfterFirstSendMs: 200,
                restoredAtEpochMs: STARTED_AT + 10_000,
                restoredBy: 'cell-end',
                stalls: [],
                sends: { whileBad: 1, duringStall: 0 },
                relayTraffic: { stream: { offered: { units: 7000 } } }
            }
        });
    });

    it('that fails keeps the lane\'s words for every check', async () => {
        const checks = ['a receiver: no arrival', 'a sender: no receipt'];
        const { record } = await runCell({ condition: 'narrow', armedAfterMs: 0, runCell: endAfter(50, checks) });

        expect(record.outcome).toEqual({ kind: 'failed', reasons: checks });
        expect(record.network).toMatchObject({ changedAfterFirstSendMs: 'no-send' });
    });

    it('whose harness failed is not run, and still states the network it met', async () => {
        const { record, changes } = await runCell({
            condition: 'narrow',
            armedAfterMs: 10,
            runCell: async () => {
                await new Promise((resolve) => setTimeout(resolve, 50));
                throw new Error('the page is gone');
            }
        });

        expect(record).toMatchObject({
            outcome: { kind: 'not-run', reason: 'the harness failed: the page is gone' },
            durationMs: 50,
            network: { kind: 'changed', restoredAtEpochMs: STARTED_AT + 50 }
        });
        expect(changes).toEqual([[10, 'impaired'], [50, 'unimpaired']]);
    });

    it('that failed says so though what it met cannot be read', async () => {
        const running = runAlmSevereCell({
            cell: CELL,
            carrier: 'ws',
            parameters: { condition: toAlmSevereTestCondition('good'), seed: 1 },
            relays: new CountingRelays(STARTED_AT),
            timers: createDefaultTimers(),
            armed: Promise.resolve(),
            readEvents: async () => {
                throw new Error('no journal');
            },
            runCell: async () => ['no receipt']
        });

        await expect(running).rejects.toThrow('no journal, after the cell had failed: no receipt');
    });

    it('seen armed only after its end changes nothing for the cells after it', async () => {
        const { record, changes } = await runCell({ condition: 'narrow', armedAfterMs: 500, runCell: endAfter(100) });

        expect(record.outcome).toMatchObject({ kind: 'not-run' });
        expect(changes).toEqual([]);
    });

    it('has a good network again before its page reloads, though it goes on', async () => {
        const { record, changes } = await runCell({
            condition: 'poor',
            armedAfterMs: 1000,
            runCell: async (pageReloads) => {
                await new Promise((resolve) => setTimeout(resolve, 4000));
                pageReloads();
                await new Promise((resolve) => setTimeout(resolve, 60_000));
                return [];
            }
        });

        expect(changes).toEqual([[1000, 'impaired'], [4000, 'unimpaired']]);
        expect(record).toMatchObject({
            durationMs: 64_000,
            network: { restoredBy: 'page-reload', restoredAtEpochMs: STARTED_AT + 4000 }
        });
    });

    it('meets the stalls the stream\'s bad phase begins with, the one its end cuts short up to there', async () => {
        const { changes } = await runCell({ condition: 'poor', armedAfterMs: 0, runCell: endAfter(120_000) });
        const [firstStallMs] = changes.find(([, state]) => state === 'stalled') ?? [0];
        const cut = await runCell({
            condition: 'poor',
            armedAfterMs: 0,
            sendsAfterMs: [0, firstStallMs - 1, firstStallMs, firstStallMs + 200],
            runCell: endAfter(firstStallMs + 300)
        });

        expect(firstStallMs).toBeGreaterThanOrEqual(7500);
        expect(firstStallMs).toBeLessThanOrEqual(22_500);
        expect(cut.record.network).toMatchObject({
            stalls: [{
                startsAtEpochMs: STARTED_AT + firstStallMs,
                endsAtEpochMs: STARTED_AT + firstStallMs + 300
            }],
            sends: { whileBad: 4, duringStall: 2 }
        });
    });

    it('that outlives the longest bad period, 240 s, says so', async () => {
        const { record, changes } = await runCell({ condition: 'narrow', armedAfterMs: 0, runCell: endAfter(250_000) });

        expect(changes).toEqual([[0, 'impaired'], [240_000, 'unimpaired']]);
        expect(record.network).toMatchObject({ restoredBy: 'longest-bad-period' });
    });

    it('is run on the good condition with a network that never changes', async () => {
        const { record, changes } = await runCell({ condition: 'good', armedAfterMs: 10, runCell: endAfter(100) });

        expect(changes).toEqual([]);
        expect(record).toMatchObject({ outcome: { kind: 'passed' }, network: { kind: 'not-changed' } });
    });

    it.each([[[], 'before every role was seen armed'], [['no room'], 'before every role was seen armed: no room']])(
        'counts as not run when it ends before its roles are armed, whatever its checks say: %j',
        async (failedChecks, reason) => {
            const { record, changes } = await runCell({ condition: 'poor', runCell: endAfter(500, failedChecks) });

            expect(record.outcome).toEqual({ kind: 'not-run', reason: `it ended on the good network, ${reason}` });
            expect(record.durationMs).toBe(500);
            expect(changes).toEqual([]);
        }
    );
});
