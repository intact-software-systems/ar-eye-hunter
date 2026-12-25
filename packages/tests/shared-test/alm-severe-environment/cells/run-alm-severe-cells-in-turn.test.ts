import { expect, it } from 'vitest';

import type { AlmSevereCellRecord } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/alm-severe-cell-record.ts';
import type { AlmSevereCell } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/alm-severe-cells.ts';
import { runAlmSevereCellsInTurn } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/run-alm-severe-cells-in-turn.ts';

import { toFailedCheckTexts } from '../../../../../tests/playwright/rallar-black-box/alm-severe-environment/to-failed-check-texts.ts';

/** Runs the four cells of the fallback carrier, each as long as stated; `fault` breaks the harness instead. */
async function runInTurn(lengthsMs: readonly (number | 'fault')[]) {
    let nowMs = 0;
    const started: string[] = [];
    const recorded: (readonly AlmSevereCellRecord[])[] = [];
    await runAlmSevereCellsInTurn({
        carrier: 'rtc-with-ws-fallback',
        timers: { nowMs: () => nowMs },
        runCell: async (cell: AlmSevereCell) => {
            const length = lengthsMs[started.length];
            started.push(cell.scenarioKey);
            if (length === 'fault') {
                throw new Error('no page');
            }
            nowMs += length;
            return {
                scenarioKey: cell.scenarioKey,
                feature: cell.feature,
                laneFamily: cell.laneFamily,
                carrier: 'rtc-with-ws-fallback',
                outcome: { kind: 'passed' },
                durationMs: length,
                network: { kind: 'not-changed' }
            };
        },
        recordCells: async (cells) => {
            recorded.push(cells);
        }
    });
    return { started, outcomes: recorded.map((cells) => cells.map(({ outcome }) => outcome)) };
}

const PASSED = { kind: 'passed' };
const TO_RUN = { kind: 'not-run', reason: 'the run ended before it' };

it('records every cell after each, those still to run as not run', async () => {
    const { outcomes } = await runInTurn([1, 1, 1, 1]);

    expect(outcomes).toEqual([
        [PASSED, TO_RUN, TO_RUN, TO_RUN],
        [PASSED, PASSED, TO_RUN, TO_RUN],
        [PASSED, PASSED, PASSED, TO_RUN],
        [PASSED, PASSED, PASSED, PASSED]
    ]);
});

it('goes on after a fault of the harness, which is not the cell\'s failure', async () => {
    const { outcomes } = await runInTurn([1, 'fault', 1, 1]);

    expect(outcomes.at(-1)).toEqual([
        PASSED,
        { kind: 'not-run', reason: 'the harness failed: no page' },
        PASSED,
        PASSED
    ]);
});

it('starts a cell up to 4 minutes after the first, and none later', async () => {
    const { started, outcomes } = await runInTurn([120_000, 120_000, 1, 1]);

    expect(started).toHaveLength(3);
    expect(outcomes.at(-1)?.[3]).toEqual({ kind: 'not-run', reason: 'the cells before it took more than 240 s' });
});

it('keeps a claim that does not hold in the lane\'s words, and none that holds', () => {
    expect(toFailedCheckTexts({ claim: 'the sender passed', actual: true, expected: true })).toEqual([]);
    expect(toFailedCheckTexts({ claim: 'the sender: no receipt', actual: false, expected: true })).toEqual(['the sender: no receipt']);
    expect(toFailedCheckTexts({ claim: 'documents replaced', actual: 2, expected: 1 })).toEqual(['documents replaced: 2, not 1']);
    expect(toFailedCheckTexts({ claim: 'identity', actual: ['a', 'b'], expected: [] })).toEqual(['identity: a', 'identity: b']);
    expect(toFailedCheckTexts({ claim: 'identity', actual: [], expected: [] })).toEqual([]);
});
