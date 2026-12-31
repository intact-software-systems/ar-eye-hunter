import { isExclusiveSendInput } from '@shared-web/browser/messages/browser-message-input-validator.ts';
import type {
    RallarMessageSendBase,
    RallarRoomAudienceInput,
    RallarStorageUnavailablePolicy,
    RallarTypedMessageChannelDefinition,
    RallarTypedMessageSendStrategy
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type {
    ALAckMode,
    ALMessage,
    ALPrincipalBroadcastTarget,
    ALReliability
} from '@shared/al-contracts/al-contract.ts';
import type { ALDurabilityAlgo, ALQosPolicyRequest } from '@shared/al-contracts/al-policy.ts';
import type { ALPublicationPolicy } from '@shared/al-contracts/publication/al-publication-policy.ts';
import { toALPrincipalBroadcastTargets } from '@shared/al-contracts/read-al-principal-broadcast-target.ts';
import {
    resolveALChannelSendDefaults,
    type ALChannelPurpose
} from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

/** A typed channel's send policy, copied once from its validated definition when the channel is created. */
export interface BrowserTypedChannelPolicy {
    readonly purpose: ALChannelPurpose;
    readonly access: RallarTypedMessageChannelDefinition['access'];
    readonly durability: ALDurabilityAlgo | undefined;
    readonly onStorageUnavailable: RallarStorageUnavailablePolicy;
    /** Defined exactly on a `live` channel: the policy its sends are staged under. */
    readonly publication: ALPublicationPolicy | undefined;
    /** `edge` on a channel whose sends are numbered at the call and sorted at each receiver. */
    readonly order: RallarTypedMessageChannelDefinition['order'];
}

export interface BrowserMessageSendDefaults {
    readonly ttlMs: number;
    readonly reliability: ALReliability;
    readonly ack: ALAckMode;
    readonly qos: ALQosPolicyRequest | undefined;
}

export interface ToBrowserMessageSendDefaultsInput {
    readonly send: Pick<RallarMessageSendBase<never>, 'ttlMs' | 'reliability' | 'ack' | 'qos'>;
    /** Undefined for a lane send (`messages.rtc.send`, `messages.ws.send`), which keeps today's defaults. */
    readonly channel: BrowserTypedChannelPolicy | undefined;
    readonly hasLogicalAudience: boolean;
    readonly laneTtlMs: number;
}

/** A lane send (`messages.rtc.send`, `messages.ws.send`) names no channel, so storage it cannot use refuses it. */
export function resolveBrowserStorageUnavailablePolicy(
    channel: BrowserTypedChannelPolicy | undefined
): RallarStorageUnavailablePolicy {
    return channel?.onStorageUnavailable ?? 'refuse';
}

export interface BrowserWsOnlySendInput {
    readonly send: Pick<RallarMessageSendBase<never>, 'ownership' | 'qos' | 'reliability'>;
    readonly channel: BrowserTypedChannelPolicy | undefined;
    readonly strategy: RallarTypedMessageSendStrategy;
}

/**
 * Only the WS server arbitrates a claim and passes a fast message on, so RTC carries neither; a granted channel's sends start on RTC
 * under `rtc` and `rtc-with-ws-fallback`, whatever their room shape, and stay on WS under `ws-then-rtc` (D519).
 */
export function isBrowserWsOnlySend(input: BrowserWsOnlySendInput): boolean {
    return input.send.reliability === 'fast' || isExclusiveSendInput(input.send) ||
        (resolveBrowserChannelAccess(input.channel) === 'granted' && input.strategy === 'ws-then-rtc');
}

/** A room send that names its exclusions, its principal or its fixed list, which both carriers send as a broadcast. */
export function isRallarRoomNarrowedAudience(audience: Omit<RallarRoomAudienceInput, 'scope'>): boolean {
    return audience.exceptPeerIds !== undefined || audience.principalId !== undefined ||
        audience.recipientPeerIds !== undefined;
}

/**
 * The room send both carriers take: a multicast, or the room broadcast that names its exclusions or its fixed
 * list, or the principal broadcast in the room. The RTC leg freezes a principal or listed broadcast as a room
 * multicast; a leg that cannot freeze it hands it to WS as it is.
 */
export function toRoomFallbackMessage(message: ALMessage, audience: Omit<RallarRoomAudienceInput, 'scope'>): ALMessage {
    if (message.targets?.mode !== 'multicast' || !isRallarRoomNarrowedAudience(audience)) {
        return message;
    }
    const { exceptPeerIds, principalId, recipientPeerIds } = audience;
    const { groupRef, minSnapshotVersion, rosterVersion } = message.targets;
    const room = { groupRef, minSnapshotVersion, rosterVersion, exceptPeerIds: exceptPeerIds && [...exceptPeerIds] };
    return {
        ...message,
        targets: principalId === undefined
            ? { mode: 'broadcast', scope: 'room', ...room, recipientPeerIds: recipientPeerIds && [...recipientPeerIds] }
            : toALPrincipalBroadcastTargets(toPrincipalTarget(groupRef, principalId), room)
    };
}

/** The principal broadcast's target in its room; the validator has already refused a principal send without either. */
export function toPrincipalTarget(
    roomRef: GroupRef | undefined,
    principalId: string | undefined
): ALPrincipalBroadcastTarget {
    if (roomRef === undefined || principalId === undefined) {
        throw new Error('A validated principal send names its room and its principal.');
    }
    return {
        groupRef: roomRef,
        principalRef: { applicationId: roomRef.applicationId, workspaceId: roomRef.workspaceId, principalId }
    };
}

/** A lane send names no channel, so every active member of its room may publish it. */
export function resolveBrowserChannelAccess(
    channel: BrowserTypedChannelPolicy | undefined
): RallarTypedMessageChannelDefinition['access'] {
    return channel?.access ?? 'members';
}

/**
 * Every send option wins over the channel's purpose; the purpose only fills what the send left out, except that
 * a best-effort or fast send asks for no receipt unless it names an ack.
 */
export function toBrowserMessageSendDefaults(
    input: ToBrowserMessageSendDefaultsInput
): BrowserMessageSendDefaults {
    const { send, channel } = input;
    if (channel === undefined) {
        return {
            ttlMs: send.ttlMs ?? input.laneTtlMs,
            reliability: send.reliability ?? 'at-least-once',
            ack: send.ack ?? 'none',
            qos: send.qos
        };
    }
    const defaults = resolveALChannelSendDefaults({
        purpose: channel.purpose,
        durability: channel.durability,
        hasLogicalAudience: input.hasLogicalAudience
    });
    return {
        ttlMs: send.ttlMs ?? defaults.ttlMs,
        reliability: send.reliability ?? defaults.reliability,
        ack: send.ack ?? (send.reliability === 'best-effort' || send.reliability === 'fast' ? 'none' : defaults.ack),
        qos: { ...send.qos, durability: send.qos?.durability ?? { algo: defaults.durability } }
    };
}
