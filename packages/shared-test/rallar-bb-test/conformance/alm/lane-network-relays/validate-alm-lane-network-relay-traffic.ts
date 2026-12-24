import type {
    NetworkImpairmentLinkCounts,
    NetworkImpairmentUnitCount
} from '../../../../network-impairment/create-network-impairment-link.ts';
import type { NetworkImpairment } from '../../../../network-impairment/network-impairment.ts';
import type { AlmConformanceCarrier } from '../alm-conformance-carriers.ts';
import type { AlmLaneNetworkRelayParameters } from './decode-alm-lane-network-relay-parameters.ts';

/** What one relay's links did since its impairment was last set, as a JSON file holds it. */
export interface AlmLaneNetworkRelayCounts {
    /** What the relay did to its traffic when the counts were read: the impairment last set, or a stall since then. */
    readonly applied: NetworkImpairment | 'stalled';
    /** Every link since the impairment was set, those of connections that have ended among them. */
    readonly total: NetworkImpairmentLinkCounts;
    /** Each link that could still carry a unit when the counts were read, by its name. */
    readonly byLinkName: Readonly<Record<string, NetworkImpairmentLinkCounts>>;
}

export interface AlmLaneDatagramRelayCounts extends AlmLaneNetworkRelayCounts {
    /** The packets a stall dropped since the impairment was last set, which no link lost. */
    readonly stallDropped: NetworkImpairmentUnitCount;
}

/** What the relays of one family run carried, read while the family's pages were still open. */
export interface AlmLaneNetworkRelayTraffic {
    /** The relays as the run opened them. */
    readonly parameters: AlmLaneNetworkRelayParameters;
    /**
     * The connections to the API; a link is `<n>:client>upstream` or `<n>:upstream>client`, where n is the place of
     * its connection among those the relay accepted, which differs from run to run and has no part in its schedule.
     */
    readonly stream: AlmLaneNetworkRelayCounts;
    /**
     * The pages' peer connections; a link is `<source role>><destination role>#<n>`, where n counts the connections
     * of the two roles in the order each first carried a packet.
     */
    readonly datagram: AlmLaneDatagramRelayCounts;
    /**
     * The owner of each UDP port the pages' candidates named and a stand-in was opened for, in the order they opened:
     * the role of the page that gathered the port, or `unregistered-<n>` or `first-seen-<n>` for a port no page
     * registered.
     */
    readonly standInOwnerLabels: readonly string[];
    /** Why a port got no stand-in, one text per port; its peer connection cannot connect. */
    readonly standInFailures: readonly string[];
}

/** An owner the endpoints gave a port no page registered before another page was told of it. */
const UNREGISTERED_OWNER_LABEL = /^unregistered-\d+$/u;
/** An owner the datagram relay gave a port no page registered before its packets had waited their time. */
const FIRST_SEEN_OWNER_LABEL = /^first-seen-\d+$/u;

/**
 * Every reason the traffic does not show the carrier's path going through the relays; none when it does. The API's
 * connections must have passed bytes on for every carrier. A carrier that uses RTC must also have passed packets on,
 * with a stand-in for every port and every port registered by its own page: a port no page registered, whether
 * another page was told of it or it sent a packet, is a page that ran without the relay's script, whose own sends go
 * straight to its peer.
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
    const ownerLabels = [
        ...traffic.standInOwnerLabels,
        ...Object.keys(traffic.datagram.byLinkName).flatMap(toLinkOwnerLabels)
    ];
    const unregistered = [...new Set(ownerLabels)]
        .filter((ownerLabel) => UNREGISTERED_OWNER_LABEL.test(ownerLabel) || FIRST_SEEN_OWNER_LABEL.test(ownerLabel));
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

/** The two owners in `<source owner>><destination owner>#<n>`, with or without the `:back` of a link between two ports of one owner. */
function toLinkOwnerLabels(linkName: string): readonly string[] {
    return linkName.replace(/#\d+(:back)?$/u, '').split('>');
}
