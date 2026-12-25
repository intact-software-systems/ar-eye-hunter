import { toError } from '@shared/resilience/to-error.ts';

import type { AlmConformanceCarrier } from '../../alm-conformance-carriers.ts';
import type { AlmSeverePageEvent } from '../record/decode-alm-severe-page-events.ts';
import { ALM_SEVERE_SEND_STARTED_TOPIC } from '../run/alm-severe-page-watch.ts';
import { AlmSevereCellImpairment } from './alm-severe-cell-impairment.ts';
import {
    toHarnessFailedReason,
    type AlmSevereCellOutcome,
    type AlmSevereCellRecord
} from './alm-severe-cell-record.ts';
import type { AlmSevereCell } from './alm-severe-cells.ts';

export interface RunAlmSevereCellInput extends AlmSevereCellImpairment.Input {
    readonly cell: AlmSevereCell;
    readonly carrier: AlmConformanceCarrier;
    /** Resolves once every role passed the cell's `armed` barrier; never where one did not. */
    readonly armed: Promise<void>;
    /** Every event of the cell's pages, read once it ended. */
    readonly readEvents: () => Promise<readonly AlmSeverePageEvent[]>;
    /**
     * Runs the cell as the lane does and resolves with every check it failed, in the lane's words; a recipe that never
     * ended is one of them. It rejects for a fault of the harness. A cell that reloads a page calls `pageReloads` before the page gets its new document.
     */
    readonly runCell: (pageReloads: () => void) => Promise<readonly string[]>;
}

/**
 * Runs one of the lane's cells with the run's condition applied from the moment every role is armed until the cell ends
 * or reloads a page. A fault of the harness says nothing of the cell, which is then `not-run` with what it met.
 */
export async function runAlmSevereCell(input: RunAlmSevereCellInput): Promise<AlmSevereCellRecord> {
    const { cell, carrier, timers } = input;
    const impairment = new AlmSevereCellImpairment(input);
    const startedAtMs = timers.nowMs();
    void input.armed.then(() => impairment.start());
    const ended = await input.runCell(() => impairment.end('page-reload'))
        .then(
            toOutcome,
            (error): AlmSevereCellOutcome => ({ kind: 'not-run', reason: toHarnessFailedReason(toError(error)) })
        )
        .finally(() => impairment.end('cell-end'));
    const durationMs = Math.round(timers.nowMs() - startedAtMs);
    const network = await readSendTimes(input)
        .then((sentAtEpochMs) => impairment.readNetwork(sentAtEpochMs))
        .catch((error) => {
            const checks = ended.kind === 'failed' ? `, after the cell had failed: ${ended.reasons.join('; ')}` : '';
            throw new Error(`${toError(error).message}${checks}`, { cause: error });
        });
    return {
        scenarioKey: cell.scenarioKey,
        feature: cell.feature,
        laneFamily: cell.laneFamily,
        carrier,
        outcome: network === 'never-started' ? toNeverArmedOutcome(ended) : ended,
        durationMs,
        network: network === 'never-started' ? { kind: 'not-changed' } : network
    };
}

function toOutcome(failedChecks: readonly string[]): AlmSevereCellOutcome {
    return failedChecks.length === 0 ? { kind: 'passed' } : { kind: 'failed', reasons: failedChecks };
}

function toNeverArmedOutcome(ended: AlmSevereCellOutcome): AlmSevereCellOutcome {
    if (ended.kind === 'not-run') {
        return ended;
    }
    const checks = ended.kind === 'failed' ? `: ${ended.reasons.join('; ')}` : '';
    return { kind: 'not-run', reason: `it ended on the good network, before every role was seen armed${checks}` };
}

/** When each send of the cell's pages began, in epoch milliseconds. */
async function readSendTimes({ readEvents }: Pick<RunAlmSevereCellInput, 'readEvents'>): Promise<readonly number[]> {
    return (await readEvents())
        .filter(({ topic }) => topic === ALM_SEVERE_SEND_STARTED_TOPIC)
        .map(({ atEpochMs }) => atEpochMs);
}
