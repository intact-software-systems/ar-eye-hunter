import {
    isApiJsonObject,
    type ApiJsonValue
} from '../../../packages/shared/api/api-json-value.ts';

import { isSafeApiTimingIdentity } from './to-safe-api-ws-receipt-observation.ts';

/** One end's report that its link to a peer process came up or went down. */
export interface RecordedReplicaLinkChange {
    /** When the recorder read the line; the API's log line has no time of its own. */
    readonly recordedAtEpochMs: number;
    readonly peerStreamId: string;
    readonly status: 'up' | 'down';
    /** Why the link is down; undefined while it is up. */
    readonly reason: string | undefined;
}

/** The change a line of the API's log reports; undefined for any other line. */
export function toRecordedReplicaLinkChange(
    line: string,
    recordedAtEpochMs: number
): RecordedReplicaLinkChange | undefined {
    if (!line.includes('"api-v1.replica-link"')) {
        return undefined;
    }
    const value = parseLine(line);
    if (!isApiJsonObject(value) || value.event !== 'api-v1.replica-link') {
        return undefined;
    }
    const { peerStreamId, status, reason } = value;
    if (!isSafeApiTimingIdentity(peerStreamId)) {
        return undefined;
    }
    if (status === 'up') {
        return { recordedAtEpochMs, peerStreamId, status, reason: undefined };
    }
    return status === 'down' && typeof reason === 'string' && /^[a-z-]{1,32}$/.test(reason)
        ? { recordedAtEpochMs, peerStreamId, status, reason }
        : undefined;
}

function parseLine(line: string): ApiJsonValue {
    try {
        return JSON.parse(line);
    }
    catch {
        return null;
    }
}
