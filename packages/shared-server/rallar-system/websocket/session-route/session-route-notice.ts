import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { Either } from '@shared/resilience/Either.ts';

import { decodeJsonWireValue, type JsonWireObject, type JsonWireValue } from '../../protocol/json-wire-identity.ts';
import {
    hasExactNoticeWireKeys,
    isNonEmptyNoticeWireString,
    isNoticeWireRecord
} from '../../queue-pubsub/is-notice-wire-record.ts';
import { MAX_LIVE_WS_NOTICE_BYTES } from '../../queue-pubsub/live-ws-notice.ts';

const CLAIM_KEYS = ['kind', 'version', 'channel', 'sessionId', 'generationVersion', 'isOpen', 'awaitedHolderIds'];
const RELEASE_KEYS = ['kind', 'version', 'channel', 'sessionId', 'holderId', 'belowGenerationVersion'];

/** A session's newer connection: every process stops its older ones, and each awaited holder answers with a release. */
export interface SessionRouteClaim {
    readonly kind: 'session-route-claim';
    readonly sessionId: string;
    readonly generationVersion: number;
    /** Whether the connection's socket is open as the claim is published: it replaces the older ones either way. */
    readonly isOpen: boolean;
    readonly awaitedHolderIds: readonly string[];
}

/** The holder serves no connection of the session older than the version, and will not start one. */
export interface SessionRouteRelease {
    readonly kind: 'session-route-release';
    readonly sessionId: string;
    readonly holderId: string;
    readonly belowGenerationVersion: number;
}

export type SessionRouteNotice = SessionRouteClaim | SessionRouteRelease;

export type SessionRouteWireNotice = SessionRouteNotice & {
    readonly version: 1;
    readonly channel: string;
};

interface SessionRouteNoticeOversize {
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

/** A session route notice on the expected channel; anything else is not one. Its transport has dropped an oversize payload. */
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
    return notice && { ...notice, version: 1, channel: expectedChannel };
}

function toSessionRouteNotice(wire: JsonWireObject): SessionRouteNotice | undefined {
    const { sessionId } = wire;
    if (!isNonEmptyNoticeWireString(sessionId)) {
        return undefined;
    }
    if (wire.kind === 'session-route-claim') {
        const { generationVersion, isOpen, awaitedHolderIds } = wire;
        return hasExactNoticeWireKeys(wire, CLAIM_KEYS) && isGenerationVersion(generationVersion) &&
                typeof isOpen === 'boolean' && isHolderIds(awaitedHolderIds)
            ? { kind: wire.kind, sessionId, generationVersion, isOpen, awaitedHolderIds }
            : undefined;
    }
    if (wire.kind === 'session-route-release') {
        const { holderId, belowGenerationVersion } = wire;
        return hasExactNoticeWireKeys(wire, RELEASE_KEYS) && isNonEmptyNoticeWireString(holderId) &&
                isGenerationVersion(belowGenerationVersion)
            ? { kind: wire.kind, sessionId, holderId, belowGenerationVersion }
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
