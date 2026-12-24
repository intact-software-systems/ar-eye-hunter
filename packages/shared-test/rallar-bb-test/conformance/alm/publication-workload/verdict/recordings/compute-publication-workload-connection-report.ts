import type { RallarBlackBoxRtcPeerPath } from '../../../../../runtime/runtime-stats-contracts.ts';

import type { PublicationWorkloadStatsSample } from './decode-publication-workload-stats-samples.ts';

/**
 * `direct` and `relayed`: the last path known of a pair that connected. `failed`: a page read it as failed, and none
 * ever as connected. `not-finished`: only read as new, connecting or closed. `not-recorded`: it connected and no
 * reading named its path, or none stated its state.
 */
export type PublicationWorkloadPairPath =
    | 'direct'
    | 'relayed'
    | 'failed'
    | 'not-finished'
    | 'not-recorded';

/** Two agents at least one of whose pages knew the other as an RTC peer, by what both pages' readings say. */
interface PublicationWorkloadBrowserPair {
    readonly between: readonly [string, string];
    readonly path: PublicationWorkloadPairPath;
    readonly relayedAtSomeTime: boolean;
}

export interface PublicationWorkloadConnectionReport {
    /**
     * By name. The members of a tree layout have few, so an absent pair is one no layout asked for, or one that came
     * and went between two readings.
     */
    readonly pairs: readonly PublicationWorkloadBrowserPair[];
    /** The peers no agent's reading named as its own session: which agent each was is unknown, so no pair holds them. */
    readonly unnamedSessions: readonly string[];
}

export function computePublicationWorkloadConnectionReport(
    samples: readonly PublicationWorkloadStatsSample[]
): PublicationWorkloadConnectionReport {
    const agentIdBySession = new Map(
        samples.flatMap(({ agentId, rtcPaths }) =>
            rtcPaths?.sessionId === undefined ? [] : [[rtcPaths.sessionId, agentId]]
        )
    );
    const readings = samples.flatMap(({ agentId, rtcPaths }) =>
        (rtcPaths?.peers ?? []).map((peer) => ({ agentId, peerAgentId: agentIdBySession.get(peer.peerId), peer }))
    );
    // A page whose session changed can still know its earlier one as a peer.
    const paired = readings.flatMap(({ agentId, peerAgentId, peer }) =>
        peerAgentId === undefined || peerAgentId === agentId ? [] : [{ between: toSorted(agentId, peerAgentId), peer }]
    );
    return {
        pairs: [...Map.groupBy(paired, ({ between }) => JSON.stringify(between)).values()]
            .map((pair) => toBrowserPair(pair[0].between, pair.map(({ peer }) => peer)))
            .toSorted((left, right) => left.between.join().localeCompare(right.between.join())),
        unnamedSessions: [
            ...new Set(readings.flatMap(({ peerAgentId, peer }) => peerAgentId === undefined ? [peer.peerId] : []))
        ].toSorted()
    };
}

/**
 * What one agent's own relay carried, both ways, in bytes: the pairs whose local candidate is a relay. The other end
 * counts the same bytes only for a relay of its own, which carries them a second time. `null` for an agent whose page
 * never said how it reaches its peers. It is a lower bound: each candidate pair adds the highest count read of it, so
 * what it carried after its last reading is missing, and so is a reading that names no session or no candidate pair,
 * whose bytes another reading may hold.
 */
export function computePublicationWorkloadRelayedBytes(
    samples: readonly PublicationWorkloadStatsSample[]
): number | null {
    const readings = samples.flatMap(({ rtcPaths }) => rtcPaths === undefined ? [] : [rtcPaths]);
    if (readings.length === 0) {
        return null;
    }
    const highestByPair = new Map<string, number>();
    for (const { sessionId, peers } of readings) {
        for (const { peerId, candidatePairId, localCandidateType, ...bytes } of peers) {
            if (sessionId !== undefined && candidatePairId !== undefined && localCandidateType === 'relay') {
                const pairKey = JSON.stringify([sessionId, peerId, candidatePairId]);
                highestByPair.set(pairKey, Math.max(highestByPair.get(pairKey) ?? 0, toBytes(bytes)));
            }
        }
    }
    return [...highestByPair.values()].reduce((total, bytes) => total + bytes, 0);
}

function toSorted(left: string, right: string): readonly [string, string] {
    return left < right ? [left, right] : [right, left];
}

/** The readings of one pair, by either page, in the order of their time. */
function toBrowserPair(
    between: readonly [string, string],
    readings: readonly RallarBlackBoxRtcPeerPath[]
): PublicationWorkloadBrowserPair {
    const connected = readings.filter(isConnectionShown);
    const paths = connected.flatMap(({ localCandidateType, remoteCandidateType }) => {
        const isRelayed = localCandidateType === 'relay' || remoteCandidateType === 'relay';
        const isNamed = localCandidateType !== undefined && remoteCandidateType !== undefined;
        return isRelayed ? ['relayed' as const] : isNamed ? ['direct' as const] : [];
    });
    return {
        between,
        path: connected.length > 0 ? paths.at(-1) ?? 'not-recorded' : resolveUnconnectedPath(readings),
        relayedAtSomeTime: paths.includes('relayed')
    };
}

/** A connection that failed or closed still shows that it stood once by the bytes on its pair. */
function isConnectionShown(reading: RallarBlackBoxRtcPeerPath): boolean {
    return reading.connectionState === 'connected' || reading.connectionState === 'disconnected' ||
        toBytes(reading) > 0;
}

function resolveUnconnectedPath(readings: readonly RallarBlackBoxRtcPeerPath[]): PublicationWorkloadPairPath {
    const states = readings.flatMap(({ connectionState }) => connectionState === undefined ? [] : [connectionState]);
    if (states.length === 0) {
        return 'not-recorded';
    }
    return states.includes('failed') ? 'failed' : 'not-finished';
}

function toBytes({ bytesSent, bytesReceived }: Pick<RallarBlackBoxRtcPeerPath, 'bytesSent' | 'bytesReceived'>): number {
    return (bytesSent ?? 0) + (bytesReceived ?? 0);
}
