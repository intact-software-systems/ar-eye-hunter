import { describe, expect, it } from 'vitest';

import type { NetworkImpairmentLinkCounts } from '@shared-test/network-impairment/create-network-impairment-link.ts';
import {
    validateAlmLaneNetworkRelayTraffic,
    type AlmLaneNetworkRelayTraffic
} from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/validate-alm-lane-network-relay-traffic.ts';

const UNIMPAIRED = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 0
} as const;
const NOTHING = { units: 0, bytes: 0 };
const NO_COUNTS: NetworkImpairmentLinkCounts = { offered: NOTHING, released: NOTHING, lost: NOTHING, queueDropped: NOTHING };
const NO_STREAM_BYTES = 'the stream relay passed no byte on: the pages did not reach the API through it';
const NO_DATAGRAM_PACKETS = 'the datagram relay passed no packet on: no peer connection sent through it';

function toReleased(units: number, bytes: number): NetworkImpairmentLinkCounts {
    return { ...NO_COUNTS, offered: { units, bytes }, released: { units, bytes } };
}

function toTraffic(traffic: Partial<AlmLaneNetworkRelayTraffic>): AlmLaneNetworkRelayTraffic {
    return {
        parameters: { relayListenPort: 18_080, apiListenPort: 18_081, stream: UNIMPAIRED, datagram: UNIMPAIRED },
        stream: { applied: UNIMPAIRED, total: toReleased(40, 9000), byLinkName: {} },
        datagram: {
            applied: UNIMPAIRED,
            total: toReleased(12, 1400),
            byLinkName: { 'sender>receiver#1': toReleased(7, 800), 'receiver>sender#1': toReleased(5, 600) },
            stallDropped: NOTHING
        },
        standInOwnerLabels: ['sender', 'receiver'],
        standInFailures: [],
        ...traffic
    };
}

describe('the traffic of the ALM lane relays', () => {
    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)('shows the path of %s when both relays carried it', (carrier) => {
        expect(validateAlmLaneNetworkRelayTraffic(toTraffic({}), carrier)).toEqual([]);
    });

    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)(
        'fails %s when no byte reached the API through the stream relay',
        (carrier) => {
            const traffic = toTraffic({
                stream: { applied: UNIMPAIRED, total: { ...NO_COUNTS, offered: { units: 3, bytes: 90 } }, byLinkName: {} }
            });

            expect(validateAlmLaneNetworkRelayTraffic(traffic, carrier)).toEqual([NO_STREAM_BYTES]);
        }
    );

    it('asks nothing of the datagram relay over ws, which sends no cell traffic between peers', () => {
        const traffic = toTraffic({
            datagram: { applied: UNIMPAIRED, total: NO_COUNTS, byLinkName: {}, stallDropped: NOTHING },
            standInOwnerLabels: ['unregistered-1'],
            standInFailures: ['its stand-in did not bind: EADDRINUSE']
        });

        expect(validateAlmLaneNetworkRelayTraffic(traffic, 'ws')).toEqual([]);
    });

    it.each(['rtc', 'rtc-with-ws-fallback'] as const)('names everything that lets %s bypass the relays', (carrier) => {
        const traffic = toTraffic({
            stream: { applied: UNIMPAIRED, total: NO_COUNTS, byLinkName: {} },
            datagram: {
                applied: UNIMPAIRED,
                total: { ...NO_COUNTS, offered: { units: 5, bytes: 500 }, lost: { units: 5, bytes: 500 } },
                byLinkName: {
                    'first-seen-2>receiver#1': NO_COUNTS,
                    'receiver>first-seen-2#1': NO_COUNTS,
                    'first-seen-1>first-seen-1#1:back': NO_COUNTS,
                    'sender>unregistered-2#3': NO_COUNTS
                },
                stallDropped: NOTHING
            },
            standInOwnerLabels: ['sender', 'unregistered-1', 'unregistered-2', 'first-seen-3'],
            standInFailures: ['10.0.0.300 is not an IPv4 address', 'the relay had closed']
        });

        expect(validateAlmLaneNetworkRelayTraffic(traffic, carrier)).toEqual([
            NO_STREAM_BYTES,
            NO_DATAGRAM_PACKETS,
            'a UDP port got no stand-in: 10.0.0.300 is not an IPv4 address',
            'a UDP port got no stand-in: the relay had closed',
            'no page registered the UDP ports of unregistered-1, unregistered-2, first-seen-3, first-seen-2, first-seen-1: ' +
            'a page ran without the relay\'s script'
        ]);
    });
});
