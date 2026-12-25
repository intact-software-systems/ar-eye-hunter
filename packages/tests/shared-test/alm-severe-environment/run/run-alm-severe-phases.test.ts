import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UNIMPAIRED_NETWORK, type NetworkImpairment } from '@shared-test/network-impairment/network-impairment.ts';
import type { AlmLaneNetworkRelays } from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import type { AlmLaneNetworkRelayTraffic } from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/validate-alm-lane-network-relay-traffic.ts';
import type { AlmSevereConditionName } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { runAlmSeverePhases } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/run-alm-severe-phases.ts';
import { Either } from '@shared/resilience/Either.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { toAlmSevereTestCondition } from '../alm-severe-test-conditions.ts';

const STREAM_STARTED_AT = 1_800_000_000_000;
const NO_UNITS = { units: 0, bytes: 0 };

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
        const toCounts = (since: number) => {
            const carried = { units: Date.now() - since, bytes: Date.now() - since };
            return {
                applied: UNIMPAIRED_NETWORK,
                total: { offered: carried, released: carried, lost: NO_UNITS, queueDropped: NO_UNITS },
                byLinkName: {}
            };
        };
        return {
            parameters: {
                relayListenPort: 1,
                apiListenPort: 2,
                stream: UNIMPAIRED_NETWORK,
                datagram: UNIMPAIRED_NETWORK
            },
            stream: toCounts(this.#countedSince.stream),
            datagram: { ...toCounts(this.#countedSince.datagram), stallDropped: NO_UNITS },
            standInOwnerLabels: [],
            firstSeenOwnerLabels: [],
            standInFailures: []
        };
    }
}

async function runPhases(name: AlmSevereConditionName, badMs: number) {
    const relays = new CountingRelays();
    const networkReturnedAt: number[] = [];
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
        networkReturned: async () => {
            networkReturnedAt.push(Date.now() - STREAM_STARTED_AT);
        }
    });
    await vi.runAllTimersAsync();
    return { run: await run, relays, networkReturnedAt };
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
        const { run, relays, networkReturnedAt } = await runPhases('past-the-limit', 120_000);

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
});
