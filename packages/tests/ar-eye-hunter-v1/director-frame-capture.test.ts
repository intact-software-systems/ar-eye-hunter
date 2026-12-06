import { describe, expect, it } from 'vitest';

import {
    findDirectorMessages,
    findOverloadedNackMsgIds
} from '../../../tests/playwright/ar-eye-hunter/director-frame-capture.ts';

const TOPIC = 'room.ar-eye-hunter.director';

function almMessage(msgId: string, typeId: string) {
    return { id: { v: 4, msgId }, route: { topicId: TOPIC }, payload: { typeId, resource: '{}' } };
}

describe('findDirectorMessages', () => {
    it('finds each director-type ALM message at any depth of a frame', () => {
        const frame = JSON.stringify({
            kind: 'deliver',
            messages: [
                almMessage('a', `${TOPIC}.event.v1`),
                { wrapped: almMessage('b', `${TOPIC}.heartbeat.v1`) },
                almMessage('c', `${TOPIC}.snapshot.v1`),
                almMessage('d', `${TOPIC}.intent.v1`),
                almMessage('e', `${TOPIC}.live.v1`)
            ]
        });

        expect(findDirectorMessages(frame, TOPIC)).toEqual([
            { msgId: 'a', kind: 'event' },
            { msgId: 'b', kind: 'heartbeat' },
            { msgId: 'c', kind: 'snapshot' },
            { msgId: 'd', kind: 'intent' },
            { msgId: 'e', kind: 'live' }
        ]);
    });

    it('ignores other topics’ types, a frame that is not JSON and one that never names the topic', () => {
        const otherType = JSON.stringify(almMessage('a', 'room.ar-eye-hunter.ai-director.event.v1'));

        expect(findDirectorMessages(`${otherType} ${TOPIC}`, TOPIC)).toEqual([]);
        expect(findDirectorMessages(JSON.stringify({ note: TOPIC, ...almMessage('a', 'x') }), TOPIC)).toEqual([]);
        expect(findDirectorMessages(JSON.stringify(almMessage('a', `${TOPIC}.event.v1`)), 'room.other')).toEqual([]);
    });
});

describe('findOverloadedNackMsgIds', () => {
    it('names the message each overloaded NACK control refuses, read from its JSON resource', () => {
        const nack = (msgId: string, reason: string) => ({
            id: { v: 4, msgId: `control-${msgId}` },
            payload: { typeId: 'al.control.nack.v5', resource: JSON.stringify({ msgId, reason }) }
        });
        const frame = JSON.stringify({ messages: [nack('a', 'overloaded'), nack('b', 'gap'), nack('c', 'overloaded')] });

        expect(findOverloadedNackMsgIds(frame)).toEqual(['a', 'c']);
    });

    it('ignores an overloaded reason outside a NACK control', () => {
        const other = { id: { v: 4, msgId: 'x' }, payload: { typeId: 'app.event.v1', resource: '{"reason":"overloaded"}' } };

        expect(findOverloadedNackMsgIds(JSON.stringify(other))).toEqual([]);
    });
});
