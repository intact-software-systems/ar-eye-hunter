import type { RallarTypedMessageChannel } from '@shared-web/browser/rallar-core.ts';
import {
    sendRoomRealtimeWithWsTopUp,
    type RallarRoomRealtimeJsonChannel
} from '@shared-web/browser/rallar-realtime.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { Either } from '@shared/resilience/Either.ts';

import {
    decodeWorkshopAddress,
    decodeWorkshopPacket,
    WORKSHOP_PROTOCOL
} from './workshop-protocol.ts';
import type { WorkshopAddress, WorkshopPacket } from './workshop-protocol.ts';

export namespace WorkshopTransport {
    /** What the transport reads of a WebSocket message: its sender and the room it was addressed to. */
    export interface WsMessage {
        readonly senderId: string;
        readonly raw: Pick<ALMessage, 'targets'>;
    }

    /**
     * Either channel carries this build's packets, stamped with their address and protocol, and delivers any JSON value,
     * since another build may have shaped it; the receiver decodes it.
     */
    export type Payload = (WorkshopPacket & WorkshopAddress & { readonly protocol: number; }) | ApiJsonValue;

    /** What the transport reads of an RTC message: its sender and its data. */
    export interface RtcMessage {
        readonly peerId: string;
        readonly data: Payload;
    }

    export interface Messages extends Pick<RallarTypedMessageChannel<Payload>, 'sendWs'> {
        onWs(listener: (payload: Payload, message: WsMessage) => void): () => void;
    }

    export interface Realtime extends Pick<RallarRoomRealtimeJsonChannel<Payload>, 'send'> {
        on(listener: (message: RtcMessage) => void): () => void;
    }

    export interface Dependencies {
        readonly roomRef: GroupRef;
        readonly own: string;
        readonly messages: Messages;
        readonly realtime: Realtime;
    }

    export interface Reception {
        readonly packet: Either<WorkshopPacket.Rejection, WorkshopPacket>;
        readonly senderId: string;
    }

    export type Receiver = (reception: Reception) => void;
}

interface SendWorkshopPacketInput {
    readonly packet: WorkshopPacket;
    readonly recipientPeerIds: readonly string[];
    /** How long the packet may wait for a busy RTC lane. */
    readonly rtcMaxAgeMs: number;
    readonly signal: AbortSignal;
}

/** Every packet lasts one second; a live one waits for a busy RTC lane no longer than it is worth showing. */
const PACKET_TTL_MS = 1000;
const LIVE_RTC_MAX_AGE_MS = 250;

/**
 * Packets go straight between the browsers, and through the server's WebSocket to the recipients whose RTC lane does not
 * take them. Neither carrier confirms, and they can deliver out of order.
 */
export class WorkshopTransport {
    private readonly dependencies: WorkshopTransport.Dependencies;

    constructor(dependencies: WorkshopTransport.Dependencies) {
        this.dependencies = dependencies;
    }

    /** Delivers what this room's channels receive for this seat; answers the stop. */
    listen(receiver: WorkshopTransport.Receiver): () => void {
        const { roomRef, own, messages, realtime } = this.dependencies;
        const stopWs = messages.onWs((payload, message) => {
            const target = readALTargetGroupRef(message.raw);
            if (target !== undefined && isSameGroupRef(target, roomRef)) {
                receiver({ packet: decodeWorkshopPacket(payload), senderId: message.senderId });
            }
        });
        const stopRtc = realtime.on((message) => {
            const address = decodeWorkshopAddress(message.data);
            if (
                address !== undefined && isSameGroupRef(address.roomRef, roomRef) &&
                address.recipientPeerIds.includes(own)
            ) {
                receiver({ packet: decodeWorkshopPacket(message.data), senderId: message.peerId });
            }
        });
        return () => {
            stopWs();
            stopRtc();
        };
    }

    /**
     * The game repairs a lost control packet itself: a guest's heartbeat asks for the state again and resends its oldest
     * unconfirmed command (D1168).
     */
    sendControl(packet: WorkshopPacket.Control, recipientPeerIds: readonly string[], signal: AbortSignal): void {
        void this.send({ packet, recipientPeerIds, rtcMaxAgeMs: PACKET_TTL_MS, signal }).catch(() => {});
    }

    async sendLive(
        packet: WorkshopPacket.Live,
        recipientPeerIds: readonly string[],
        signal: AbortSignal
    ): Promise<void> {
        await this.send({
            packet,
            recipientPeerIds: recipientPeerIds.filter((peerId) => peerId !== this.dependencies.own),
            rtcMaxAgeMs: LIVE_RTC_MAX_AGE_MS,
            signal
        });
    }

    private async send(input: SendWorkshopPacketInput): Promise<void> {
        const { roomRef, own } = this.dependencies;
        const { packet, recipientPeerIds, rtcMaxAgeMs, signal } = input;
        await sendRoomRealtimeWithWsTopUp(this.dependencies, {
            payload: { ...packet, roomRef, recipientPeerIds, protocol: WORKSHOP_PROTOCOL },
            recipientPeerIds,
            // A later packet of one type makes the earlier one to the same seats needless, and no other packet.
            rtcKey: JSON.stringify([roomRef, own, packet.directorEpoch, packet.type, recipientPeerIds]),
            rtcMaxAgeMs,
            wsTtlMs: PACKET_TTL_MS,
            signal
        });
    }
}
