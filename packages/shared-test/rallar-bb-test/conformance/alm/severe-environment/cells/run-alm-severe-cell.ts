import { toError } from '@shared/resilience/to-error.ts';

import type { AlmConformanceCarrier } from '../../alm-conformance-carriers.ts';
import { ALM_SEVERE_SEND_STARTED_TOPIC } from '../run/alm-severe-page-watch.ts';
import type { AlmSeverePageEvent } from '../run/decode-alm-severe-page-events.ts';
import { AlmSevereCellImpairment } from './alm-severe-cell-impairment.ts';
import { createNotRunAlmSevereCellRecord, type AlmSevereCellRecord } from './alm-severe-cell-record.ts';
import type { AlmSevereCell } from './alm-severe-cells.ts';

export interface RunAlmSevereCellInput extends AlmSevereCellImpairment.Input {
    readonly cell: AlmSevereCell;
    readonly carrier: AlmConformanceCarrier;
    /** Resolves once every role passed the cell's `armed` barrier; never where one did not. */
    readonly armed: Promise<void>;
    /** Every event of the cell's pages, read once it ended. */
    readonly readEvents: () => Promise<readonly AlmSeverePageEvent[]>;
    /**
     * Runs the cell as the lane does and resolves with every check it failed, in the lane's words. A cell that reloads
     * a page calls `pageReloads` before the page gets its new document.
     */
    readonly runCell: (pageReloads: () => void) => Promise<readonly string[]>;
}

/**
 * Runs one of the lane's cells with the run's condition applied from the moment every role is armed until the cell ends
 * or reloads a page. It rejects for a fault of the harness alone, which says nothing of the cell; the relays are
 * unimpaired after that too.
 */
export async function runAlmSevereCell(input: RunAlmSevereCellInput): Promise<AlmSevereCellRecord> {
    const { cell, carrier, timers } = input;
    const impairment = new AlmSevereCellImpairment(input);
    const startedAtMs = timers.nowMs();
    void input.armed.then(() => impairment.start());
    const failedChecks = await input.runCell(() => impairment.end('page-reload'))
        .catch((error) => [toError(error).message])
        .finally(() => impairment.end('cell-end'));
    const durationMs = Math.round(timers.nowMs() - startedAtMs);
    const network = await impairment.readNetwork(await readFirstSendAtEpochMs(input));
    if (network === 'never-started') {
        return { ...createNotRunAlmSevereCellRecord(cell, carrier, toNeverArmedReason(failedChecks)), durationMs };
    }
    return {
        scenarioKey: cell.scenarioKey,
        feature: cell.feature,
        laneFamily: cell.laneFamily,
        carrier,
        outcome: failedChecks.length === 0 ? { kind: 'passed' } : { kind: 'failed', reasons: failedChecks },
        durationMs,
        network
    };
}

async function readFirstSendAtEpochMs(
    { readEvents }: Pick<RunAlmSevereCellInput, 'readEvents'>
): Promise<number | undefined> {
    const sends = (await readEvents()).filter(({ topic }) => topic === ALM_SEVERE_SEND_STARTED_TOPIC);
    return sends.length === 0 ? undefined : Math.min(...sends.map(({ atEpochMs }) => atEpochMs));
}

function toNeverArmedReason(failedChecks: readonly string[]): string {
    const checks = failedChecks.length === 0 ? '' : `: ${failedChecks.join('; ')}`;
    return `it ended on the good network, before every role was seen armed${checks}`;
}
