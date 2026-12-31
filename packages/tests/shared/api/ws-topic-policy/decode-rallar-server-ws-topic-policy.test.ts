import { describe, expect, it } from 'vitest';

import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';
import { decodeRallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/decode-rallar-server-ws-topic-policy.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';

const POLICY = {
    defaultFanout: 'live-only',
    allowImplicitUserTopics: true,
    topics: [
        { topicId: 'app.chat', participation: 'members', fanout: 'none' },
        { topicId: 'room.feed', typeId: 'feed.v1', participation: 'granted', fanout: 'outbox', maxPayloadBytes: 16_384 }
    ],
    proxyRoutes: [
        { from: { typeId: 'move.v1' }, fanout: 'outbox', suppressDefaultFanout: false },
        { from: { topicId: 'app.chat' }, suppressDefaultFanout: true }
    ],
    maxPayloadBytes: 65_536
} as const satisfies RallarServerWsTopicPolicy;

describe('decodeRallarServerWsTopicPolicy', () => {
    it('rebuilds a valid policy field by field and leaves out a field the policy does not state', () => {
        expect(decodeRallarServerWsTopicPolicy(POLICY).right).toStrictEqual(POLICY);
        expect(
            decodeRallarServerWsTopicPolicy({
                ...POLICY,
                topics: [{ ...POLICY.topics[0], serverProducerIds: ['director'], authorize: 'callback' }],
                proxyRoutes: []
            }).right
        ).toStrictEqual({ ...POLICY, topics: [POLICY.topics[0]], proxyRoutes: [] });
        expect(decodeRallarServerWsTopicPolicy({ ...POLICY, scope: 'room', maxMessageBytes: 1 }).right).toStrictEqual(POLICY);
    });

    it.each<[string, ApiJsonObject]>([
        ['no', omitPolicyMaxPayloadBytes()],
        ['a string', { ...POLICY, maxPayloadBytes: '65536' }],
        ['a null', { ...POLICY, maxPayloadBytes: null }],
        ['a negative', { ...POLICY, maxPayloadBytes: -1 }],
        ['a non-finite', { ...POLICY, maxPayloadBytes: Number.POSITIVE_INFINITY }]
    ])('refuses a policy that states %s WS server limit, naming maxPayloadBytes', (_, value) => {
        const decoded = decodeRallarServerWsTopicPolicy(value);

        expect(decoded.right).toBeUndefined();
        expect(decoded.left).toMatch(/maxPayloadBytes/);
    });

    it.each(['app', 'room', 'world'] as const)('decodes a topic\'s scope %s', (scope) => {
        const policy = { ...POLICY, topics: [{ ...POLICY.topics[0], scope }] };

        expect(decodeRallarServerWsTopicPolicy(policy).right).toStrictEqual(policy);
    });

    it('decodes a topic that states no scope, as a declaration that names none', () => {
        const policy = { ...POLICY, topics: [{ ...POLICY.topics[0], scope: undefined }] };

        expect(decodeRallarServerWsTopicPolicy(JSON.parse(JSON.stringify(policy))).right)
            .toStrictEqual({ ...POLICY, topics: [POLICY.topics[0]] });
    });

    it.each<[string, ApiJsonValue]>([['an unknown', 'planet'], ['a non-string', 1]])(
        'refuses a policy whose topic states %s scope, naming scope',
        (_, scope) => {
            const decoded = decodeRallarServerWsTopicPolicy(withTopic({ topicId: 'app.a', participation: 'members', fanout: 'none', scope }));

            expect(decoded.right).toBeUndefined();
            expect(decoded.left).toMatch(/scope/);
        }
    );

    it('decodes a topic that allows fast messages, and refuses one that says so in another way', () => {
        const allowing = { topicId: 'app.input', participation: 'members', scope: 'room', fanout: 'live-only', allowsFast: true } as const;

        expect(decodeRallarServerWsTopicPolicy(withTopic(allowing)).right?.topics[1]).toStrictEqual(allowing);
        expect(decodeRallarServerWsTopicPolicy(withTopic({ ...allowing, allowsFast: 'yes' })).left).toMatch(/allowsFast/);
    });

    it('decodes a topic that states no payload limit, as a declaration that names none', () => {
        const policy = { ...POLICY, topics: [POLICY.topics[0], { ...POLICY.topics[1], maxPayloadBytes: undefined }] };

        expect(decodeRallarServerWsTopicPolicy(JSON.parse(JSON.stringify(policy))).right)
            .toStrictEqual({ ...POLICY, topics: [POLICY.topics[0], omitMaxPayloadBytes(POLICY.topics[1])] });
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
        [
            'a topic with a non-number payload limit',
            withTopic({ topicId: 'app.a', participation: 'members', fanout: 'none', maxPayloadBytes: '1024' })
        ],
        ['a topic with a null payload limit', withTopic({ topicId: 'app.a', participation: 'members', fanout: 'none', maxPayloadBytes: null })],
        ['a topic with a negative payload limit', withTopic({ topicId: 'app.a', participation: 'members', fanout: 'none', maxPayloadBytes: -1 })],
        ['a topic with a NaN payload limit', withTopic({ topicId: 'app.a', participation: 'members', fanout: 'none', maxPayloadBytes: Number.NaN })],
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

function omitMaxPayloadBytes(topic: RallarServerWsTopicPolicy.Topic): RallarServerWsTopicPolicy.Topic {
    const { maxPayloadBytes: _omitted, ...rest } = topic;
    return rest;
}

function omitPolicyMaxPayloadBytes(): ApiJsonObject {
    const { maxPayloadBytes: _omitted, ...rest } = POLICY;
    return rest;
}
