import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { Either } from '@shared/resilience/Either.ts';

import { decodeJsonWireValue, type JsonWireObject, type JsonWireValue } from '../../protocol/json-wire-identity.ts';
import {
    hasExactNoticeWireKeys,
    isNonEmptyNoticeWireString,
    isNoticeWireRecord
} from '../../queue-pubsub/is-notice-wire-record.ts';
import { MAX_LIVE_WS_NOTICE_BYTES } from '../../queue-pubsub/live-ws-notice.ts';

const CLAIM_KEYS = ['kind', 'version', 'channel', 'sessionId', 'generationVersion', 'awaitedHolderIds'];
const RELEASE_KEYS = [
    'kind',
    'version',
    'channel',
    'sessionId',
    'holderId',
    'belowGenerationVersion',
    'awaitedHolderIds'
];

/** A session's newer connection: every process stops its older ones, and each awaited holder answers with a release. */
export interface SessionRouteClaim {
    readonly kind: 'session-route-claim';
    readonly sessionId: string;
    readonly generationVersion: number;
    readonly awaitedHolderIds: readonly string[];
}

/** The holder serves no connection of the session older than the version, and will not start one. */
export interface SessionRouteRelease {
    readonly kind: 'session-route-release';
    readonly sessionId: string;
    readonly holderId: string;
    readonly belowGenerationVersion: number;
    /** Holders of still older connections that the releasing process was itself awaiting. */
    readonly awaitedHolderIds: readonly string[];
}

export type SessionRouteNotice = SessionRouteClaim | SessionRouteRelease;

export type SessionRouteWireNotice = SessionRouteNotice & {
    readonly version: 1;
    readonly channel: string;
};

export interface SessionRouteNoticeOversize {
    readonly code: 'oversize';
    readonly bytes: number;
}

export function encodeSessionRouteNotice(
    notice: SessionRouteNotice,
    channel: string
): Either<SessionRouteNoticeOversize, SessionRouteWireNotice> {
    const wire: SessionRouteWireNotice = { ...notice, version: 1, channel };
    const bytes = computeUtf8ByteLength(JSON.stringify(wire));
    return bytes < MAX_LIVE_WS_NOTICE_BYTES ? Either.ofRight(wire) : Either.ofLeft({ code: 'oversize', bytes });
}

/** A session route notice on the expected channel; anything else is not one. */
export function decodeSessionRouteNotice(value: unknown, expectedChannel: string): SessionRouteWireNotice | undefined {
    let wire: JsonWireValue;
    try {
        wire = decodeJsonWireValue(value, 'Session route notice');
    }
    catch {
        return undefined;
    }
    if (!isNoticeWireRecord(wire) || wire.version !== 1 || wire.channel !== expectedChannel) {
        return undefined;
    }
    const notice = toSessionRouteNotice(wire);
    return notice && encodeSessionRouteNotice(notice, expectedChannel).right;
}

function toSessionRouteNotice(wire: JsonWireObject): SessionRouteNotice | undefined {
    const { sessionId, awaitedHolderIds } = wire;
    if (!isNonEmptyNoticeWireString(sessionId) || !isHolderIds(awaitedHolderIds)) {
        return undefined;
    }
    if (wire.kind === 'session-route-claim') {
        const { generationVersion } = wire;
        return hasExactNoticeWireKeys(wire, CLAIM_KEYS) && isGenerationVersion(generationVersion)
            ? { kind: wire.kind, sessionId, generationVersion, awaitedHolderIds }
            : undefined;
    }
    if (wire.kind === 'session-route-release') {
        const { holderId, belowGenerationVersion } = wire;
        return hasExactNoticeWireKeys(wire, RELEASE_KEYS) && isNonEmptyNoticeWireString(holderId) &&
                isGenerationVersion(belowGenerationVersion)
            ? { kind: wire.kind, sessionId, holderId, belowGenerationVersion, awaitedHolderIds }
            : undefined;
    }
    return undefined;
}

function isHolderIds(value: JsonWireValue): value is readonly string[] {
    return Array.isArray(value) && value.every(isNonEmptyNoticeWireString) && new Set(value).size === value.length;
}

function isGenerationVersion(value: JsonWireValue): value is number {
    return Number.isSafeInteger(value) && Number(value) >= 1;
}
