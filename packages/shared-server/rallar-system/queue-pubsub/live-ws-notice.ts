import { isRoomScopedALMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALInboundMessageReference } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { ClientPrincipalRef } from '@shared/api/client-types.ts';
import type { GroupRef, GroupScope } from '@shared/api/group-types.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { decodeJsonWireValue, type JsonWireValue } from '../protocol/json-wire-identity.ts';
import { decodeLiveWsNoticeShape } from './decode-live-ws-notice-shape.ts';

export const MAX_LIVE_WS_NOTICE_BYTES = 8_000;
// The AL envelope is already bounded at 128 KiB. An inline notice also carries its frozen audience and room generations.
export const MAX_FRAGMENTED_LIVE_WS_NOTICE_BYTES = 256 * 1024;

/** A server topic's room audience: each recipient session with the connection generation admission captured. */
export interface GenerationRoomLiveWsAudience {
    readonly mode: 'generation-room';
    readonly groupRef: GroupRef;
    readonly recipientSessionIds: readonly string[];
    readonly generations: Readonly<Record<string, string>>;
}

export type LiveWsAudience =
    | GenerationRoomLiveWsAudience
    | { readonly mode: 'room'; readonly groupRef: GroupRef; readonly recipientSessionIds: readonly string[]; }
    | { readonly mode: 'peer'; readonly recipientSessionIds: readonly string[]; }
    | {
        readonly mode: 'principal';
        readonly principalRef: ClientPrincipalRef;
        readonly recipientSessionIds: readonly string[];
    }
    | { readonly mode: 'broad'; readonly targetMode: 'all'; }
    | { readonly mode: 'broad'; readonly targetMode: 'world'; };

export interface LiveWsInboundReference {
    readonly namespace: string;
    readonly reference: ALInboundMessageReference;
}

interface LiveWsNoticeBase {
    readonly kind: 'live-ws';
    readonly version: 1;
    readonly channel: string;
    readonly publisherId: string;
    readonly expiresAtMs: number;
}

/** The one audience a notice carries without a scope: the server's `all`, which crosses every scope. */
type UnscopedLiveWsAudience = Extract<LiveWsAudience, { readonly targetMode: 'all'; }>;
type ScopedLiveWsAudience = Exclude<LiveWsAudience, UnscopedLiveWsAudience>;
/** The listed audiences a receiving process rebuilds from the stored row; a principal audience travels only inline. */
type KeyedListedLiveWsAudienceMode = Extract<LiveWsAudience['mode'], 'room' | 'peer'>;

export type LiveWsNotice =
    | (LiveWsNoticeBase & {
        readonly delivery: 'inline';
        readonly audience: UnscopedLiveWsAudience;
        readonly scope?: never;
        readonly message: ALMessage;
    })
    | (LiveWsNoticeBase & {
        readonly delivery: 'inline';
        readonly scope: GroupScope;
        readonly audience: ScopedLiveWsAudience;
        readonly message: ALMessage;
    })
    | (LiveWsNoticeBase & {
        readonly delivery: 'inbound-key';
        readonly audienceMode: 'broad';
        readonly targetMode: 'all';
        readonly scope?: never;
        readonly inbound: LiveWsInboundReference;
    })
    | (LiveWsNoticeBase & {
        readonly delivery: 'inbound-key';
        readonly audienceMode: 'broad';
        readonly targetMode: 'world';
        readonly scope: GroupScope;
        readonly inbound: LiveWsInboundReference;
    })
    | (LiveWsNoticeBase & {
        readonly delivery: 'inbound-key';
        readonly scope: GroupScope;
        readonly audienceMode: KeyedListedLiveWsAudienceMode;
        readonly inbound: LiveWsInboundReference;
    });

export interface LiveWsPublicationBase {
    readonly channel: string;
    readonly publisherId: string;
    readonly expiresAtMs: number;
    readonly message: ALMessage;
    readonly inbound?: LiveWsInboundReference;
}

export type LiveWsPublicationInput =
    | (LiveWsPublicationBase & {
        readonly audience: UnscopedLiveWsAudience;
        readonly scope?: never;
    })
    | (LiveWsPublicationBase & {
        readonly audience: ScopedLiveWsAudience;
        readonly scope: GroupScope;
    });

