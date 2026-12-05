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

/** The WS server's own limit, five bytes: above one declared limit and under the other. */
const DECLARATIONS: RallarServerWsTopicDeclarations = {
    defaultFanout: 'live-only',
    allowImplicitUserTopics: true,
    topics: TOPICS,
    proxyRoutes: [],
    maxPayloadBytes: 5
};

describe('isRallarServerWsOversizedPayload', () => {
    it('refuses a payload over the limit of the declaration it meets, counted in UTF-8 bytes of the resource', () => {
        expect(isOversized(withResource(createWorldSend('room.feed', 'feed.v1'), '123456789'))).toBe(true);
        // Four characters, eight bytes: exactly at the limit.
        expect(isOversized(withResource(createWorldSend('room.feed', 'feed.v1'), 'éééé'))).toBe(false);
        expect(isOversized(withResource(createWorldSend('room.feed', 'feed.v1'), 'ééééé'))).toBe(true);
    });

    it('binds a declared limit whatever the WS server\'s own limit is, larger or smaller', () => {
        expect(isOversized(withResource(createWorldSend('room.feed', 'feed.v1'), '12345678'))).toBe(false);
        expect(isOversized(withResource(createWorldSend('app.sync', 'a.v1'), '12345'))).toBe(true);
    });

    it('binds a declared topic that states no limit by the WS server\'s own', () => {
        expect(isOversized(withResource(createWorldSend('room.feed', 'other.v1'), '12345'))).toBe(false);
        expect(isOversized(withResource(createWorldSend('room.feed', 'other.v1'), '123456'))).toBe(true);
    });

    it('binds an implicit user topic by the WS server\'s own limit', () => {
        expect(isOversized(withResource(createWorldSend('app.chat', 'chat.v1'), '12345'))).toBe(false);
        expect(isOversized(withResource(createWorldSend('app.chat', 'chat.v1'), '123456'))).toBe(true);
    });

    it('never refuses a topic the WS server does not carry, at any size', () => {
        const declarations = { ...DECLARATIONS, allowImplicitUserTopics: false };
        const message = withResource(createWorldSend('app.chat', 'chat.v1'), 'x'.repeat(1_024));

        expect(isRallarServerWsOversizedPayload(declarations, message)).toBe(false);
    });

    it('binds only the type a type-specific declaration names; another type of its topic id gets the WS server\'s own limit', () => {
        const declarations: RallarServerWsTopicDeclarations = {
            ...DECLARATIONS,
            topics: [{ topicId: 'app.typed', typeId: 'capped.v1', participation: 'members', maxPayloadBytes: 8 }]
        };
        const sevenBytes = '1234567';

        expect(isRallarServerWsOversizedPayload(declarations, withResource(createWorldSend('app.typed', 'capped.v1'), sevenBytes)))
            .toBe(false);
        expect(isRallarServerWsOversizedPayload(declarations, withResource(createWorldSend('app.typed', 'other.v1'), sevenBytes)))
            .toBe(true);
    });

    it('refuses every payload under a limit that is not a number, as the WS ingress always has', () => {
        const declarations: RallarServerWsTopicDeclarations = {
            ...DECLARATIONS,
            topics: [{ topicId: 'app.broken', participation: 'members', maxPayloadBytes: Number.NaN }]
        };

        expect(isRallarServerWsOversizedPayload(declarations, withResource(createWorldSend('app.broken', 'a.v1'), '')))
            .toBe(true);
        expect(
            isRallarServerWsOversizedPayload(
                { ...DECLARATIONS, maxPayloadBytes: Number.NaN },
                withResource(createWorldSend('app.chat', 'a.v1'), '')
            )
        ).toBe(true);
    });
});

function isOversized(message: ALMessage): boolean {
    return isRallarServerWsOversizedPayload(DECLARATIONS, message);
}

function withResource(message: ALMessage, resource: string): ALMessage {
    return { ...message, payload: { ...message.payload, resource } };
}
