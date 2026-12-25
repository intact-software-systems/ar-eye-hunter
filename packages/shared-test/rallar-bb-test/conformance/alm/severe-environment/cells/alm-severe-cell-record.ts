import type { AlmConformanceCarrier } from '../../alm-conformance-carriers.ts';
import type { AlmSevereTimeSpan } from '../measures/alm-severe-run-record.ts';
import type { AlmSeverePhaseTraffic } from '../run/alm-severe-phase-traffic.ts';
import type { AlmSevereCell } from './alm-severe-cells.ts';

/** What became of one of the lane's cells in one run of the profile. */
export interface AlmSevereCellRecord extends Pick<AlmSevereCell, 'scenarioKey' | 'feature' | 'laneFamily'> {
    readonly carrier: AlmConformanceCarrier;
    readonly outcome: AlmSevereCellOutcome;
    /** From the start of its recipes to their end; its pages open before and close after. */
    readonly durationMs: number | 'not-started';
    readonly network: AlmSevereCellNetwork;
}

/**
 * `failed`: the cell did not meet its own limits, with its own words for each. `not-run`: it says nothing of the
 * condition, since it was not started, ended before the condition could be applied, or the harness failed.
 */
export type AlmSevereCellOutcome =
    | Readonly<{ kind: 'passed'; }>
    | Readonly<{ kind: 'failed'; reasons: readonly string[]; }>
    | Readonly<{ kind: 'not-run'; reason: string; }>;

/** `not-changed` on the good condition, and for a cell that was not run. */
export type AlmSevereCellNetwork = Readonly<{ kind: 'not-changed'; }> | AlmSevereChangedCellNetwork;

export interface AlmSevereChangedCellNetwork {
    readonly kind: 'changed';
    readonly changedAtEpochMs: number;
    /** How long after the cell's first send the network changed; negative when it changed before that. */
    readonly changedAfterFirstSendMs: number | 'no-send';
    readonly restoredAtEpochMs: number;
    readonly restoredBy: AlmSevereCellRestoredBy;
    /** The stalls the cell met; one that the cell's end cut short ends there. */
    readonly stalls: readonly AlmSevereTimeSpan[];
    /** Of the cell's pages together. `duringStall` leaves out a send that a stall met on its way. */
    readonly sends: Readonly<{ whileBad: number; duringStall: number; }>;
    /** What the relays carried from the change to the return. */
    readonly relayTraffic: AlmSeverePhaseTraffic;
}

/** `longest-bad-period`: the cell outlived it, and what it did after that was on a good network. */
export type AlmSevereCellRestoredBy = 'cell-end' | 'page-reload' | 'longest-bad-period';

export function createNotRunAlmSevereCellRecord(
    { scenarioKey, feature, laneFamily }: AlmSevereCell,
    carrier: AlmConformanceCarrier,
    reason: string
): AlmSevereCellRecord {
    return {
        scenarioKey,
        feature,
        laneFamily,
        carrier,
        outcome: { kind: 'not-run', reason },
        durationMs: 'not-started',
        network: { kind: 'not-changed' }
    };
}

export function createHarnessFailedAlmSevereCellOutcome({ message }: Error): AlmSevereCellOutcome {
    return { kind: 'not-run', reason: `the harness failed: ${message}` };
}
