import { describe, expect, it } from 'vitest';

import type { RallarServerWsTopicDeclarations } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsMaxPayloadBytes } from '@shared/api/ws-topic-policy/resolve-rallar-server-ws-max-payload-bytes.ts';

/** The WS server's own limit, five bytes: above one declared limit and under the other. */
const DECLARATIONS: RallarServerWsTopicDeclarations = {
    defaultFanout: 'live-only',
    allowImplicitUserTopics: true,
    topics: [
        { topicId: 'room.feed', typeId: 'feed.v1', participation: 'members', maxPayloadBytes: 8 },
        { topicId: 'room.feed', participation: 'members' },
        { topicId: 'app.sync', participation: 'members', maxPayloadBytes: 4 }
    ],
    proxyRoutes: [],
    maxPayloadBytes: 5
};

describe('resolveRallarServerWsMaxPayloadBytes', () => {
    it('is the limit of the first declaration the message meets, over or under the WS server\'s own', () => {
        expect(resolveRallarServerWsMaxPayloadBytes(DECLARATIONS, toRouted('room.feed', 'feed.v1'))).toBe(8);
        expect(resolveRallarServerWsMaxPayloadBytes(DECLARATIONS, toRouted('app.sync', 'any.v1'))).toBe(4);
    });

    it('is the WS server\'s own limit on a carried topic that no declaration limits, declared or implicit', () => {
        expect(resolveRallarServerWsMaxPayloadBytes(DECLARATIONS, toRouted('room.feed', 'other.v1'))).toBe(5);
        expect(resolveRallarServerWsMaxPayloadBytes(DECLARATIONS, toRouted('app.chat', 'chat.v1'))).toBe(5);
    });

    it('is the WS server\'s own limit on a type that a type-specific declaration does not name', () => {
        const declarations: RallarServerWsTopicDeclarations = {
            ...DECLARATIONS,
            topics: [{ topicId: 'app.typed', typeId: 'capped.v1', participation: 'members', maxPayloadBytes: 8 }]
        };

        expect(resolveRallarServerWsMaxPayloadBytes(declarations, toRouted('app.typed', 'capped.v1'))).toBe(8);
        expect(resolveRallarServerWsMaxPayloadBytes(declarations, toRouted('app.typed', 'other.v1'))).toBe(5);
    });

    it('is none on a topic the WS server does not carry', () => {
        const declarations = { ...DECLARATIONS, allowImplicitUserTopics: false };

        expect(resolveRallarServerWsMaxPayloadBytes(declarations, toRouted('app.chat', 'chat.v1'))).toBe(Infinity);
    });
});

/** The rule reads only a message's topic id and type id, so a send not yet built can ask it. */
function toRouted(topicId: string, typeId: string) {
    return { route: { topicId }, payload: { typeId } };
}
