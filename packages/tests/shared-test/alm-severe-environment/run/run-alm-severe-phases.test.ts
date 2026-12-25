import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UNIMPAIRED_NETWORK, type NetworkImpairment } from '@shared-test/network-impairment/network-impairment.ts';
import type { AlmLaneNetworkRelays } from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import type { AlmLaneNetworkRelayTraffic } from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/validate-alm-lane-network-relay-traffic.ts';
import type { AlmSevereConditionName } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { runAlmSeverePhases } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/run-alm-severe-phases.ts';
import { Either } from '@shared/resilience/Either.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { toAlmSevereTestCondition } from '../alm-severe-test-conditions.ts';
import { toRelayTraffic } from './alm-severe-relay-traffic-fixture.ts';

const STREAM_STARTED_AT = 1_800_000_000_000;

/** Relays that carry one unit of one byte each millisecond, and count from the last impairment set. */
class CountingRelays implements Pick<AlmLaneNetworkRelays, 'setImpairment' | 'stall'> {
    readonly #countedSince = { stream: Date.now(), datagram: Date.now() };
    /** What the pages' network did, by time since the stream started. */
    readonly changes: (readonly [number, 'unimpaired' | 'impaired' | 'stalled'])[] = [];

    setImpairment(
        relay: 'stream' | 'datagram',
        impairment: NetworkImpairment
    ): Either<readonly string[], AlmLaneNetworkRelays.Change> {
        const change = this.#readChange();
        this.#countedSince[relay] = Date.now();
        this.#record(relay, JSON.stringify(impairment) === JSON.stringify(UNIMPAIRED_NETWORK) ? 'unimpaired' : 'impaired');
        return Either.ofRight(change);
    }

    stall(relay: 'stream' | 'datagram'): AlmLaneNetworkRelays.Change {
        this.#record(relay, 'stalled');
        return this.#readChange();
    }

    #record(relay: 'stream' | 'datagram', state: 'unimpaired' | 'impaired' | 'stalled'): void {
        if (relay === 'stream') {
            this.changes.push([Date.now() - STREAM_STARTED_AT, state]);
        }
    }

    #readChange(): AlmLaneNetworkRelays.Change {
        return { changedAtEpochMs: Date.now(), trafficBefore: this.#toTraffic() };
    }

    #toTraffic(): AlmLaneNetworkRelayTraffic {
        return toRelayTraffic({
            stream: Date.now() - this.#countedSince.stream,
            datagram: Date.now() - this.#countedSince.datagram
        });
    }
}

/** Relays that refuse to end a stall as the condition asks. */
class RefusingRelays extends CountingRelays {
    override setImpairment(
        relay: 'stream' | 'datagram',
        impairment: NetworkImpairment
    ): Either<readonly string[], AlmLaneNetworkRelays.Change> {
        return this.changes.at(-1)?.[1] === 'stalled' && impairment.latencyMs > 0
            ? Either.ofLeft([`latencyMs ${impairment.latencyMs} is refused`])
            : super.setImpairment(relay, impairment);
    }
}

async function runPhases(name: AlmSevereConditionName, badMs: number, relays = new CountingRelays()) {
    const networkReturnedAt: number[] = [];
    const recoveryEndsAt: number[] = [];
    const phaseEnds: (readonly [string, number, number])[] = [];
    // The harness learns of the first send a moment after it.
    vi.setSystemTime(STREAM_STARTED_AT + 400);
    const run = runAlmSeverePhases({
        parameters: {
            condition: toAlmSevereTestCondition(name),
            seed: 1,
            phaseLengths: { settledMs: 30_000, badMs, recoveryMs: 60_000 }
        },
        relays,
        timers: createDefaultTimers(),
        nowEpochMs: () => Date.now(),
        streamStartedAtEpochMs: STREAM_STARTED_AT,
        phaseEnded: (phase) => phaseEnds.push([phase, Date.now() - STREAM_STARTED_AT, relays.changes.length]),
        networkReturned: async (recoveryEndsAtEpochMs) => {
            networkReturnedAt.push(Date.now() - STREAM_STARTED_AT);
            recoveryEndsAt.push(recoveryEndsAtEpochMs - STREAM_STARTED_AT);
        }
    });
    const settled = Promise.allSettled([run]);
    await vi.runAllTimersAsync();
    await settled;
    return { run: await run, relays, networkReturnedAt, recoveryEndsAt, phaseEnds };
}

