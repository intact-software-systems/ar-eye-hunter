import { describe, expect, it } from 'vitest';

import type { NetworkImpairmentLinkKind } from '@shared-test/network-impairment/create-network-impairment-link.ts';
import type { NetworkImpairment } from '@shared-test/network-impairment/network-impairment.ts';
import type { AlmLaneNetworkRelays } from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import type {
    AlmLaneNetworkRelayCounts,
    AlmLaneNetworkRelayTraffic
} from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/validate-alm-lane-network-relay-traffic.ts';
import { AlmSevereImpairmentRun } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/alm-severe-impairment-run.ts';
import type { AlmSevereImpairmentChange } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/compute-alm-severe-impairment-timeline.ts';
import { Either } from '@shared/resilience/Either.ts';

import { createManualTimers } from '../../shared/resilience/manual-timers.ts';
import { createCountingElapsedTimers } from '../network-impairment/counting-elapsed-timers.ts';

const STARTED_AT_MS = 5000;
/** The wall clock differs from the elapsed one, so a time read from the wrong clock shows. */
const EPOCH_AHEAD_MS = 1_800_000_000_000;
const NO_UNITS = { units: 0, bytes: 0 };
const NO_COUNTS = { offered: NO_UNITS, released: NO_UNITS, lost: NO_UNITS, queueDropped: NO_UNITS };
const UNIMPAIRED: NetworkImpairment = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 0
};
const FIRST_STRETCH = { ...UNIMPAIRED, latencyMs: 100, seed: 1 };
const SECOND_STRETCH = { ...UNIMPAIRED, latencyMs: 100, seed: 2 };
const TIMELINE: readonly AlmSevereImpairmentChange[] = [
    { kind: 'impair', offsetMs: 0, impairment: toBoth(FIRST_STRETCH) },
    { kind: 'stall', offsetMs: 100 },
    { kind: 'resume', offsetMs: 150, impairment: toBoth(SECOND_STRETCH) },
    { kind: 'restore', offsetMs: 300, impairment: toBoth(UNIMPAIRED) }
];

function toBoth<T>(value: T): Record<NetworkImpairmentLinkKind, T> {
    return { stream: value, datagram: value };
}

/** Two relays that carry nothing and remember what each was last told and when. */
class FakeRelays {
    readonly history: string[] = [];
    readonly refusedSeeds: number[] = [];
    readonly #nowMs: () => number;
    #applied: Record<NetworkImpairmentLinkKind, NetworkImpairment | 'stalled'> = toBoth(UNIMPAIRED);

    constructor(nowMs: () => number) {
        this.#nowMs = nowMs;
    }

    setImpairment(
        relay: NetworkImpairmentLinkKind,
        impairment: NetworkImpairment
    ): Either<readonly string[], AlmLaneNetworkRelays.Change> {
        if (relay === 'datagram' && this.refusedSeeds.includes(impairment.seed)) {
            return Either.ofLeft(['seed is refused by this test']);
        }
        return Either.ofRight(this.#change(relay, impairment));
    }

    stall(relay: NetworkImpairmentLinkKind): AlmLaneNetworkRelays.Change {
        return this.#change(relay, 'stalled');
    }

    getApplied(): Record<NetworkImpairmentLinkKind, NetworkImpairment | 'stalled'> {
        return this.#applied;
    }

    #change(relay: NetworkImpairmentLinkKind, applied: NetworkImpairment | 'stalled'): AlmLaneNetworkRelays.Change {
        const change = { changedAtEpochMs: EPOCH_AHEAD_MS + this.#nowMs(), trafficBefore: this.#toTraffic() };
        this.#applied = { ...this.#applied, [relay]: applied };
        this.history.push(`${this.#nowMs()} ${relay} ${applied === 'stalled' ? applied : `seed ${applied.seed}`}`);
        return change;
    }

    #toTraffic(): AlmLaneNetworkRelayTraffic {
        const toCounts = (relay: NetworkImpairmentLinkKind): AlmLaneNetworkRelayCounts => ({
            applied: this.#applied[relay],
            total: NO_COUNTS,
            byLinkName: {}
        });
        return {
            parameters: { relayListenPort: 1, apiListenPort: 2, ...toBoth(UNIMPAIRED) },
            stream: toCounts('stream'),
            datagram: { ...toCounts('datagram'), stallDropped: NO_UNITS },
            standInOwnerLabels: [],
            firstSeenOwnerLabels: [],
            standInFailures: []
        };
    }
}

