import { Either } from '@shared/resilience/Either.ts';

import { decodeNonBlankText, decodeNonNegativeInteger, decodeRecord } from './decode-runtime-result-values.ts';
import type { RallarBlackBoxRtcPaths, RallarBlackBoxRtcPeerPath } from './runtime-stats-contracts.ts';

/** A page's RTC paths, read off page output or a recorded `stats` event; the left names every peer without an id. */
export function decodeRallarBlackBoxRtcPaths(value: unknown): Either<readonly string[], RallarBlackBoxRtcPaths> {
    const { sessionId, peers } = decodeRecord(value);
    if (!Array.isArray(peers)) {
        return Either.ofLeft(['peers is not a list']);
    }
    const paths = peers.map(decodePeerPath);
    const issues = paths.flatMap((path, index) => path === undefined ? [`peers[${index}].peerId is not a name`] : []);
    return issues.length > 0
        ? Either.ofLeft(issues)
        : Either.ofRight({
            sessionId: decodeNonBlankText(sessionId),
            peers: paths.filter((path) => path !== undefined)
        });
}

/** Only the path's own fields: a page that states an address does not carry it into the stats. */
function decodePeerPath(value: unknown): RallarBlackBoxRtcPeerPath | undefined {
    const record = decodeRecord(value);
    const peerId = decodeNonBlankText(record.peerId);
    return peerId === undefined ? undefined : {
        peerId,
        connectionState: decodeNonBlankText(record.connectionState),
        candidatePairId: decodeNonBlankText(record.candidatePairId),
        localCandidateType: decodeNonBlankText(record.localCandidateType),
        remoteCandidateType: decodeNonBlankText(record.remoteCandidateType),
        bytesSent: decodeNonNegativeInteger(record.bytesSent),
        bytesReceived: decodeNonNegativeInteger(record.bytesReceived)
    };
}
