import {
    RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES,
    RALLAR_ROUTE_ID_MAX_LENGTH
} from '../api/rallar-validation.ts';
import { computeUtf8ByteLength } from '../encoding/compute-utf8-byte-length.ts';
import { Either } from '../resilience/Either.ts';

export const AL_MESSAGE_RESOURCE_LIMITS = {
    envelopeBytes: 128 * 1024,
    payloadBytes: RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES,
    routeIdCharacters: RALLAR_ROUTE_ID_MAX_LENGTH,
    collectionEntries: 256,
    /**
     * RTC routing input: a relay never forwards to a visited peer. Past this cap the newest siblings fall
     * away and are relayed to redundantly; termination never depends on it, because a peer answers every
     * sender of a duplicate copy with its own ACK.
     */
    visitedPeers: 64,
    hops: 64,
    repairWindow: 256,
    /** The most disjoint missing ranges a `repairWindow` can hold: every other sequence missing. */
    repairRanges: 128,
    /** The sequences one execution of a repair hint retransmits; the rest is re-committed as one follow-up hint. */
    repairPageMessages: 32,
    bufferedMessages: 256,
    bufferedBytes: 1024 * 1024,
    /**
     * How long a receiver waits before each renewal of a sequence still missing: the first after it went missing, each
     * later one after the previous renewal. A request numbered `n` waits `gapRenewalIntervalsMs[n - 2]`.
     */
    gapRenewalIntervalsMs: [1_000, 2_000, 4_000],
    /** The most each interval is stretched, by a factor each receiver draws once, so receivers behind one gap spread. */
    gapRenewalMaxStretch: 1.5,
    /**
     * How late the lane may run any one renewal and a receiver still count on it: a later arrival leaves a standing
     * gap to a renewal only when that renewal is due more than this before its timer expires. Each renewal is due its
     * interval after the one before it was due, so the lateness of earlier runs does not count against it. The margin
     * also has to hold the claim of the gap NACK the renewal writes, whose row expires with the renewal (D1101).
     */
    gapRenewalClaimMarginMs: 100
} as const;

/**
 * The most relays a gap NACK may pass toward its origin, which the wire carries and each relay spends one of. The
 * overlay planner bounds a layout's degree, not its depth, so a layout's longest line runs through every session of a
 * room at the RTC room limit: the origin and `collectionEntries` recipients, with all but the last one relaying.
 */
export const AL_GAP_NACK_RELAY_HOP_LIMIT = AL_MESSAGE_RESOURCE_LIMITS.collectionEntries - 1;

/**
 * The relays a leaf grants its gap NACK in a room of `liveSessionCount` sessions. Layouts that disagree during a reshape
 * route it along no one layout, so only the room's size bounds its path: one fewer than its sessions, and never above
 * the wire limit. A cycle spends the grant, so a smaller room pays fewer forwards for one.
 */
export function computeALGapNackRelayHops(liveSessionCount: number): number {
    return Math.min(AL_GAP_NACK_RELAY_HOP_LIMIT, Math.max(0, liveSessionCount - 1));
}

/**
 * The relay hops a relay's forward of a gap NACK carries: one fewer than it received, and never more than one fewer than
 * its own grant for the message's room, so a child that claims more than its room allows is bounded at its first relay.
 * Below zero, the relay forwards nothing.
 */
export function computeALRelayedGapNackHops(receivedHops: number, relayGrant: number): number {
    return Math.min(receivedHops, relayGrant) - 1;
}

/** An arrival's own gap report carries 1, so a receiver's first renewal of it carries 2. */
export const AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER = 2;

/** A number a renewal may carry: an integer from the first renewal's to the one each interval's renewal reaches. */
export function isALGapRenewalRequestNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER &&
        value < AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER + AL_MESSAGE_RESOURCE_LIMITS.gapRenewalIntervalsMs.length;
}

/** Byte policy is selected by a trusted protocol owner, never by envelope fields. */
export interface ALMessageByteLimits {
    readonly envelopeBytes: number;
    readonly payloadBytes: number;
}

export interface ALMessageResourceIssue {
    readonly code: 'malformed' | 'oversized';
    readonly message: string;
}

const NON_ASCII_CHARACTER = /[^\x00-\x7f]/u;

interface ALMessageValue {
    readonly value: unknown;
    readonly location: ALMessageResourceLocation;
}

interface ALMessageValueSize {
    readonly bytes: number;
    readonly children: readonly ALMessageValue[];
}

type ALMessageMeasurement =
    | { readonly kind: 'value'; readonly entry: ALMessageValue; }
    | { readonly kind: 'exit'; readonly value: object; };

