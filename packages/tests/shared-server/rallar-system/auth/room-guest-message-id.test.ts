import { roomGuestTransportSessionId } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { newALBroadcastMessage, newALRoute } from '@shared/al-contracts/al-contract.ts';
import { validateWsQueueBoxServerMessageKeys } from '@shared/services/ws-queue-box-server/capacity/validate-ws-queue-box-server-message-keys.ts';
import { WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import { expect, it } from 'vitest';

it('a room guest\'s message id has 115 characters, within what the WS server takes', async () => {
    const message = newALBroadcastMessage({
        createdAtEpochMs: 1_000,
        senderId: await roomGuestTransportSessionId('guest-principal'),
        route: newALRoute('room.chat', 'resource', 'context'),
        scope: 'world',
        typeId: 'chat.v1',
        resource: {}
    });

    expect(message.id.msgId).toHaveLength(115);
    expect(validateWsQueueBoxServerMessageKeys(message, WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender.idCharacters)).toEqual([]);
});
