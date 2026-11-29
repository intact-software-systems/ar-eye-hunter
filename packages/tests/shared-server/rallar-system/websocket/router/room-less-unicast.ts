import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_ACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodeALAckPayload } from '@shared/al-contracts/al-control-value-codec.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';

import type { SimulatedWebSocket } from '../../../../shared/native-websocket-fixture.ts';
import { LIVE_ROOM_OUTSIDE_TOPIC_ID } from './live-room-cluster-fixture.ts';
import { createLiveRoomSend } from './live-room.ts';

/** How long each room-less unicast lives. */
export const ROOM_LESS_UNICAST_LIFETIME_MS = 10_000;

/** One at-least-once send of `LIVE_ROOM_ORIGIN`'s to one session, outside any room, sent at `nowMs`. */
export interface RoomLessUnicastInput {
    readonly msgId: string;
    readonly nowMs: number;
    readonly toPeerId: string;
    /** `hop` and `subtree` are asked as the QoS ACK algorithm, the server's own answer; the others as the receipt. */
    readonly ack: 'none' | 'hop' | 'subtree' | 'receiver';
    readonly topicId?: string;
    readonly text?: string;
}

export function createRoomLessUnicast(input: RoomLessUnicastInput): ALMessage {
    const send = createLiveRoomSend({ msgId: input.msgId, nowMs: input.nowMs, lifetimeMs: ROOM_LESS_UNICAST_LIFETIME_MS, ack: 'none' });
    return {
        ...send,
        route: { ...send.route, topicId: input.topicId ?? LIVE_ROOM_OUTSIDE_TOPIC_ID },
        targets: { mode: 'unicast', toPeerId: input.toPeerId },
        ...(input.ack === 'hop' || input.ack === 'subtree'
            ? { delivery: { reliability: 'at-least-once', ack: 'none' }, qos: { ack: { algo: input.ack } } }
            : { delivery: { reliability: 'at-least-once', ack: input.ack } }),
        payload: input.text === undefined ? send.payload : { ...send.payload, resource: JSON.stringify({ text: input.text }) }
    };
}

/** Each ACK the origin's socket was written for `msgId`, as `ack:<the peer it speaks for>:<status>`. */
export function readOriginAcks(origin: SimulatedWebSocket, msgId: string): readonly string[] {
    return origin.sent
        .map((frame) => decodePersistedALMessage(frame))
        .filter((message) => message.payload.typeId === AL_CONTROL_ACK_TYPE_ID)
        .map((message) => decodeALAckPayload(JSON.parse(message.payload.resource)))
        .filter((ack) => ack.ackedMsgId === msgId)
        .map((ack) => `ack:${ack.fromPeerId}:${ack.status}`);
}
