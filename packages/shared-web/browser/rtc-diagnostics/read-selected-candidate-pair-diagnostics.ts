import type {
    RallarRtcCandidateDiagnostics,
    RallarRtcCandidatePairDiagnostics
} from '@shared-web/browser/rtc-diagnostics/rallar-rtc-diagnostics-contracts.ts';

/** The fields read here of a browser's transport, candidate pair and candidate rows; each row states its own type's. */
interface RtcStatsRow extends RTCStats {
    readonly selectedCandidatePairId?: string;
    readonly state?: string;
    readonly nominated?: boolean;
    readonly selected?: boolean;
    readonly localCandidateId?: string;
    readonly remoteCandidateId?: string;
    readonly currentRoundTripTime?: number;
    readonly availableOutgoingBitrate?: number;
    readonly bytesSent?: number;
    readonly bytesReceived?: number;
    readonly candidateType?: string;
    readonly protocol?: string;
    readonly address?: string;
    readonly ip?: string;
    readonly port?: number;
    readonly relayProtocol?: string;
    readonly networkType?: string;
    readonly url?: string;
}

export async function readSelectedCandidatePairDiagnostics(
    pc: RTCPeerConnection | undefined
): Promise<RallarRtcCandidatePairDiagnostics | undefined> {
    if (!pc || typeof pc.getStats !== 'function') {
        return undefined;
    }

    const byId = new Map<string, RtcStatsRow>();
    (await pc.getStats()).forEach((row: RtcStatsRow) => byId.set(row.id, row));
    const pair = resolveSelectedPair(byId);
    if (!pair) {
        return undefined;
    }

    const { localCandidateId, remoteCandidateId } = pair;
    const local = toCandidateDiagnostics(localCandidateId === undefined ? undefined : byId.get(localCandidateId));
    const remote = toCandidateDiagnostics(remoteCandidateId === undefined ? undefined : byId.get(remoteCandidateId));
    return {
        id: pair.id,
        state: pair.state,
        nominated: pair.nominated,
        selected: pair.selected,
        currentRoundTripTime: pair.currentRoundTripTime,
        availableOutgoingBitrate: pair.availableOutgoingBitrate,
        bytesSent: pair.bytesSent,
        bytesReceived: pair.bytesReceived,
        local,
        remote,
        usesRelay: local?.candidateType === 'relay' || remote?.candidateType === 'relay'
    };
}

/**
 * After Chromium moves to a better pair both have succeeded and both stay nominated: only the transport names the one in
 * use. A pair's own marks choose where no transport does.
 */
function resolveSelectedPair(byId: ReadonlyMap<string, RtcStatsRow>): RtcStatsRow | undefined {
    const rows = [...byId.values()];
    const named = rows.find((row) => row.type === 'transport' && row.selectedCandidatePairId !== undefined)
        ?.selectedCandidatePairId;
    return named !== undefined
        ? byId.get(named)
        : rows.find((row) =>
            row.type === 'candidate-pair' &&
            (row.selected === true || row.nominated === true || row.state === 'succeeded')
        );
}

function toCandidateDiagnostics(row: RtcStatsRow | undefined): RallarRtcCandidateDiagnostics | undefined {
    return row && {
        id: row.id,
        candidateType: row.candidateType,
        protocol: row.protocol,
        address: row.address,
        ip: row.ip,
        port: row.port,
        relayProtocol: row.relayProtocol,
        networkType: row.networkType,
        url: row.url
    };
}
