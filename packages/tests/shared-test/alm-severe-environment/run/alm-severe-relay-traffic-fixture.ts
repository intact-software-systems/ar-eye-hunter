import { UNIMPAIRED_NETWORK } from '@shared-test/network-impairment/network-impairment.ts';
import type { AlmLaneNetworkRelayTraffic } from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/validate-alm-lane-network-relay-traffic.ts';

const NO_UNITS = { units: 0, bytes: 0 };

/** What the relays state when the one link of each carried so many units of one byte since they last started counting. */
export function toRelayTraffic(carried: Readonly<{ stream: number; datagram: number; }>): AlmLaneNetworkRelayTraffic {
    return {
        parameters: {
            relayListenPort: 1,
            apiListenPort: 2,
            stream: UNIMPAIRED_NETWORK,
            datagram: UNIMPAIRED_NETWORK
        },
        stream: toCounts(carried.stream),
        datagram: { ...toCounts(carried.datagram), stallDropped: NO_UNITS },
        standInOwnerLabels: [],
        firstSeenOwnerLabels: [],
        standInFailures: []
    };
}

function toCounts(units: number) {
    const all = { units, bytes: units };
    const counts = { offered: all, released: all, lost: NO_UNITS, queueDropped: NO_UNITS };
    return {
        applied: UNIMPAIRED_NETWORK,
        total: counts,
        byLinkName: { 'one-link': counts }
    };
}