describe('AlmSevereImpairmentRun', () => {
    it('applies each change to both relays at its offset, whatever the clock read at the start', async () => {
        const timers = createManualTimers(STARTED_AT_MS);
        const relays = new FakeRelays(timers.nowMs);

        AlmSevereImpairmentRun.start({ timeline: TIMELINE, relays, timers });
        await timers.advance(299);
        const beforeTheEnd = [...relays.history];
        await timers.advance(1);

        expect(beforeTheEnd).toEqual([
            '5000 stream seed 1',
            '5000 datagram seed 1',
            '5100 stream stalled',
            '5100 datagram stalled',
            '5150 stream seed 2',
            '5150 datagram seed 2'
        ]);
        expect(relays.getApplied()).toEqual(toBoth(UNIMPAIRED));
        expect(timers.pendingCount()).toBe(0);
    });

    it('records each change with its planned offset, when each relay answered, and the traffic of both before it', async () => {
        const timers = createManualTimers(STARTED_AT_MS);
        const run = AlmSevereImpairmentRun.start({ timeline: TIMELINE, relays: new FakeRelays(timers.nowMs), timers });
        await timers.advance(300);

        const { kind, applied } = await run.finished;

        expect(kind).toBe('completed');
        expect(applied.map(({ change }) => change)).toEqual(TIMELINE);
        expect(applied.map(({ changedAtEpochMs }) => changedAtEpochMs)).toEqual(
            [5000, 5100, 5150, 5300].map((nowMs) => toBoth(EPOCH_AHEAD_MS + nowMs))
        );
        expect(
            applied.map(({ trafficBefore }) => [trafficBefore.stream.applied, trafficBefore.datagram.applied])
        ).toEqual([
            [UNIMPAIRED, UNIMPAIRED],
            [FIRST_STRETCH, FIRST_STRETCH],
            ['stalled', 'stalled'],
            [SECOND_STRETCH, SECOND_STRETCH]
        ]);
    });

    it('restores both relays and leaves no timer when it is cancelled in a stall, and records that', async () => {
        const timers = createManualTimers(STARTED_AT_MS);
        const relays = new FakeRelays(timers.nowMs);
        const run = AlmSevereImpairmentRun.start({ timeline: TIMELINE, relays, timers });
        await timers.advance(120);
        const appliedInTheStall = relays.getApplied();

        run.cancel();
        const pendingAfterCancel = timers.pendingCount();
        const historyAtCancel = [...relays.history];
        run.cancel();
        await timers.advance(1000);
        const { kind, applied } = await run.finished;

        expect(appliedInTheStall).toEqual(toBoth('stalled'));
        expect(pendingAfterCancel).toBe(0);
        expect(relays.history).toEqual(historyAtCancel);
        expect(relays.getApplied()).toEqual(toBoth(UNIMPAIRED));
        expect(kind).toBe('cancelled');
        expect(applied.map(({ change }) => [change.kind, change.offsetMs])).toEqual([
            ['impair', 0],
            ['stall', 100],
            ['restore', 120]
        ]);
    });

    it('leaves the relays alone when it is cancelled after its end', async () => {
        const timers = createManualTimers(STARTED_AT_MS);
        const relays = new FakeRelays(timers.nowMs);
        const run = AlmSevereImpairmentRun.start({ timeline: TIMELINE, relays, timers });
        await timers.advance(300);
        relays.setImpairment('stream', FIRST_STRETCH);

        run.cancel();

        expect(relays.getApplied().stream).toEqual(FIRST_STRETCH);
        expect((await run.finished).kind).toBe('completed');
    });

    it('ends restored, naming every issue, when a relay refuses an impairment', async () => {
        const timers = createManualTimers(STARTED_AT_MS);
        const relays = new FakeRelays(timers.nowMs);
        relays.refusedSeeds.push(SECOND_STRETCH.seed);
        const run = AlmSevereImpairmentRun.start({ timeline: TIMELINE, relays, timers });
        await timers.advance(150);

        const outcome = await run.finished;

        expect(outcome).toMatchObject({ kind: 'refused', issues: ['datagram: seed is refused by this test'] });
        expect(outcome.applied.map(({ change }) => change.kind)).toEqual(['impair', 'stall', 'restore']);
        expect(relays.getApplied()).toEqual(toBoth(UNIMPAIRED));
        expect(timers.pendingCount()).toBe(0);
    });

    it('is complete at once, with the relays untouched, when nothing changes', async () => {
        const timers = createManualTimers(STARTED_AT_MS);
        const relays = new FakeRelays(timers.nowMs);

        const run = AlmSevereImpairmentRun.start({ timeline: [], relays, timers });

        expect(await run.finished).toEqual({ kind: 'completed', applied: [] });
        expect(relays.history).toEqual([]);
        expect(timers.pendingCount()).toBe(0);
    });

    it('never applies a change early on the machine\'s own timers, and leaves none armed', async () => {
        const timers = createCountingElapsedTimers();
        const startedAtMs = timers.nowMs();
        const run = AlmSevereImpairmentRun.start({ timeline: TIMELINE, relays: new FakeRelays(timers.nowMs), timers });

        const { kind, applied } = await run.finished;

        expect(kind).toBe('completed');
        expect(applied.map(({ change }) => change)).toEqual(TIMELINE);
        expect(
            applied.filter(({ change, changedAtEpochMs }) => changedAtEpochMs.stream - EPOCH_AHEAD_MS < startedAtMs + change.offsetMs - 0.001)
        ).toEqual([]);
        expect(timers.getArmedTimerCount()).toBe(0);
    });
});