type ALMessageResourceLocation =
    | 'envelope'
    | 'route'
    | 'route-identifier'
    | 'payload'
    | 'payload-json'
    | 'constraints'
    | 'hop-budget'
    | 'diagnostics'
    | 'visited-peers'
    | 'other';

export function validateSerializedALMessageSize(
    serialized: string,
    byteLimits: ALMessageByteLimits = AL_MESSAGE_RESOURCE_LIMITS
): readonly ALMessageResourceIssue[] {
    if (!isValidALMessageByteLimits(byteLimits)) {
        return [{ code: 'malformed', message: 'AL envelope byte policy is invalid' }];
    }
    return exceedsUtf8Limit(serialized, byteLimits.envelopeBytes)
        ? [{ code: 'oversized', message: 'AL envelope exceeds the byte limit' }]
        : [];
}

/** Counts JSON bytes without invoking getters/toJSON or recursively visiting untrusted objects. */
export function validateALMessageResourceLimits(
    value: unknown,
    byteLimits: ALMessageByteLimits = AL_MESSAGE_RESOURCE_LIMITS
): readonly ALMessageResourceIssue[] {
    if (!isValidALMessageByteLimits(byteLimits)) {
        return [{ code: 'malformed', message: 'AL envelope byte policy is invalid' }];
    }
    try {
        const measured = computeALMessageEnvelopeBytes(value, byteLimits);
        return measured.left ? [measured.left] : [];
    }
    catch {
        return [{ code: 'malformed', message: 'AL envelope cannot be inspected as plain JSON' }];
    }
}

/**
 * The envelope's JSON bytes in UTF-8, walked without invoking getters or `toJSON`; past a limit, the issue.
 * A value it cannot inspect as plain data (a revoked proxy) throws, which `validateALMessageResourceLimits`
 * states as `malformed`; a caller measuring an envelope a decoder already accepted never meets it.
 */
export function computeALMessageEnvelopeBytes(
    value: unknown,
    byteLimits: ALMessageByteLimits = AL_MESSAGE_RESOURCE_LIMITS
): Either<ALMessageResourceIssue, number> {
    const pending: ALMessageMeasurement[] = [{ kind: 'value', entry: { value, location: 'envelope' } }];
    const ancestors = new Set<object>();
    let bytes = 0;
    while (pending.length > 0) {
        const current = pending.pop()!;
        if (current.kind === 'exit') {
            ancestors.delete(current.value);
            continue;
        }
        const measured = computeALMessageValueSize(current.entry, byteLimits);
        if (measured.left) {
            return Either.ofLeft(measured.left);
        }
        const size = measured.right!;
        bytes += size.bytes;
        if (bytes > byteLimits.envelopeBytes) {
            return Either.ofLeft({ code: 'oversized', message: 'AL envelope exceeds the byte limit' });
        }
        const object = current.entry.value;
        if (object !== null && typeof object === 'object') {
            if (ancestors.has(object)) {
                return Either.ofLeft({ code: 'malformed', message: 'AL envelope contains a cycle' });
            }
            ancestors.add(object);
            pending.push({ kind: 'exit', value: object });
        }
        for (const child of size.children) {
            pending.push({ kind: 'value', entry: child });
        }
    }
    return Either.ofRight(bytes);
}

function computeALMessageValueSize(
    entry: ALMessageValue,
    byteLimits: ALMessageByteLimits
): Either<ALMessageResourceIssue, ALMessageValueSize> {
    if (typeof entry.value === 'string') {
        const issues = validateALMessageString(entry.value, entry.location, byteLimits);
        if (issues.length > 0) {
            return Either.ofLeft(issues[0]);
        }
        return Either.ofRight({ bytes: computeJsonStringByteLength(entry.value), children: [] });
    }
    if (entry.value === null || typeof entry.value === 'boolean' || typeof entry.value === 'number') {
        if (typeof entry.value === 'number' && !Number.isFinite(entry.value)) {
            return Either.ofLeft({ code: 'malformed', message: 'AL envelope contains a non-finite number' });
        }
        if (
            entry.location === 'hop-budget' && typeof entry.value === 'number' &&
            entry.value > AL_MESSAGE_RESOURCE_LIMITS.hops
        ) {
            return Either.ofLeft({ code: 'oversized', message: 'AL hop budget exceeds the limit' });
        }
        return Either.ofRight({ bytes: JSON.stringify(entry.value).length, children: [] });
    }
    if (entry.value === null || typeof entry.value !== 'object') {
        return Either.ofLeft({ code: 'malformed', message: 'AL envelope contains a non-JSON value' });
    }
    return computeALMessageCollectionSize(entry.value, entry.location, byteLimits);
}

