import { Either } from '@shared/resilience/Either.ts';

import { NetworkImpairmentDatagramRelay } from '../../../../network-impairment/network-impairment-datagram-relay.ts';
import type { NetworkImpairmentRelayCounts } from '../../../../network-impairment/network-impairment-relay-links.ts';
import { NetworkImpairmentStreamRelay } from '../../../../network-impairment/network-impairment-stream-relay.ts';
import { RelayedPeerEndpoints } from '../../../../network-impairment/relayed-peer-connections/relayed-peer-endpoints.ts';
import type { AlmLaneNetworkRelayParameters } from './decode-alm-lane-network-relay-parameters.ts';
import type {
    AlmLaneNetworkRelayCounts,
    AlmLaneNetworkRelayTraffic
} from './validate-alm-lane-network-relay-traffic.ts';

export namespace AlmLaneNetworkRelays {
    /** The relay that could not open, and why: the port it listens on is taken, or its impairment was refused. */
    export interface OpenFailure {
        readonly relay: 'stream' | 'datagram';
        readonly reason: string;
    }
}

const LOOPBACK_ADDRESS = '127.0.0.1';

/**
 * The two relays of one lane family run (D1318), from before its first page opens until after its last has closed.
 * The stream relay listens on the port the pages are given as the API's and passes each connection on to the port the
 * API listens on. The datagram relay stands in for the UDP ports of the pages' peer connections, which
 * `initRelayedPeerConnections` rewrites each candidate to with `getPeerEndpoints()`; a browser context without it
 * sends its RTC traffic past the relay.
 */
export class AlmLaneNetworkRelays {
    readonly #parameters: AlmLaneNetworkRelayParameters;
    readonly #streamRelay: NetworkImpairmentStreamRelay;
    readonly #datagramRelay: NetworkImpairmentDatagramRelay;
    readonly #peerEndpoints: RelayedPeerEndpoints;

    private constructor(
        parameters: AlmLaneNetworkRelayParameters,
        streamRelay: NetworkImpairmentStreamRelay,
        datagramRelay: NetworkImpairmentDatagramRelay
    ) {
        this.#parameters = parameters;
        this.#streamRelay = streamRelay;
        this.#datagramRelay = datagramRelay;
        this.#peerEndpoints = RelayedPeerEndpoints.createDefault(datagramRelay);
    }

    /** Both relays open on the loopback address and the machine's elapsed clock; left opened neither. */
    static async open(
        parameters: AlmLaneNetworkRelayParameters
    ): Promise<Either<AlmLaneNetworkRelays.OpenFailure, AlmLaneNetworkRelays>> {
        const datagramRelay = NetworkImpairmentDatagramRelay.createDefault(parameters.datagram);
        const datagram = datagramRelay.right;
        if (datagram === undefined) {
            return Either.ofLeft({ relay: 'datagram', reason: (datagramRelay.left ?? []).join('; ') });
        }
        const streamRelay = await NetworkImpairmentStreamRelay.openDefault({
            impairment: parameters.stream,
            route: {
                listenHost: LOOPBACK_ADDRESS,
                listenPort: parameters.relayListenPort,
                upstreamHost: LOOPBACK_ADDRESS,
                upstreamPort: parameters.apiListenPort
            }
        });
        return streamRelay.mapBoth(
            (failure) => ({
                relay: 'stream' as const,
                reason: failure.kind === 'listen-failed'
                    ? `port ${parameters.relayListenPort} did not open: ${failure.cause.message}`
                    : failure.issues.join('; ')
            }),
            (opened) => new AlmLaneNetworkRelays(parameters, opened, datagram)
        );
    }

    /** What every browser context of the run is given, so its peer connections send through the datagram relay. */
    getPeerEndpoints(): RelayedPeerEndpoints {
        return this.#peerEndpoints;
    }

    /** What the relays carried so far. A stream link is named only while its connection is open. */
    getTraffic(): AlmLaneNetworkRelayTraffic {
        return {
            parameters: this.#parameters,
            stream: toCountsRecord(this.#streamRelay.getCounts()),
            datagram: toCountsRecord(this.#datagramRelay.getCounts()),
            standInEndpointNames: this.#peerEndpoints.getStandIns().map(({ endpointName }) => endpointName),
            standInFailures: this.#peerEndpoints.getStandInFailures().map(toStandInFailureText)
        };
    }

    /** Closes both relays with whatever they hold; resolves when their ports are free. */
    async close(): Promise<void> {
        await Promise.all([this.#streamRelay.close(), this.#datagramRelay.close()]);
    }
}

function toCountsRecord(counts: NetworkImpairmentRelayCounts): AlmLaneNetworkRelayCounts {
    return { total: counts.total, byLinkName: Object.fromEntries(counts.byLinkName) };
}

function toStandInFailureText(failure: NetworkImpairmentDatagramRelay.StandInFailure): string {
    switch (failure.kind) {
        case 'relay-closed':
            return 'the relay had closed';
        case 'real-host-not-ipv4':
            return `${failure.realHost} is not an IPv4 address`;
        case 'endpoint-name-in-use':
            return `the name ${failure.endpointName} already stands for port ${failure.realPort}`;
        case 'bind-failed':
            return `its stand-in did not bind: ${failure.cause.message}`;
    }
}