export type EncodeLiveWsNoticeResult =
    | {
        readonly kind: 'inline' | 'inbound-key' | 'fragmented';
        readonly serialized: string;
        readonly notice: LiveWsNotice;
    }
    | { readonly kind: 'oversize'; readonly inlineBytes: number; readonly keyBytes: number | undefined; };

export interface LiveWsNoticeTransport {
    publish(notice: LiveWsNotice): Promise<void>;
    /** Request canonical recovery after LISTEN, resubscription or a detected incomplete private transfer. */
    subscribe(
        channel: string,
        onNotice: (notice: LiveWsNotice) => Promise<void> | void,
        onSubscribed?: () => void,
        onExpired?: (notice: LiveWsNotice) => void
    ): Promise<void>;
}

interface EncodedLiveWsNotice {
    readonly serialized: string;
    readonly notice: LiveWsNotice;
}

export function encodeLiveWsNotice(input: LiveWsPublicationInput): EncodeLiveWsNoticeResult {
    if (input.audience.mode === 'broad' && input.audience.targetMode === 'all' && Object.hasOwn(input, 'scope')) {
        throw new TypeError('An all live WS notice cannot carry a scope.');
    }
    const inlineEncoded = toEncodedLiveWsNotice(toInlineLiveWsNotice(input), input.channel);
    const inlineBytes = computeUtf8ByteLength(inlineEncoded.serialized);
    if (inlineBytes < MAX_LIVE_WS_NOTICE_BYTES) {
        return { kind: 'inline', ...inlineEncoded };
    }

    // A live-only publication with no stored row, or a room snapshot, which keeps its generation fence only inline.
    if (input.inbound === undefined || input.audience.mode === 'generation-room') {
        return inlineBytes <= MAX_FRAGMENTED_LIVE_WS_NOTICE_BYTES
            ? { kind: 'fragmented', ...inlineEncoded }
            : { kind: 'oversize', inlineBytes, keyBytes: undefined };
    }
    if (!hasKeyForm(input)) {
        return { kind: 'oversize', inlineBytes, keyBytes: undefined };
    }
    if (
        input.inbound.reference.senderId !== input.message.id.senderId ||
        input.inbound.reference.msgId !== input.message.id.msgId
    ) {
        throw new TypeError('Live WS inbound reference does not identify the final message.');
    }
    const keyEncoded = toEncodedLiveWsNotice(toKeyLiveWsNotice(input, input.inbound), input.channel);
    const keyBytes = computeUtf8ByteLength(keyEncoded.serialized);
    if (keyBytes >= MAX_LIVE_WS_NOTICE_BYTES) {
        return { kind: 'oversize', inlineBytes, keyBytes };
    }
    return { kind: 'inbound-key', ...keyEncoded };
}

function toInlineLiveWsNotice(input: LiveWsPublicationInput): LiveWsNotice {
    const base = toLiveWsNoticeBase(input);
    if (input.audience.mode === 'broad' && input.audience.targetMode === 'all') {
        return { ...base, delivery: 'inline', audience: input.audience, message: input.message };
    }
    if (input.scope === undefined) {
        throw new TypeError('Scoped live WS notice requires a scope.');
    }
    return { ...base, scope: input.scope, delivery: 'inline', audience: input.audience, message: input.message };
}

function toKeyLiveWsNotice(input: LiveWsPublicationInput, inbound: LiveWsInboundReference): LiveWsNotice {
    const base = toLiveWsNoticeBase(input);
    if (input.audience.mode === 'broad' && input.audience.targetMode === 'all') {
        return { ...base, delivery: 'inbound-key', audienceMode: 'broad', targetMode: 'all', inbound };
    }
    if (input.scope === undefined) {
        throw new TypeError('Scoped live WS notice requires a scope.');
    }
    if (input.audience.mode === 'broad') {
        return {
            ...base,
            scope: input.scope,
            delivery: 'inbound-key',
            audienceMode: 'broad',
            targetMode: 'world',
            inbound
        };
    }
    return {
        ...base,
        scope: input.scope,
        delivery: 'inbound-key',
        audienceMode: input.audience.mode === 'peer' ? 'peer' : 'room',
        inbound
    };
}

