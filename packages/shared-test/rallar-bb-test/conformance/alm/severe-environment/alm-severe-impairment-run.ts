import type { Timers } from '@shared/resilience/timers.ts';

import type { NetworkImpairmentLinkKind } from '../../../../network-impairment/create-network-impairment-link.ts';
import type { AlmLaneNetworkRelays } from '../lane-network-relays/alm-lane-network-relays.ts';
import type { AlmLaneNetworkRelayTraffic } from '../lane-network-relays/validate-alm-lane-network-relay-traffic.ts';
import {
    ALM_SEVERE_UNIMPAIRED_RELAYS,
    type AlmSevereImpairmentChange
} from './compute-alm-severe-impairment-timeline.ts';

export namespace AlmSevereImpairmentRun {
    export interface StartInput {
        /** In the order of their offsets; the start of the run is offset 0. */
        readonly timeline: readonly AlmSevereImpairmentChange[];
        /** The lane's relays, unimpaired. */
        readonly relays: Pick<AlmLaneNetworkRelays, 'setImpairment' | 'stall'>;
        /** An elapsed clock and its timers. */
        readonly timers: Timers;
    }

    /** A change both relays made. */
    export interface AppliedChange {
        /** As planned; the `restore` of a run that ended early has the offset at which it ended. */
        readonly change: AlmSevereImpairmentChange;
        /** When each relay answered, on the wall clock the pages share. */
        readonly changedAtEpochMs: Readonly<Record<NetworkImpairmentLinkKind, number>>;
        /** What each relay had carried since its impairment was last set, read before either relay changed. */
        readonly trafficBefore: AlmLaneNetworkRelayTraffic;
    }

    /** How a run ended; the relays are unimpaired after each. `refused` names what a relay refused of a change. */
    export type Outcome =
        | Readonly<{ kind: 'completed' | 'cancelled'; applied: readonly AppliedChange[]; }>
        | Readonly<{ kind: 'refused'; issues: readonly string[]; applied: readonly AppliedChange[]; }>;
}

/**
 * One bad phase on the lane's relays: each change reaches both relays in the same turn, at its offset from the start.
 * A change whose timer ran late is made at once and the later ones keep their offsets, so a slow machine shortens a
 * stretch rather than moving the rest; the record holds both times.
 */
export class AlmSevereImpairmentRun {
    /** Resolves when the last change is made, a relay refuses one, or the run is cancelled. */
    readonly finished: Promise<AlmSevereImpairmentRun.Outcome>;
    readonly #input: AlmSevereImpairmentRun.StartInput;
    readonly #startedAtMs: number;
    readonly #resolveFinished: (outcome: AlmSevereImpairmentRun.Outcome) => void;
    readonly #applied: AlmSevereImpairmentRun.AppliedChange[] = [];
    #cancelTimer: () => void = () => {};
    #ended = false;

    private constructor(input: AlmSevereImpairmentRun.StartInput) {
        const { promise, resolve } = Promise.withResolvers<AlmSevereImpairmentRun.Outcome>();
        this.finished = promise;
        this.#resolveFinished = resolve;
        this.#input = input;
        this.#startedAtMs = input.timers.nowMs();
    }

    /** Starts the bad phase now: the changes at offset 0 are made before it returns. */
    static start(input: AlmSevereImpairmentRun.StartInput): AlmSevereImpairmentRun {
        const run = new AlmSevereImpairmentRun(input);
        run.#applyDueChanges();
        return run;
    }

    /** Ends the bad phase now, with both relays unimpaired and no timer armed; does nothing to a run that has ended. */
    cancel(): void {
        if (!this.#ended) {
            this.#cancelTimer();
            this.#restoreRelays();
            this.#end({ kind: 'cancelled', applied: this.#applied });
        }
    }

    #applyDueChanges(): void {
        const { timeline, timers } = this.#input;
        for (const change of timeline.slice(this.#applied.length)) {
            // A timer may run a fraction of a millisecond early; its change then waits for the rest.
            const waitMs = change.offsetMs - this.#getElapsedMs();
            if (waitMs > 0) {
                this.#cancelTimer = timers.schedule(() => this.#applyDueChanges(), waitMs);
                return;
            }
            const issues = this.#applyChange(change);
            if (issues.length > 0) {
                this.#restoreRelays();
                this.#end({ kind: 'refused', issues, applied: this.#applied });
                return;
            }
        }
        this.#end({ kind: 'completed', applied: this.#applied });
    }

    /** Every issue of an impairment a relay refused; none when both relays made the change, which is then recorded. */
    #applyChange(change: AlmSevereImpairmentChange): readonly string[] {
        const { relays } = this.#input;
        if (change.kind === 'stall') {
            this.#recordChange(change, relays.stall('stream'), relays.stall('datagram'));
            return [];
        }
        const stream = relays.setImpairment('stream', change.impairment.stream);
        const datagram = relays.setImpairment('datagram', change.impairment.datagram);
        if (stream.right === undefined || datagram.right === undefined) {
            return [
                ...(stream.left ?? []).map((issue) => `stream: ${issue}`),
                ...(datagram.left ?? []).map((issue) => `datagram: ${issue}`)
            ];
        }
        this.#recordChange(change, stream.right, datagram.right);
        return [];
    }

    #recordChange(
        change: AlmSevereImpairmentChange,
        stream: AlmLaneNetworkRelays.Change,
        datagram: AlmLaneNetworkRelays.Change
    ): void {
        this.#applied.push({
            change,
            changedAtEpochMs: { stream: stream.changedAtEpochMs, datagram: datagram.changedAtEpochMs },
            // The stream relay changed first, so its answer alone still holds what it had carried itself.
            trafficBefore: stream.trafficBefore
        });
    }

    #restoreRelays(): void {
        const issues = this.#applyChange({
            kind: 'restore',
            offsetMs: this.#getElapsedMs(),
            impairment: ALM_SEVERE_UNIMPAIRED_RELAYS
        });
        if (issues.length > 0) {
            throw new Error(`The relays refused to be unimpaired: ${issues.join('; ')}`);
        }
    }

    #end(outcome: AlmSevereImpairmentRun.Outcome): void {
        this.#ended = true;
        this.#resolveFinished(outcome);
    }

    #getElapsedMs(): number {
        return this.#input.timers.nowMs() - this.#startedAtMs;
    }
}
