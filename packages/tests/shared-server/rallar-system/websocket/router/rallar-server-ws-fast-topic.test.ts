import { describe, expect, it } from 'vitest';

import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import type { RallarServerWsTopicDefinition } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import { RallarServerWsTopicRegistry } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-topic-registry.ts';

const FAST_TOPIC: RallarServerWsTopicDefinition<JsonWireValue> = {
    topicId: 'app.input',
    typeId: 'input.v1',
    participation: 'members',
    scope: 'room',
    fanout: 'live-only',
    allowsFast: true
};

function createRegistry(options: Partial<RallarServerWsTopicRegistry.Options> = {}): RallarServerWsTopicRegistry {
    return new RallarServerWsTopicRegistry({
        grantedTopics: new WsGrantedTopicSet(),
        defaultFanout: 'live-only',
        deliversFast: true,
        ...options
    });
}

describe('a topic that allows fast messages', () => {
    it('is defined with the fan-out live-only, its own or the router\'s, and states it in the topic policy', () => {
        const registry = createRegistry();

        registry.define(FAST_TOPIC);
        registry.define({ ...FAST_TOPIC, typeId: 'other.v1', fanout: undefined });

        expect(registry.topics.map((topic) => topic.allowsFast)).toEqual([true, true]);
    });

    it.each<[string, RallarServerWsTopicDefinition<JsonWireValue>, RegExp]>([
        ['stores its messages', { ...FAST_TOPIC, fanout: 'outbox' }, /live-only/],
        ['hands them to no client', { ...FAST_TOPIC, fanout: 'none' }, /live-only/],
        ['is not scoped to a room', { ...FAST_TOPIC, scope: 'world' }, /room topic/],
        ['is granted', { ...FAST_TOPIC, participation: 'granted', serverProducerIds: [] }, /members/],
        ['checks a message first', { ...FAST_TOPIC, validate: () => true }, /validate or authorize/],
        ['authorizes a message first', { ...FAST_TOPIC, authorize: () => true }, /validate or authorize/]
    ])('is refused at its definition when it %s', (_name, definition, reason) => {
        expect(() => createRegistry().define(definition)).toThrow(reason);
    });

    it('is refused where the router stores by default, or has no fast delivery', () => {
        expect(() => createRegistry({ defaultFanout: 'outbox' }).define({ ...FAST_TOPIC, fanout: undefined })).toThrow(/live-only/);
        expect(() => createRegistry({ deliversFast: false }).define(FAST_TOPIC)).toThrow(/no fast delivery/);
    });

    it.each([
        { from: { topicId: 'app.input' } },
        { from: { typeId: 'input.v1' } },
        { from: { topicId: 'app.input', typeId: 'input.v1' } }
    ])('meets no proxy rule, whichever of the two is declared first: %j', (rule) => {
        const topicFirst = createRegistry();
        topicFirst.define(FAST_TOPIC);
        expect(() => topicFirst.addProxy(rule)).toThrow(/fast/);

        const ruleFirst = createRegistry();
        ruleFirst.addProxy(rule);
        expect(() => ruleFirst.define(FAST_TOPIC)).toThrow(/proxy rule/);
    });

    it('stands beside a proxy rule for other messages', () => {
        const registry = createRegistry();
        registry.define(FAST_TOPIC);

        registry.addProxy({ from: { topicId: 'app.input', typeId: 'chat.v1' } });
        registry.addProxy({ from: { topicId: 'app.chat' } });

        expect(registry.proxyRoutes).toHaveLength(2);
    });
});
