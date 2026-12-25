import type { Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { AlmConformanceCarrier } from '../../alm-conformance-carriers.ts';
import {
    createHarnessFailedAlmSevereCellOutcome,
    createNotRunAlmSevereCellRecord,
    type AlmSevereCellRecord
} from './alm-severe-cell-record.ts';
import { resolveAlmSevereCells, type AlmSevereCell } from './alm-severe-cells.ts';

export interface RunAlmSevereCellsInTurnInput {
    readonly carrier: AlmConformanceCarrier;
    /** An elapsed clock. */
    readonly timers: Pick<Timers, 'nowMs'>;
    /** Rejects where the cell's pages or its watch did not open, which says nothing of the condition. */
    readonly runCell: (cell: AlmSevereCell) => Promise<AlmSevereCellRecord>;
    /** Told after each cell with every cell of the run: one that is still to run is `not-run`. */
    readonly recordCells: (cells: readonly AlmSevereCellRecord[]) => Promise<void>;
}

/** No cell starts later than this after the first, so a run in which cells wait out their limits still ends. */
export const ALM_SEVERE_CELLS_START_LIMIT_MS = 4 * 60_000;

/** The record of a run whose cells are still to run, which is what a run cut off before them leaves. */
export function createNotRunAlmSevereCells(
    carrier: AlmConformanceCarrier,
    reason: string
): readonly AlmSevereCellRecord[] {
    return resolveAlmSevereCells(carrier).map((cell) => createNotRunAlmSevereCellRecord(cell, carrier, reason));
}

/** Runs the carrier's cells one after another. Whatever becomes of a cell is recorded, and the next one runs. */
export async function runAlmSevereCellsInTurn(
    { carrier, timers, runCell, recordCells }: RunAlmSevereCellsInTurnInput
): Promise<void> {
    const startedAtMs = timers.nowMs();
    const records = [...createNotRunAlmSevereCells(carrier, 'the run ended before it')];
    for (const [index, cell] of resolveAlmSevereCells(carrier).entries()) {
        records[index] = timers.nowMs() - startedAtMs > ALM_SEVERE_CELLS_START_LIMIT_MS
            ? createNotRunAlmSevereCellRecord(
                cell,
                carrier,
                `the cells before it took more than ${ALM_SEVERE_CELLS_START_LIMIT_MS / 1000} s`
            )
            : await runCell(cell).catch((error) => ({
                ...createNotRunAlmSevereCellRecord(cell, carrier, ''),
                outcome: createHarnessFailedAlmSevereCellOutcome(toError(error))
            }));
        await recordCells([...records]);
    }
}
