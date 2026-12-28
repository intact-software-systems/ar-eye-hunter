import { UNIMPAIRED_NETWORK, type NetworkImpairment } from '@shared-test/network-impairment/network-impairment.ts';
import type { AlmLaneNetworkRelays } from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import type { AlmLaneNetworkRelayTraffic } from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/validate-alm-lane-network-relay-traffic.ts';
import { Either } from '@shared/resilience/Either.ts';

import { toRelayTraffic } from './alm-severe-relay-traffic-fixture.ts';

/** Relays that carry one unit of one byte each millisecond, and count from the last impairment set. */
export class CountingRelays implements Pick<AlmLaneNetworkRelays, 'setImpairment' | 'stall'> {
    readonly #countedSince = { stream: Date.now(), datagram: Date.now() };
    /** What the pages' network did, by time since the start. */
    readonly changes: (readonly [number, 'unimpaired' | 'impaired' | 'stalled'])[] = [];
    readonly #startedAtEpochMs: number;

    constructor(startedAtEpochMs: number) {
        this.#startedAtEpochMs = startedAtEpochMs;
    }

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
            this.changes.push([Date.now() - this.#startedAtEpochMs, state]);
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
