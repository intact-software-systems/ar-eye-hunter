import { requireExactKeys, requireRecord, requireString } from '../../api/exact-object-decoding.ts';
import { decodeExactGroupRef } from '../../encoding/decode-exact-group-ref.ts';
import type { ALNackPayload, ALNackRefusedChannel, ALNackRefusedOrigin } from '../al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../al-message-resource-limits.ts';

/** Whatever came later than this is stated as this late. */
export const AL_NONE_KEPT_MAX_LATE_MS = 60_000;

/**
 * The refused channel a `none-kept` NACK names, and any other NACK must not. No relay forwards a `none-kept`, so it also
 * speaks for its own sender, and is addressed to the first origin it names. Throws a `TypeError` for a NACK that breaks
 * either rule.
 */
export function decodeALNackRefusedChannel(
    uncheckedNack: object,
    reason: ALNackPayload['reason']
): Readonly<Partial<Pick<ALNackPayload, 'refusedChannel'>>> {
    const nack = requireRecord(uncheckedNack, 'NACK');
    const isNoneKept = reason === 'none-kept';
    if (Object.hasOwn(nack, 'refusedChannel') !== isNoneKept) {
        throw new TypeError('NACK refused channel is required on none-kept and refused on any other reason');
    }
    if (!isNoneKept) {
        return {};
    }
    const channel = requireRecord(nack.refusedChannel, 'NACK refused channel');
    requireExactKeys(channel, ['groupRef', 'topicId', 'typeId', 'origins'], 'NACK refused channel');
    const origins = decodeRefusedOrigins(channel.origins);
    if (
        nack.originPeerId !== nack.toPeerId || nack.logicalRecipientPeerId !== nack.fromPeerId ||
        nack.toPeerId !== origins[0].peerId
    ) {
        throw new TypeError('A none-kept NACK speaks for its own sender to the origin it is addressed to');
    }
    if (origins.some(({ peerId }) => peerId === nack.fromPeerId)) {
        throw new TypeError('NACK refused channel names its own sender');
    }
    return {
        refusedChannel: {
            groupRef: decodeExactGroupRef(channel.groupRef, 'NACK refused channel'),
            topicId: decodeRouteId(channel.topicId, 'NACK refused channel topicId'),
            typeId: decodeRouteId(channel.typeId, 'NACK refused channel typeId'),
            origins
        }
    };
}

function decodeRefusedOrigins(value: unknown): ALNackRefusedChannel['origins'] {
    const [first, ...others] = Array.isArray(value) ? value : [];
    if (first === undefined || others.length >= AL_MESSAGE_RESOURCE_LIMITS.collectionEntries) {
        throw new TypeError('NACK refused channel names no origin or too many');
    }
    const origins: ALNackRefusedChannel['origins'] = [decodeRefusedOrigin(first), ...others.map(decodeRefusedOrigin)];
    if (new Set(origins.map(({ peerId }) => peerId)).size !== origins.length) {
        throw new TypeError('NACK refused channel names an origin twice');
    }
    return origins;
}

function decodeRefusedOrigin(value: unknown): ALNackRefusedOrigin {
    const origin = requireRecord(value, 'NACK refused channel origin');
    requireExactKeys(origin, ['peerId', 'lateByMs'], 'NACK refused channel origin');
    const { lateByMs } = origin;
    if (
        typeof lateByMs !== 'number' || !Number.isInteger(lateByMs) || lateByMs < 0 ||
        lateByMs > AL_NONE_KEPT_MAX_LATE_MS
    ) {
        throw new TypeError('NACK refused channel origin lateByMs is invalid');
    }
    return { peerId: decodeRouteId(origin.peerId, 'NACK refused channel origin'), lateByMs };
}

function decodeRouteId(value: unknown, label: string): string {
    requireString(value, label);
    if (value.length > AL_MESSAGE_RESOURCE_LIMITS.routeIdCharacters) {
        throw new TypeError('NACK refused channel exceeds the character limit');
    }
    return value;
}
