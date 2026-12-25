import type { Timers } from '@shared/resilience/timers.ts';

import type { AlmLaneNetworkRelays } from '../../lane-network-relays/alm-lane-network-relays.ts';
import { AlmSevereImpairmentRun } from '../alm-severe-impairment-run.ts';
import { computeAlmSevereImpairmentTimeline } from '../compute-alm-severe-impairment-timeline.ts';
import type { AlmSevereTimeSpan } from '../measures/alm-severe-run-record.ts';
import { isInAlmSevereSpan } from '../measures/compute-alm-severe-slots.ts';
import {
    toAlmSevereImpairedSpan,
    toAlmSevereImpairedTraffic,
    toAlmSevereStalls
} from '../run/alm-severe-applied-changes.ts';
import { toAlmSeverePhaseTraffic } from '../run/alm-severe-phase-traffic.ts';
import type { AlmSevereRunParameters } from '../run/decode-alm-severe-run-parameters.ts';
import type { AlmSevereCellNetwork, AlmSevereCellRestoredBy } from './alm-severe-cell-record.ts';

export namespace AlmSevereCellImpairment {
    export interface Input {
        readonly parameters: Pick<AlmSevereRunParameters, 'condition' | 'seed'>;
        /** The lane's relays, unimpaired. */
        readonly relays: Pick<AlmLaneNetworkRelays, 'setImpairment' | 'stall'>;
        /** An elapsed clock and its timers. */
        readonly timers: Timers;
    }

    /** What ends the impairment before its longest time; the first of them does. */
    export type End = Exclude<AlmSevereCellRestoredBy, 'longest-bad-period'>;
}

/**
 * The longest a lane cell runs: its recipes' 180 s, 30 s for their results and 30 s for the cancel after them. So the
 * network stays bad to the end of every cell, whose own limits are what ends it.
 */
export const ALM_SEVERE_CELL_LONGEST_BAD_MS = 240_000;

/**
 * The run's condition on the relays for one cell: the changes of the stream's bad phase from its start, drawn from the
 * same seed. Its stalls come at the same times, and a cell that ends before the first one meets none.
 */
export class AlmSevereCellImpairment {
    readonly #input: AlmSevereCellImpairment.Input;
    #run: AlmSevereImpairmentRun | undefined;
    #end: AlmSevereCellImpairment.End | undefined;

    constructor(input: AlmSevereCellImpairment.Input) {
        this.#input = input;
    }

    /** Applies the condition now; does nothing once the impairment is over. */
    start(): void {
        const { parameters: { condition, seed }, relays, timers } = this.#input;
        if (this.#end === undefined) {
            this.#run = AlmSevereImpairmentRun.start({
                timeline: computeAlmSevereImpairmentTimeline({
                    condition,
                    runSeed: seed,
                    badPhaseMs: ALM_SEVERE_CELL_LONGEST_BAD_MS
                }),
                relays,
                timers
            });
        }
    }

    /** Leaves both relays unimpaired from now on. */
    end(end: AlmSevereCellImpairment.End): void {
        this.#end ??= end;
        this.#run?.cancel();
    }

    /** What the cell met, once the impairment is over; throws what a relay refused. */
    async readNetwork(sentAtEpochMs: readonly number[]): Promise<AlmSevereCellNetwork | 'never-started'> {
        if (this.#run === undefined) {
            return 'never-started';
        }
        const outcome = await this.#run.finished;
        if (outcome.kind === 'refused') {
            throw new Error(`The relays refused the condition: ${outcome.issues.join('; ')}.`);
        }
        const { applied } = outcome;
        if (applied.length === 0) {
            return { kind: 'not-changed' };
        }
        const bad = toAlmSevereImpairedSpan(applied);
        const stalls = toAlmSevereStalls(applied);
        const countSentIn = (span: AlmSevereTimeSpan): number =>
            sentAtEpochMs.filter((atEpochMs) => isInAlmSevereSpan(atEpochMs, span)).length;
        return {
            kind: 'changed',
            changedAtEpochMs: bad.startsAtEpochMs,
            changedAfterFirstSendMs: sentAtEpochMs.length === 0
                ? 'no-send'
                : bad.startsAtEpochMs - Math.min(...sentAtEpochMs),
            restoredAtEpochMs: bad.endsAtEpochMs,
            restoredBy: outcome.kind === 'completed' ? 'longest-bad-period' : this.#end ?? 'cell-end',
            stalls,
            sends: {
                whileBad: countSentIn(bad),
                duringStall: stalls.reduce((sum, stall) => sum + countSentIn(stall), 0)
            },
            relayTraffic: toAlmSeverePhaseTraffic('bad', toAlmSevereImpairedTraffic(applied))
        };
    }
}
