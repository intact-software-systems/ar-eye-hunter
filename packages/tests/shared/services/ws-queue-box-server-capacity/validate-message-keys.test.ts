import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { validateWsQueueBoxServerMessageKeys } from '@shared/services/ws-queue-box-server/capacity/validate-ws-queue-box-server-message-keys.ts';

const MAX_CHARACTERS = 128;

interface SenderKeys {
    readonly msgId: string;
    readonly orderingKey: string;
    readonly semanticKey: string;
    readonly supersedenceKey: string;
    readonly replacesMsgId: string;
}

describe('the WS server id rule', () => {
    it('passes each of the five sender-chosen keys at its limit', () => {
        const atLimit = 'k'.repeat(MAX_CHARACTERS);

        expect(validateWsQueueBoxServerMessageKeys(
            toKeyedMessage({
                msgId: atLimit,
                orderingKey: atLimit,
                semanticKey: atLimit,
                supersedenceKey: atLimit,
                replacesMsgId: atLimit
            }),
            MAX_CHARACTERS
        )).toEqual([]);
    });

    it('refuses each key one character over its limit, naming every field it refuses', () => {
        const over = 'k'.repeat(MAX_CHARACTERS + 1);

        const refusals = validateWsQueueBoxServerMessageKeys(
            toKeyedMessage({ msgId: over, orderingKey: over, semanticKey: over, supersedenceKey: over, replacesMsgId: over }),
            MAX_CHARACTERS
        );

        expect(refusals).toEqual(
            ['message-id', 'ordering-key', 'semantic-key', 'supersedence-key', 'replaces-message-id'].map((field) => ({
                code: 'capacity',
                limit: 'id-length',
                message: `The ${field} is 129 characters, over the limit of 128.`
            }))
        );
    });

    it('judges only the keys a message names, so an unordered send without keys is judged by its id alone', () => {
        const unkeyed = toRoomSend();

        expect(validateWsQueueBoxServerMessageKeys(unkeyed, MAX_CHARACTERS)).toEqual([]);
        expect(
            validateWsQueueBoxServerMessageKeys(
                { ...unkeyed, id: { ...unkeyed.id, msgId: 'm'.repeat(MAX_CHARACTERS + 1) } },
                MAX_CHARACTERS
            ).map(({ message }) => message)
        ).toEqual(['The message-id is 129 characters, over the limit of 128.']);
    });
});

function toRoomSend(): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: 1_791_883_286_000,
        senderId: 'sender-session',
        route: { topicId: 'room.chat', resourceId: 'chat-1', contextId: 'room' },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { text: 'hello' },
        options: { groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' } }
    });
}

function toKeyedMessage(keys: SenderKeys): ALMessage {
    const message = toRoomSend();
    return {
        ...message,
        id: { ...message.id, msgId: keys.msgId },
        ordering: { orderingKey: keys.orderingKey, seq: 1 },
        qos: {
            dedup: { algo: 'semantic-key', opts: { windowMs: 60_000, semanticKey: keys.semanticKey } },
            supersedence: { algo: 'latest-wins', opts: { supersedenceKey: keys.supersedenceKey, replacesMsgId: keys.replacesMsgId } }
        }
    };
}
