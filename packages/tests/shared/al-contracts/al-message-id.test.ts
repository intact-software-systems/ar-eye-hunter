import {
    newALBroadcastMessage,
    newALEventRoute,
    newALRoute,
    newALUntargetedMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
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

describe('the one random id of a message', () => {
    const input = { createdAtEpochMs: 1_000, senderId: 'session-a', typeId: 'chat.v1', resource: { text: 'hello' } };

    it('is its trace when its creator names none', () => {
        const message = newALUntargetedMessage({ ...input, route: newALRoute('app.chat', 'context', 'resource') });

        expect(message.id.traceId).toMatch(/^[0-9a-f-]{36}$/);
        expect(message.id.msgId).toBe(`${message.id.traceId}.session-a`);
        expect(message.route.resourceId).toBe('resource');
    });

    it('is its resource when its creator names none', () => {
        const message = newALUntargetedMessage({
            ...input,
            route: newALEventRoute('app.chat', 'context'),
            options: { traceId: 'trace-of-the-cause' }
        });

        expect(message.route).toEqual({
            topicId: 'app.chat',
            contextId: 'context',
            resourceId: expect.stringMatching(/^[0-9a-f-]{36}$/)
        });
        expect(message.id.msgId).toBe(`${message.route.resourceId}.session-a`);
        expect(message.id.traceId).toBe('trace-of-the-cause');
    });

    it('is another one for each message built on one route', () => {
        const route = newALEventRoute('app.chat', 'context');

        const first = newALUntargetedMessage({ ...input, route });
        const second = newALUntargetedMessage({ ...input, route });

        expect(second.route.resourceId).not.toBe(first.route.resourceId);
        expect(second.id.traceId).not.toBe(first.id.traceId);
    });
});
