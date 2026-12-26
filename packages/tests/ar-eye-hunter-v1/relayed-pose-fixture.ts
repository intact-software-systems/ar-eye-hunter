import type { RallarMessage } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { newALEventRoute, newALMulticastMessage } from '@shared/al-contracts/al-contract.ts';

import { GAME_DIRECTOR_TOPIC_ID, type GameRealtimeMessage } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { arenaRoomRef } from './arena-runtime-test-harness.ts';

/** A position as the page receives it when other players' links carried it. */
export function createRelayedPoseMessage(
    senderId: string,
    payload: GameRealtimeMessage
): RallarMessage<GameRealtimeMessage> {
    const typeId = `${GAME_DIRECTOR_TOPIC_ID}.pose.v1`;
    const raw = newALMulticastMessage({
        senderId,
        createdAtEpochMs: Date.now(),
        route: newALEventRoute(GAME_DIRECTOR_TOPIC_ID, arenaRoomRef.groupId),
        typeId,
        resource: payload,
        groupRef: arenaRoomRef
    });
    return {
        ...raw.route,
        transport: 'rtc',
        typeId,
        senderId,
        traceId: raw.id.traceId,
        payload,
        raw,
        receivedAtEpochMs: Date.now(),
        reply: () => Promise.reject(new Error('A relayed position is not replied to.'))
    };
}
