import type { NetworkImpairmentLinkCounts } from '../../../../network-impairment/create-network-impairment-link.ts';
import type { AlmConformanceCarrier } from '../alm-conformance-carriers.ts';
import type { AlmLaneNetworkRelayParameters } from './decode-alm-lane-network-relay-parameters.ts';

/** What one relay's links did, as a JSON file holds it. */
export interface AlmLaneNetworkRelayCounts {
    /** Every link of the run, those of connections that have ended among them. */
    readonly total: NetworkImpairmentLinkCounts;
    /** Each link that could still carry a unit when the counts were read, by its name. */
    readonly byLinkName: Readonly<Record<string, NetworkImpairmentLinkCounts>>;
}

/** What the relays of one family run carried, read while the family's pages were still open. */
export interface AlmLaneNetworkRelayTraffic {
    readonly parameters: AlmLaneNetworkRelayParameters;
    /** The connections to the API; a link is `<n>:client>upstream` or `<n>:upstream>client`. */
    readonly stream: AlmLaneNetworkRelayCounts;
    /** The pages' peer connections; a link is `<source endpoint name>><destination endpoint name>`. */
    readonly datagram: AlmLaneNetworkRelayCounts;
    /**
     * The name of each UDP port the pages' candidates named and a stand-in was opened for, in the order they opened:
     * `<role>/pc<n>/c<m>`, or `unregistered-<n>` for a port no page registered.
     */
    readonly standInEndpointNames: readonly string[];
    /** Why a port got no stand-in, one text per port; its peer connection cannot connect. */
    readonly standInFailures: readonly string[];
}

const UNREGISTERED_ENDPOINT_NAME_PREFIX = 'unregistered-';

/**
 * Every reason the traffic does not show the carrier's path going through the relays; none when it does. The API's
 * connections must have passed bytes on for every carrier. A carrier that uses RTC must also have passed packets on,
 * with a stand-in for every port and every port registered by its own page: a port no page registered is a page
 * that ran without the relay's script, whose own sends go straight to its peer.
 */
export function validateAlmLaneNetworkRelayTraffic(
    traffic: AlmLaneNetworkRelayTraffic,
    carrier: AlmConformanceCarrier
): readonly string[] {
    const streamIssues = traffic.stream.total.released.bytes > 0
        ? []
        : ['the stream relay passed no byte on: the pages did not reach the API through it'];
    if (carrier === 'ws') {
        return streamIssues;
    }
    const unregistered = traffic.standInEndpointNames
        .filter((endpointName) => endpointName.startsWith(UNREGISTERED_ENDPOINT_NAME_PREFIX));
    return [
        ...streamIssues,
        ...(traffic.datagram.total.released.units > 0
            ? []
            : ['the datagram relay passed no packet on: no peer connection sent through it']),
        ...traffic.standInFailures.map((failure) => `a UDP port got no stand-in: ${failure}`),
        ...(unregistered.length === 0 ? [] : [
            `no page registered the UDP ports of ${unregistered.join(', ')}: a page ran without the relay's script`
        ])
    ];
}
