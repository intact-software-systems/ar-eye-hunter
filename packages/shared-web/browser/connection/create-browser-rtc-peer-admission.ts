import type { ConnectionCapInboundVerdict } from '@shared/services/group-dial/compute-connection-cap-spend.ts';
import type { WebRtcGroupPeerLedger } from '@shared/services/group-dial/web-rtc-group-peer-ledger.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';

/** The rooms' answers the browser's admission reads; the ledger's retention stays out of its reach. */
type BrowserRtcPeerAdmissionLedger = Pick<
    WebRtcGroupPeerLedger,
    'isPeerDialAllowedByAnyGroup' | 'resolveInboundPeer' | 'hasClosablePeer' | 'admitInboundPeer'
>;

export function createBrowserRtcPeerAdmission(
    ledger: BrowserRtcPeerAdmissionLedger
): WebRtcConnectionService.PeerAdmission {
    return {
        // The answer names a room of the peer (D1256), and the layout that gives one can still be on its way.
        decideOfferToKnownPeer: ({ peerId }) =>
            ledger.isPeerDialAllowedByAnyGroup(peerId)
                ? 'allow'
                : 'retry',
        decideInbound: ({ peerId }, peers) =>
            ledger.isPeerDialAllowedByAnyGroup(peerId)
                ? toInboundPeerCreationDecision(ledger.admitInboundPeer(peerId, peers))
                : 'retry',
        decideInboundAtCap: ({ peerId }, peers) => toPeerCapDecision(ledger, peerId, peers),
        wouldAdmitInboundAtCap: ({ peerId }, peers) =>
            ledger.isPeerDialAllowedByAnyGroup(peerId) &&
            ledger.resolveInboundPeer(peerId, peers) === 'admitted',
        decideOutbound: ({ peerId }) =>
            ledger.isPeerDialAllowedByAnyGroup(peerId)
                ? 'allow'
                : { decision: 'deny', reason: 'stage-layout-mismatch' }
    };
}

/**
 * A peer no room dials yet is held while a peer the cap ranks closable (an early peer, or an edge retained from a
 * replaced layout) could make room for it, so the adoption that names it releases it; with none it is refused. Nothing
 * closes while it is held. The offering side holds none (D1334).
 */
function toPeerCapDecision(
    ledger: BrowserRtcPeerAdmissionLedger,
    peerId: string,
    peers: WebRtcConnectionService.ClosableAdmissionPeers
): WebRtcConnectionService.InboundPeerCreationDecision {
    if (ledger.isPeerDialAllowedByAnyGroup(peerId)) {
        return toInboundPeerCreationDecision(ledger.admitInboundPeer(peerId, peers));
    }
    return ledger.hasClosablePeer(peers)
        ? 'retry'
        : 'deny';
}

function toInboundPeerCreationDecision(
    verdict: ConnectionCapInboundVerdict
): WebRtcConnectionService.InboundPeerCreationDecision {
    switch (verdict) {
        case 'admitted':
            return 'allow';
        case 'held':
            return 'retry';
        case 'refused':
            return 'deny';
    }
}