function computeALMessageCollectionSize(
    value: object,
    location: ALMessageResourceLocation,
    byteLimits: ALMessageByteLimits
): Either<ALMessageResourceIssue, ALMessageValueSize> {
    const array = Array.isArray(value);
    if (Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype)) {
        return Either.ofLeft({ code: 'malformed', message: 'AL envelope collections must be plain JSON values' });
    }
    const limit = location === 'visited-peers'
        ? AL_MESSAGE_RESOURCE_LIMITS.visitedPeers
        : AL_MESSAGE_RESOURCE_LIMITS.collectionEntries;
    if (array && value.length > limit) {
        return Either.ofLeft({
            code: 'oversized',
            message: `AL ${location === 'visited-peers' ? 'visited peers' : 'collection'} exceeds the entry limit`
        });
    }
    const keys = Reflect.ownKeys(value).filter((key) => !array || key !== 'length');
    if (keys.length > limit) {
        return Either.ofLeft({ code: 'oversized', message: 'AL collection exceeds the entry limit' });
    }
    if (array && keys.length !== value.length) {
        return Either.ofLeft({ code: 'malformed', message: 'AL arrays must contain only dense indexed elements' });
    }
    const children: ALMessageValue[] = [];
    let bytes = 2;
    for (const key of keys) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (typeof key !== 'string' || !descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
            return Either.ofLeft({ code: 'malformed', message: 'AL fields must be enumerable data properties' });
        }
        if (array && key !== String(children.length)) {
            return Either.ofLeft({ code: 'malformed', message: 'AL arrays must contain only dense indexed elements' });
        }
        if (!array && descriptor.value === undefined) {
            continue;
        }
        if (exceedsUtf8Limit(key, byteLimits.envelopeBytes)) {
            return Either.ofLeft({ code: 'oversized', message: 'AL envelope key exceeds the byte limit' });
        }
        bytes += (array ? 0 : computeJsonStringByteLength(key) + 1) + (children.length > 0 ? 1 : 0);
        children.push({
            value: descriptor.value,
            location: array ? 'other' : resolveALMessageResourceLocation(location, key)
        });
    }
    return Either.ofRight({ bytes, children });
}

function validateALMessageString(
    value: string,
    location: ALMessageResourceLocation,
    byteLimits: ALMessageByteLimits
): readonly ALMessageResourceIssue[] {
    if (location === 'route-identifier' && value.length > AL_MESSAGE_RESOURCE_LIMITS.routeIdCharacters) {
        return [{ code: 'oversized', message: 'AL route identifier exceeds the character limit' }];
    }
    if (exceedsUtf8Limit(value, byteLimits.envelopeBytes)) {
        return [{ code: 'oversized', message: 'AL envelope string exceeds the byte limit' }];
    }
    if (location !== 'payload-json') {
        return [];
    }
    if (exceedsUtf8Limit(value, byteLimits.payloadBytes)) {
        return [{ code: 'oversized', message: 'AL payload exceeds the byte limit' }];
    }
    try {
        JSON.parse(value);
        return [];
    }
    catch {
        return [{ code: 'malformed', message: 'AL payload must contain valid JSON' }];
    }
}

function resolveALMessageResourceLocation(parent: ALMessageResourceLocation, key: string): ALMessageResourceLocation {
    if (
        parent === 'envelope' &&
        (key === 'route' || key === 'payload' || key === 'constraints' || key === 'diagnostics')
    ) {
        return key;
    }
    if (parent === 'route' && (key === 'topicId' || key === 'contextId' || key === 'resourceId')) {
        return 'route-identifier';
    }
    if (parent === 'payload' && key === 'resource') {
        return 'payload-json';
    }
    if (parent === 'constraints' && key === 'ttlHops') {
        return 'hop-budget';
    }
    return parent === 'diagnostics' && key === 'visitedPeerIds' ? 'visited-peers' : 'other';
}

function exceedsUtf8Limit(value: string, limit: number): boolean {
    if (value.length > limit) {
        return true;
    }
    // UTF-8 needs at most three bytes per UTF-16 code unit, including lone surrogates.
    if (value.length * 3 <= limit || !NON_ASCII_CHARACTER.test(value)) {
        return false;
    }
    return computeUtf8ByteLength(value) > limit;
}

function computeJsonStringByteLength(value: string): number {
    const serialized = JSON.stringify(value);
    return NON_ASCII_CHARACTER.test(serialized) ? computeUtf8ByteLength(serialized) : serialized.length;
}

function isValidALMessageByteLimits(byteLimits: ALMessageByteLimits): boolean {
    return Number.isSafeInteger(byteLimits.envelopeBytes) &&
        Number.isSafeInteger(byteLimits.payloadBytes) &&
        byteLimits.payloadBytes > 0 && byteLimits.envelopeBytes >= byteLimits.payloadBytes;
}
