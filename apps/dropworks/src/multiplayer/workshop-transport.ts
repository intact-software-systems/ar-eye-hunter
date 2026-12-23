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
    decodeWorkshopPacket,
    isWorkshopLivePacket,
    WORKSHOP_PROTOCOL
} from './workshop-protocol.ts';
import type { WorkshopPacket } from './workshop-protocol.ts';

export namespace WorkshopTransport {
    /** What the transport reads of a WebSocket message: its sender and the room it was addressed to. */
    export interface WsMessage {
        readonly senderId: string;
        readonly raw: Pick<ALMessage, 'targets'>;
    }

    /**
     * Either channel carries this build's packets, stamped with their protocol, and delivers any JSON value, since
     * another build may have shaped it; the receiver decodes it.
     */
    export type Payload = (WorkshopPacket & { readonly protocol: number; }) | ApiJsonValue;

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

    /** A live packet before the transport stamps the room it belongs to. */
    export type LiveDraft = Omit<WorkshopPacket.Preview, 'roomRef'> | Omit<WorkshopPacket.Motion, 'roomRef'>;
}

/** Every packet lasts one second; the RTC copy of a live one keeps only the latest per sender, attempt and type. */
const PACKET_TTL_MS = 1000;
const LIVE_RTC_MAX_AGE_MS = 250;
/**
 * The game repairs a lost control packet itself: a guest's heartbeat asks for the state again and resends its oldest
 * unconfirmed command (D1168).
 */
const CONTROL_DELIVERY = { ttlMs: PACKET_TTL_MS, ack: 'none', reliability: 'best-effort' } as const;

/** Control packets ride the room's WebSocket topic; live packets prefer RTC with a WebSocket top-up. */
export class WorkshopTransport {
    private readonly dependencies: WorkshopTransport.Dependencies;

    constructor(dependencies: WorkshopTransport.Dependencies) {
        this.dependencies = dependencies;
    }

    /** Delivers what this room's channels receive, filtered to this room; answers the stop. */
    listen(receiver: WorkshopTransport.Receiver): () => void {
        const { roomRef, messages, realtime } = this.dependencies;
        const stopWs = messages.onWs((payload, message) => {
            const target = readALTargetGroupRef(message.raw);
            if (target !== undefined && isSameGroupRef(target, roomRef)) {
                receiver({ packet: decodeWorkshopPacket(payload), senderId: message.senderId });
            }
        });
        const stopRtc = realtime.on((message) => {
            const packet = decodeWorkshopPacket(message.data);
            const live = packet.right;
            if (live !== undefined && isWorkshopLivePacket(live) && isSameGroupRef(live.roomRef, roomRef)) {
                receiver({ packet, senderId: message.peerId });
            }
        });
        return () => {
            stopWs();
            stopRtc();
        };
    }

    /** Without recipients the packet goes to the whole room. */
    sendControl(packet: WorkshopPacket.Control, recipientPeerIds: readonly string[] | undefined): void {
        const options = recipientPeerIds === undefined ? CONTROL_DELIVERY : { ...CONTROL_DELIVERY, recipientPeerIds };
        void this.dependencies.messages.sendWs({ ...packet, protocol: WORKSHOP_PROTOCOL }, options).catch(() => {});
    }

    async sendLive(
        draft: WorkshopTransport.LiveDraft,
        recipientPeerIds: readonly string[],
        signal: AbortSignal
    ): Promise<void> {
        const { roomRef, own } = this.dependencies;
        await sendRoomRealtimeWithWsTopUp(this.dependencies, {
            payload: { ...draft, roomRef, protocol: WORKSHOP_PROTOCOL },
            recipientPeerIds: recipientPeerIds.filter((peerId) => peerId !== own),
            rtcKey: JSON.stringify([roomRef, own, draft.directorEpoch, draft.epoch, draft.type]),
            rtcMaxAgeMs: LIVE_RTC_MAX_AGE_MS,
            wsTtlMs: PACKET_TTL_MS,
            signal
        });
    }
}