describe('the phases of a severe-environment run', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(STREAM_STARTED_AT);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('settle from the first send, apply the condition for the bad phase, and wait out a whole recovery', async () => {
        const { run, relays, networkReturnedAt, recoveryEndsAt } = await runPhases('past-the-limit', 120_000);

        expect(run.phases).toEqual({
            settled: { startsAtEpochMs: STREAM_STARTED_AT, endsAtEpochMs: STREAM_STARTED_AT + 30_000 },
            bad: { startsAtEpochMs: STREAM_STARTED_AT + 30_000, endsAtEpochMs: STREAM_STARTED_AT + 150_000 },
            recovery: { startsAtEpochMs: STREAM_STARTED_AT + 150_000, endsAtEpochMs: STREAM_STARTED_AT + 210_000 }
        });
        expect(relays.changes).toEqual([
            [400, 'unimpaired'],
            [30_000, 'impaired'],
            [150_000, 'unimpaired'],
            [210_000, 'unimpaired']
        ]);
        expect(networkReturnedAt).toEqual([150_000]);
        expect(recoveryEndsAt).toEqual([210_000]);
    });

    it('take the same time on the good condition, whose network never changes', async () => {
        const { run, relays } = await runPhases('good', 60_000);

        expect(run.phases.bad).toEqual({
            startsAtEpochMs: STREAM_STARTED_AT + 30_000,
            endsAtEpochMs: STREAM_STARTED_AT + 90_000
        });
        expect(run.applied).toEqual([]);
        expect(relays.changes.every(([, state]) => state === 'unimpaired')).toBe(true);
    });

    it.each([['good', 60_000], ['mobile-like', 150_000]] as const)(
        'count each phase of %s by itself, its stalls neither twice nor left out',
        async (name, badMs) => {
            const { run } = await runPhases(name, badMs);

            expect(run.traffic.map(({ phase, stream, datagram }) => [
                phase,
                stream.offered.units,
                datagram.released.bytes
            ])).toEqual([
                ['set-up', 400, 400],
                ['settled', 29_600, 29_600],
                ['bad', badMs, badMs],
                ['recovery', 60_000, 60_000]
            ]);
        }
    );

    it('state each stall as long as the relays stood still, and none of a condition without', async () => {
        const { run, relays } = await runPhases('mobile-like', 150_000);
        const stalled = relays.changes.flatMap(([ms, state], index) => state === 'stalled' ? [[ms, relays.changes[index + 1][0]]] : []);

        expect(stalled.length).toBeGreaterThan(0);
        expect(run.stalls.map(({ startsAtEpochMs, endsAtEpochMs }) => [
            startsAtEpochMs - STREAM_STARTED_AT,
            endsAtEpochMs - STREAM_STARTED_AT
        ])).toEqual(stalled);
        expect((await runPhases('past-the-limit', 120_000)).run.stalls).toEqual([]);
    });

    it.each([['good', 60_000], ['past-the-limit', 60_000]] as const)(
        'tell of the end of each phase of %s once the relays have changed for the next',
        async (name, badMs) => {
            const { phaseEnds } = await runPhases(name, badMs);

            expect(phaseEnds).toEqual([
                ['set-up', 400, 1],
                ['settled', 30_000, 2],
                ['bad', 90_000, 3],
                ['recovery', 150_000, 4]
            ]);
        }
    );

    it('fail with what a relay refused in the bad phase, and leave the relays unimpaired', async () => {
        const relays = new RefusingRelays();

        await expect(runPhases('mobile-like', 150_000, relays)).rejects.toThrow(
            /The bad phase ended refused: stream: latencyMs 40 is refused; datagram: latencyMs 40 is refused/
        );
        expect(relays.changes.at(-1)?.[1]).toBe('unimpaired');
    });
});
