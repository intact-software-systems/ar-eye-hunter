import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isRallarServerWsOversizedPayload } from '@shared/api/ws-topic-policy/is-rallar-server-ws-oversized-payload.ts';
import type { RallarServerWsTopicDeclarations } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';

import { createWorldSend } from './ws-topic-policy-messages.ts';

/**
 * Which limit binds a message is `resolveRallarServerWsMaxPayloadBytes`'s, tested beside it; this rule adds the byte
 * count and the refusal of a limit that is not a number.
 */
const DECLARATIONS: RallarServerWsTopicDeclarations = {
    defaultFanout: 'live-only',
    allowImplicitUserTopics: true,
    topics: [{ topicId: 'room.feed', typeId: 'feed.v1', participation: 'members', maxPayloadBytes: 8 }],
    proxyRoutes: [],
    maxPayloadBytes: 5
};

describe('isRallarServerWsOversizedPayload', () => {
    it('refuses a payload over the limit it is held to, counted in UTF-8 bytes of the resource', () => {
        const toFeedSend = (resource: string) => withResource(createWorldSend('room.feed', 'feed.v1'), resource);

        expect(isRallarServerWsOversizedPayload(DECLARATIONS, toFeedSend('123456789'))).toBe(true);
        // Four characters, eight bytes: exactly at the limit.
        expect(isRallarServerWsOversizedPayload(DECLARATIONS, toFeedSend('éééé'))).toBe(false);
        expect(isRallarServerWsOversizedPayload(DECLARATIONS, toFeedSend('ééééé'))).toBe(true);
    });

    it('refuses every payload under a limit that is not a number', () => {
        const declarations: RallarServerWsTopicDeclarations = {
            ...DECLARATIONS,
            topics: [{ topicId: 'app.broken', participation: 'members', maxPayloadBytes: Number.NaN }]
        };

        const broken = withResource(createWorldSend('app.broken', 'a.v1'), '');

        expect(isRallarServerWsOversizedPayload(declarations, broken)).toBe(true);
        expect(
            isRallarServerWsOversizedPayload(
                { ...DECLARATIONS, maxPayloadBytes: Number.NaN },
                withResource(createWorldSend('app.chat', 'a.v1'), '')
            )
        ).toBe(true);
    });
});

function withResource(message: ALMessage, resource: string): ALMessage {
    return { ...message, payload: { ...message.payload, resource } };
}
