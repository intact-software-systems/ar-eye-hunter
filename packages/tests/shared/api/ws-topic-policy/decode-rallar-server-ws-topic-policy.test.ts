import { describe, expect, it } from 'vitest';

import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';
import { decodeRallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/decode-rallar-server-ws-topic-policy.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';

const POLICY = {
    defaultFanout: 'live-only',
    allowImplicitUserTopics: true,
    topics: [
        { topicId: 'app.chat', participation: 'members', fanout: 'none' },
        { topicId: 'room.feed', typeId: 'feed.v1', participation: 'granted', fanout: 'outbox' }
    ],
    proxyRoutes: [
        { from: { typeId: 'move.v1' }, fanout: 'outbox', suppressDefaultFanout: false },
        { from: { topicId: 'app.chat' }, suppressDefaultFanout: true }
    ]
} as const satisfies RallarServerWsTopicPolicy;

describe('decodeRallarServerWsTopicPolicy', () => {
    it('rebuilds a valid policy field by field and leaves out a field the policy does not state', () => {
        expect(decodeRallarServerWsTopicPolicy(POLICY).right).toStrictEqual(POLICY);
        expect(
            decodeRallarServerWsTopicPolicy({
                ...POLICY,
                topics: [{ ...POLICY.topics[0], scope: 'room', maxPayloadBytes: 1_024 }],
                proxyRoutes: []
            }).right
        ).toStrictEqual({ ...POLICY, topics: [POLICY.topics[0]], proxyRoutes: [] });
    });

    it('keeps an empty selector field and an empty declared type id, which the server accepts and never matches', () => {
        const policy = {
            ...POLICY,
            topics: [{ topicId: 'app.a', typeId: '', participation: 'members', fanout: 'none' }],
            proxyRoutes: [{ from: { topicId: '', typeId: 'move.v1' }, suppressDefaultFanout: false }]
        } as const satisfies RallarServerWsTopicPolicy;

        expect(decodeRallarServerWsTopicPolicy(policy).right).toStrictEqual(policy);
    });

    it.each<[string, ApiJsonValue]>([
        ['a non-object', [POLICY]],
        ['null', null],
        ['an unknown default fanout', { ...POLICY, defaultFanout: 'stored' }],
        ['a non-boolean allowImplicitUserTopics', { ...POLICY, allowImplicitUserTopics: 'true' }],
        ['non-array topics', { ...POLICY, topics: {} }],
        ['non-array proxy routes', { ...POLICY, proxyRoutes: null }],
        ['a topic that is not an object', withTopic('app.chat')],
        ['a topic without a topic id', withTopic({ participation: 'members', fanout: 'none' })],
        ['a topic with an empty topic id', withTopic({ topicId: '', participation: 'members', fanout: 'none' })],
        ['a topic with a non-string type id', withTopic({ topicId: 'app.a', typeId: 1, participation: 'members', fanout: 'none' })],
        ['a topic without a participation', withTopic({ topicId: 'app.a', fanout: 'none' })],
        ['a topic with an unknown participation', withTopic({ topicId: 'app.a', participation: 'all', fanout: 'none' })],
        ['a topic without a fanout', withTopic({ topicId: 'app.a', participation: 'members' })],
        ['a route that is not an object', withRoute(true)],
        ['a route without a selector', withRoute({ suppressDefaultFanout: false })],
        ['a route with an empty selector', withRoute({ from: {}, suppressDefaultFanout: false })],
        ['a route whose selector names only an empty id', withRoute({ from: { topicId: '' }, suppressDefaultFanout: false })],
        ['a route whose selector names a non-string id', withRoute({ from: { typeId: 1 }, suppressDefaultFanout: false })],
        ['a route whose selector is not an object', withRoute({ from: 'app.a', suppressDefaultFanout: false })],
        ['a route with an unknown fanout', withRoute({ from: { topicId: 'app.a' }, fanout: 'all', suppressDefaultFanout: false })],
        ['a route without suppressDefaultFanout', withRoute({ from: { topicId: 'app.a' } })]
    ])('refuses %s with a reason', (_, value) => {
        const decoded = decodeRallarServerWsTopicPolicy(value);

        expect(decoded.right).toBeUndefined();
        expect(decoded.left).toMatch(/^The WS topic policy /);
    });
});

function withTopic(topic: ApiJsonValue): ApiJsonObject {
    return { ...POLICY, topics: [POLICY.topics[0], topic] };
}

function withRoute(route: ApiJsonValue): ApiJsonObject {
    return { ...POLICY, proxyRoutes: [POLICY.proxyRoutes[0], route] };
}