/**
 * A receiving process rebuilds the audience from the stored row for a room, a broad audience and a unicast a peer key
 * recovers. A principal audience keeps its frozen session list only inline.
 */
function hasKeyForm(input: LiveWsPublicationInput): boolean {
    if (input.audience.mode === 'principal') {
        return false;
    }
    return input.audience.mode !== 'peer' || resolvePeerKeyRecovery(input.message) !== undefined;
}

/**
 * How a receiving process recovers a peer key's addressee, the one rule the publisher and every receiving process read:
 * `sender-scope` for an RTC signal or a unicast that names no room, in the scope its sender authenticated in;
 * `room-admitted` for a room unicast, from the stored send's admitted audience in the room's scope. Undefined for any
 * other message, which has no peer key.
 */
export function resolvePeerKeyRecovery(message: ALMessage): 'sender-scope' | 'room-admitted' | undefined {
    if (message.targets?.mode !== 'unicast') {
        return undefined;
    }
    if (isRtcSignalingMessage(message) || !isRoomScopedALMessage(message)) {
        return 'sender-scope';
    }
    return message.targets.groupRef === undefined ? undefined : 'room-admitted';
}

/** An RTC signal names its topic as both its route and its payload type. */
export function isRtcSignalingMessage(message: ALMessage): boolean {
    return message.route.topicId === AppTopics.rtcSignaling && message.payload.typeId === AppTopics.rtcSignaling;
}

function toLiveWsNoticeBase(input: LiveWsPublicationInput): LiveWsNoticeBase {
    return {
        kind: 'live-ws',
        version: 1,
        channel: input.channel,
        publisherId: input.publisherId,
        expiresAtMs: input.expiresAtMs
    };
}

interface ReceivedLiveNotice {
    readonly value: JsonWireValue | LiveWsNotice;
    readonly expectedChannel: string;
    readonly nowMs: number;
    readonly onExpired: ((notice: LiveWsNotice) => void) | undefined;
}

/** Only an otherwise valid notice can yield an expiration observation. */
export function decodeReceivedLiveWsNotice(
    { value, expectedChannel, nowMs, onExpired }: ReceivedLiveNotice
): LiveWsNotice | undefined {
    if (!onExpired) {
        return decodeLiveWsNotice(value, expectedChannel, nowMs);
    }
    const notice = decodeLiveWsNotice(value, expectedChannel, -1);
    if (notice && notice.expiresAtMs <= nowMs) {
        onExpired(notice);
        return undefined;
    }
    return notice;
}

export function decodeLiveWsNotice(value: unknown, expectedChannel: string, nowMs: number): LiveWsNotice | undefined {
    let serialized: string;
    try {
        decodeJsonWireValue(value, 'Live WS notice');
        serialized = JSON.stringify(value);
    }
    catch {
        return undefined;
    }
    const size = computeUtf8ByteLength(serialized);
    if (size > MAX_FRAGMENTED_LIVE_WS_NOTICE_BYTES) {
        return undefined;
    }
    const notice = decodeLiveWsNoticeShape(value, expectedChannel, nowMs);
    // The transport splits only an inline notice; a key notice is always carried whole.
    return size < MAX_LIVE_WS_NOTICE_BYTES || notice?.delivery === 'inline' ? notice : undefined;
}

function toEncodedLiveWsNotice(
    notice: LiveWsNotice,
    channel: string
): EncodedLiveWsNotice {
    if (Object.hasOwn(notice, 'scope')) {
        decodeJsonWireValue(notice.scope, 'Live WS scope');
    }
    if (notice.delivery === 'inline') {
        decodeJsonWireValue(notice.audience, 'Live WS audience');
        if (decodeALMessageValue(notice.message).left) {
            throw new TypeError('Live WS message is invalid.');
        }
    }
    else {
        decodeJsonWireValue(notice.inbound, 'Live WS inbound reference');
    }
    const jsonClean = JSON.parse(JSON.stringify(notice));
    const decoded = decodeLiveWsNoticeShape(jsonClean, channel, -1);
    if (!decoded) {
        throw new TypeError('Live WS notice is invalid.');
    }
    return { serialized: JSON.stringify(decoded), notice: decoded };
}
