import { describe, expect, it } from 'vitest';

import type { RallarServerWsTopicDeclarations } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsMaxPayloadBytes } from '@shared/api/ws-topic-policy/resolve-rallar-server-ws-max-payload-bytes.ts';

const TOPICS: readonly RallarServerWsTopicDeclarations.Topic[] = [
    { topicId: 'room.feed', typeId: 'feed.v1', participation: 'members', maxPayloadBytes: 8 },
    { topicId: 'room.feed', participation: 'members' },
    { topicId: 'app.sync', participation: 'members', maxPayloadBytes: 4 }
];

describe('resolveRallarServerWsMaxPayloadBytes', () => {
    it('is the limit of the first declaration the topic id and type id meet', () => {
        expect(resolveRallarServerWsMaxPayloadBytes(TOPICS, toRouted('room.feed', 'feed.v1'), 64)).toBe(8);
        expect(resolveRallarServerWsMaxPayloadBytes(TOPICS, toRouted('app.sync', 'any.v1'), 64)).toBe(4);
    });

    it('is the given limit when the declaration met states none, or no declaration meets the message', () => {
        expect(resolveRallarServerWsMaxPayloadBytes(TOPICS, toRouted('room.feed', 'other.v1'), 64)).toBe(64);
        expect(resolveRallarServerWsMaxPayloadBytes(TOPICS, toRouted('app.chat', 'chat.v1'), Infinity)).toBe(Infinity);
    });
});

/** The rule reads only a message's topic id and type id, so a send not yet built can ask it. */
function toRouted(topicId: string, typeId: string) {
    return { route: { topicId }, payload: { typeId } };
}
