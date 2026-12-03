import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isRallarServerWsOversizedPayload } from '@shared/api/ws-topic-policy/is-rallar-server-ws-oversized-payload.ts';
import type { RallarServerWsTopicDeclarations } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';

import { createWorldSend } from './ws-topic-policy-messages.ts';

const TOPICS: readonly RallarServerWsTopicDeclarations.Topic[] = [
    { topicId: 'room.feed', typeId: 'feed.v1', participation: 'members', maxPayloadBytes: 8 },
    { topicId: 'room.feed', participation: 'members' },
    { topicId: 'app.sync', participation: 'members', maxPayloadBytes: 4 }
];

describe('isRallarServerWsOversizedPayload', () => {
    it('refuses a payload over the limit of the declaration it meets, counted in UTF-8 bytes of the resource', () => {
        expect(isOversized(withResource(createWorldSend('room.feed', 'feed.v1'), '123456789'))).toBe(true);
        // Four characters, eight bytes: exactly at the limit.
        expect(isOversized(withResource(createWorldSend('room.feed', 'feed.v1'), 'éééé'))).toBe(false);
        expect(isOversized(withResource(createWorldSend('room.feed', 'feed.v1'), 'ééééé'))).toBe(true);
    });

    it('binds only the type a type-specific declaration names, and no topic by another topic\'s limit', () => {
        expect(isOversized(withResource(createWorldSend('room.feed', 'other.v1'), '123456789'))).toBe(false);
        expect(isOversized(withResource(createWorldSend('app.chat', 'chat.v1'), '123456789'))).toBe(false);
    });

    it('measures an undeclared limit against the given one', () => {
        const message = withResource(createWorldSend('room.feed', 'other.v1'), '12345');

        expect(isRallarServerWsOversizedPayload(TOPICS, message, 4)).toBe(true);
        expect(isRallarServerWsOversizedPayload(TOPICS, message, 5)).toBe(false);
        expect(isRallarServerWsOversizedPayload(TOPICS, withResource(createWorldSend('app.sync', 'a.v1'), '12345'), 64))
            .toBe(true);
    });

    it('refuses every payload under a limit that is not a number, as the WS ingress always has', () => {
        const topics: readonly RallarServerWsTopicDeclarations.Topic[] = [
            { topicId: 'app.broken', participation: 'members', maxPayloadBytes: Number.NaN }
        ];

        expect(isRallarServerWsOversizedPayload(topics, withResource(createWorldSend('app.broken', 'a.v1'), ''), 64))
            .toBe(true);
        expect(isRallarServerWsOversizedPayload(TOPICS, withResource(createWorldSend('app.chat', 'a.v1'), ''), Number.NaN))
            .toBe(true);
    });
});

/** As the page asks: a topic no declaration covers has no limit here. */
function isOversized(message: ALMessage): boolean {
    return isRallarServerWsOversizedPayload(TOPICS, message, Number.POSITIVE_INFINITY);
}

function withResource(message: ALMessage, resource: string): ALMessage {
    return { ...message, payload: { ...message.payload, resource } };
}
