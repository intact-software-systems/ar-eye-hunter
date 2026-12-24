import type {
    RallarBlackBoxRtcPaths,
    RallarBlackBoxRtcPeerPath
} from '@shared-test/rallar-bb-test/runtime/runtime-stats-contracts.ts';
import type {
    RallarRtcDiagnostics,
    RallarRtcPeerDiagnostics
} from '@shared-web/browser/rtc-diagnostics/rallar-rtc-diagnostics-contracts.ts';

/** Names each field it keeps: the diagnostics beside them hold the candidates' addresses and the TURN server's name. */
export function toBlackBoxRallarRtcPaths(
    { sessionId, peers }: Pick<RallarRtcDiagnostics, 'sessionId' | 'peers'>
): RallarBlackBoxRtcPaths {
    return { sessionId, peers: peers.map(toPeerPath) };
}

function toPeerPath(
    { peerId, connection, selectedCandidatePair }: RallarRtcPeerDiagnostics
): RallarBlackBoxRtcPeerPath {
    return {
        peerId,
        connectionState: connection.connectionState,
        candidatePairId: selectedCandidatePair?.id,
        localCandidateType: selectedCandidatePair?.local?.candidateType,
        remoteCandidateType: selectedCandidatePair?.remote?.candidateType,
        bytesSent: selectedCandidatePair?.bytesSent,
        bytesReceived: selectedCandidatePair?.bytesReceived
    };
}
