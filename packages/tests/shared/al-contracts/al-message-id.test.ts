import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { describe, expect, it } from 'vitest';

const UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';

function createMessage(msgId?: string): ALMessage {
    const message = newALBroadcastMessage({
        createdAtEpochMs: 1_000,
        senderId: 'session-a',
        route: newALRoute('room.chat', 'resource', 'context'),
        scope: 'world',
        typeId: 'chat.v1',
        resource: { text: 'hello' }
    });
    return msgId === undefined ? message : { ...message, id: { ...message.id, msgId } };
}

describe('a message id', () => {
    it('names the sender of its message, and is new for each message', () => {
        const first = createMessage();
        const second = createMessage();

        expect(first.id.msgId).toMatch(/^[0-9a-f-]{36}\.session-a$/);
        expect(second.id.msgId).not.toBe(first.id.msgId);
        expect(decodeALMessageValue(first).right).toEqual(first);
    });

    it.each([`${UUID}.session-b`, `${UUID}.session-a.b`, `${UUID}.`])(
        'is refused as malformed when it names another sender: %s',
        (msgId) => {
            expect(decodeALMessageValue(createMessage(msgId)).left).toMatchObject({ code: 'malformed' });
        }
    );

    it.each([UUID, `${UUID}:0`, `ack-${UUID}.session-b`, 'state-sync:7'])('is read as it is when it names no sender: %s', (msgId) => {
        expect(decodeALMessageValue(createMessage(msgId)).right?.id.msgId).toBe(msgId);
    });
});
