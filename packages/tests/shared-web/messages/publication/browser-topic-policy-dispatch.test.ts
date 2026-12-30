import { describe, expect, it, vi } from 'vitest';

import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import {
    BrowserPublicationStages,
    type BrowserPublicationRequest
} from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { BrowserTypedChannelPolicy } from '@shared-web/browser/messages/to-browser-message-send-defaults.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { newALBroadcastMessage, newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { ALPublicationPolicy } from '@shared/al-contracts/publication/al-publication-policy.ts';
import type { ALDeliveryLifecycle } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { GroupPublicationTopicPermissions } from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import { createDefaultApiMiddlewareTestDouble } from '../../api-middleware-test-double.ts';
import { createBrowserMessageSenderFixture, toQueuedMessageAdmission } from '../browser-message-sender-fixture.ts';

const ROOM_REF: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
/** The test double's WS server peer. */
const SERVER_PEER_ID = 'server';
const NO_PUBLISH: GroupPublicationTopicPermissions = { publish: false, subscribe: false };

/** What the WS server in these tests declares: a granted topic, three members topics, and a stored type. */
const POLICY: RallarServerWsTopicPolicy = {
    defaultFanout: 'live-only',
    allowImplicitUserTopics: true,
    topics: [
        { topicId: 'room.granted-feed', participation: 'granted', fanout: 'live-only' },
        { topicId: 'room.outbox-feed', participation: 'members', fanout: 'outbox' },
        { topicId: 'room.live-feed', participation: 'members', fanout: 'live-only' },
        { topicId: 'room.silent-feed', participation: 'members', fanout: 'none' }
    ],
    proxyRoutes: [{ from: { typeId: 'stored.v1' }, fanout: 'outbox', suppressDefaultFanout: false }],
    maxPayloadBytes: 65_536
};

/** The same server with no implicit user topic, and a granted topic id that declares one type: much is peer-only. */
const PEER_ONLY_POLICY: RallarServerWsTopicPolicy = {
    ...POLICY,
    allowImplicitUserTopics: false,
    topics: [...POLICY.topics, { topicId: 'room.typed-feed', typeId: 'feed.v2', participation: 'granted', fanout: 'live-only' }]
};

/** The same server with declared payload limits: a whole topic's, and one type's of another topic. */
const LIMIT_POLICY: RallarServerWsTopicPolicy = {
    ...POLICY,
    topics: [
        ...POLICY.topics,
        { topicId: 'room.capped-feed', participation: 'members', fanout: 'live-only', maxPayloadBytes: 16 },
        { topicId: 'room.typed-cap', typeId: 'capped.v1', participation: 'members', fanout: 'live-only', maxPayloadBytes: 16 }
    ]
};
/** Sixteen bytes in UTF-8 once serialized: exactly at the declared limits. */
const AT_LIMIT = 'abcdefghijklmn';
/** The same server with its own payload limit lowered under the page's, binding every topic it carries that declares none. */
const ROUTER_LIMIT_POLICY: RallarServerWsTopicPolicy = { ...POLICY, maxPayloadBytes: 1_024 };
/** Two thousand bytes in UTF-8 once serialized: over the WS server's own limit, under the page's. */
const OVER_ROUTER_LIMIT = 'x'.repeat(1_998);
/** The same server with a declared scope on each topic it carries: only a room-scoped topic binds a send to a room. */
const SCOPE_POLICY: RallarServerWsTopicPolicy = {
    ...POLICY,
    topics: [
        { topicId: 'room.granted-feed', participation: 'granted', scope: 'room', fanout: 'live-only' },
        { topicId: 'room.scoped-feed', participation: 'members', scope: 'room', fanout: 'live-only' },
        { topicId: 'app.room-scoped-feed', participation: 'members', scope: 'room', fanout: 'live-only' },
        { topicId: 'app.app-feed', participation: 'members', scope: 'app', fanout: 'live-only' },
        { topicId: 'app.world-feed', participation: 'members', scope: 'world', fanout: 'live-only' },
        { topicId: 'app.plain-feed', participation: 'members', fanout: 'live-only' }
    ]
};
const LIVE_POLICY: ALPublicationPolicy = { cadenceMs: 500, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } };

/** The first leg of each strategy the page can start a room send on; `rtc-with-ws-fallback` hands over to WS. */
const LEGS: readonly TopicPolicyLeg[] = [
    { name: 'ws', carrier: 'ws', canFallback: false },
    { name: 'rtc', carrier: 'rtc', canFallback: false },
    { name: 'rtc-with-ws-fallback', carrier: 'rtc', canFallback: true }
];

interface TopicPolicyLeg {
    readonly name: string;
    readonly carrier: ALDeliveryCarrier;
    readonly canFallback: boolean;
}

interface TopicPolicyFixtureInput {
    readonly policy: RallarServerWsTopicPolicy;
    /** The principal's permissions in the cached room; `undefined` while no room is cached. */
    readonly permissions: GroupPublicationTopicPermissions | undefined;
    /** The engine a live send's stage runs on; the test double's when the test stages nothing. */
    readonly engine?: InboxOutboxEngine;
}

interface TopicPolicyDispatchFixture {
    readonly dispatch: BrowserRallarMessageDispatch;
    readonly deliveries: BrowserRallarDeliveryRegistry;
    readonly context: ApiMiddleware;
    /** Every carrier admission the dispatch reached, by carrier. */
    readonly admitted: ALDeliveryCarrier[];
}

interface DispatchedSend {
    readonly message: ALMessage;
    readonly leg: TopicPolicyLeg;
    readonly access: BrowserRallarMessageDispatch.Delivery['access'];
    /** A live channel's send only. */
    readonly publication?: BrowserPublicationRequest;
}

describe('the send-time decision: the page asks the advertised topic policy before every carrier leg (A7)', () => {
    describe.each(LEGS)('starting on $name', (leg) => {
        it('row 1: refuses a lane send on a topic the server declares granted, as no-publish-grant from the cached room', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: POLICY, permissions: NO_PUBLISH });

            expect(await readDispatched(fixture, { message: toRoomSend(fixture, 'room.granted-feed'), leg, access: 'members' }))
                .toMatchObject(toRefused('no-publish-grant'));
            expect(fixture.admitted).toEqual([]);
        });

        it('row 2: refuses a live publication on a topic whose server fanout is outbox', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: POLICY, permissions: undefined });
            const message = toLivePublication(toRoomSend(fixture, 'room.outbox-feed'));

            expect(await readDispatched(fixture, { message, leg, access: 'members' })).toMatchObject(toRefused('unsupported'));
            expect(fixture.admitted).toEqual([]);
        });

        it('row 3: refuses a channel declared granted on a topic the server does not declare granted', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: POLICY, permissions: undefined });

            for (const topicId of ['room.live-feed', 'room.implicit-feed']) {
                expect(await readDispatched(fixture, { message: toRoomSend(fixture, topicId), leg, access: 'granted' }))
                    .toMatchObject(toRefused('unsupported'));
            }
            expect(fixture.admitted).toEqual([]);
        });

        it('row 4: carries as members a topic a grant row names but the server does not declare granted', async () => {
            // The principal's own row names the topic, for subscribe only.
            const fixture = createTopicPolicyDispatchFixture({ policy: POLICY, permissions: { publish: false, subscribe: true } });

            expect(await readDispatched(fixture, { message: toRoomSend(fixture, 'room.row-named-feed'), leg, access: 'members' }))
                .toMatchObject({ state: 'queued' });
            expect(fixture.admitted).toEqual([leg.carrier]);
        });

        it('row 5: refuses a WS leg on a topic the server does not carry, and an RTC leg carries it', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: PEER_ONLY_POLICY, permissions: undefined });
            const dispatched = await readDispatched(fixture, {
                message: toRoomSend(fixture, 'app.undeclared'),
                leg,
                access: 'members'
            });

            expect(dispatched).toMatchObject(leg.carrier === 'ws' ? toRefused('unsupported') : { state: 'queued' });
            expect(fixture.admitted).toEqual(leg.carrier === 'ws' ? [] : ['rtc']);
        });

        it('carries a live publication on a live-only and on a none topic, and a non-live send on an outbox topic', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: POLICY, permissions: undefined });
            const sends = [
                toLivePublication(toRoomSend(fixture, 'room.live-feed')),
                toLivePublication(toRoomSend(fixture, 'room.silent-feed')),
                toRoomSend(fixture, 'room.outbox-feed')
            ];

            for (const message of sends) {
                expect(await readDispatched(fixture, { message, leg, access: 'members' })).toMatchObject({ state: 'queued' });
            }
            expect(fixture.admitted).toEqual(sends.map(() => leg.carrier));
        });

        it('refuses a live publication on an implicit topic whose type a proxy route publishes to outbox', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: POLICY, permissions: undefined });
            const message = toLivePublication(toRoomSend(fixture, 'room.implicit-feed', 'stored.v1'));

            expect(await readDispatched(fixture, { message, leg, access: 'members' })).toMatchObject(toRefused('unsupported'));
            expect(fixture.admitted).toEqual([]);
        });

        it('carries a live unicast to the server peer on an outbox topic no proxy route selects', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: POLICY, permissions: undefined });
            const message = toServerUnicast(toLivePublication(toRoomSend(fixture, 'room.outbox-feed')));

            expect(await readDispatched(fixture, { message, leg, access: 'members' })).toMatchObject({ state: 'queued' });
            expect(fixture.admitted).toEqual([leg.carrier]);
        });

        it('carries a members lane send on an implicit topic', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: POLICY, permissions: NO_PUBLISH });

            expect(await readDispatched(fixture, { message: toRoomSend(fixture, 'room.chat'), leg, access: 'members' }))
                .toMatchObject({ state: 'queued' });
            expect(fixture.admitted).toEqual([leg.carrier]);
        });

        it('carries a send on a granted topic the cached room grants the principal publish on, whatever the channel declared', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: POLICY, permissions: { publish: true, subscribe: false } });

            for (const access of ['members', 'granted'] as const) {
                expect(await readDispatched(fixture, { message: toRoomSend(fixture, 'room.granted-feed'), leg, access }))
                    .toMatchObject({ state: 'queued' });
            }
            expect(fixture.admitted).toEqual([leg.carrier, leg.carrier]);
        });

        it.each([
            ['a default fanout of outbox', { ...PEER_ONLY_POLICY, defaultFanout: 'outbox' as const }, 'feed.v1'],
            ['a type-only outbox proxy route', PEER_ONLY_POLICY, 'stored.v1']
        ])('carries over RTC a live publication on a topic the server does not carry, under %s', async (_name, policy, typeId) => {
            // A fanout is what the WS server does with its own copy, and it has none of a topic it does not carry.
            const fixture = createTopicPolicyDispatchFixture({ policy, permissions: undefined });
            const message = toLivePublication(toRoomSend(fixture, 'app.peer-only', typeId));

            expect(await readDispatched(fixture, { message, leg, access: 'members' }))
                .toMatchObject(leg.carrier === 'ws' ? toRefused('unsupported') : { state: 'queued' });
            expect(fixture.admitted).toEqual(leg.carrier === 'ws' ? [] : ['rtc']);
        });

        it('refuses a send on a granted topic id with a type its declarations omit, though the server does not carry it', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: PEER_ONLY_POLICY, permissions: NO_PUBLISH });
            const message = toRoomSend(fixture, 'room.typed-feed', 'other.v1');

            expect(await readDispatched(fixture, { message, leg, access: 'members' }))
                .toMatchObject(toRefused(leg.carrier === 'ws' ? 'unsupported' : 'no-publish-grant'));
            expect(fixture.admitted).toEqual([]);
        });
    });

    describe.each(LEGS)('a declared payload limit, starting on $name', (leg) => {
        it('refuses a send over its topic\'s declared limit as oversized, on every carrier, with no hand-over', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: LIMIT_POLICY, permissions: undefined });
            const message = withResource(toRoomSend(fixture, 'room.capped-feed'), `${AT_LIMIT}o`);

            const readRefusalDetails = watchRefusalDetails(fixture);

            expect(await readDispatched(fixture, { message, leg, access: 'members' })).toMatchObject(toRefused('oversized'));
            expect(readRefusalDetails()).toEqual(['The payload is over its topic\'s declared limit.']);
            expect(fixture.admitted).toEqual([]);
        });

        it('carries a send exactly at the limit, and one over it on a topic that declares none, under the WS server\'s own limit', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: LIMIT_POLICY, permissions: undefined });
            const sends = [
                withResource(toRoomSend(fixture, 'room.capped-feed'), AT_LIMIT),
                withResource(toRoomSend(fixture, 'room.live-feed'), `${AT_LIMIT}over`)
            ];

            for (const message of sends) {
                expect(await readDispatched(fixture, { message, leg, access: 'members' })).toMatchObject({ state: 'queued' });
            }
            expect(fixture.admitted).toEqual([leg.carrier, leg.carrier]);
        });

        it('binds only the type a type-specific declaration names', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: LIMIT_POLICY, permissions: undefined });
            const capped = withResource(toRoomSend(fixture, 'room.typed-cap', 'capped.v1'), `${AT_LIMIT}o`);
            const other = withResource(toRoomSend(fixture, 'room.typed-cap', 'other.v1'), `${AT_LIMIT}o`);

            expect(await readDispatched(fixture, { message: capped, leg, access: 'members' }))
                .toMatchObject(toRefused('oversized'));
            expect(await readDispatched(fixture, { message: other, leg, access: 'members' })).toMatchObject({ state: 'queued' });
            expect(fixture.admitted).toEqual([leg.carrier]);
        });

        it('refuses a live channel\'s value over the limit before it is staged', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: LIMIT_POLICY, permissions: undefined });
            const message = toLivePublication(withResource(toRoomSend(fixture, 'room.capped-feed'), `${AT_LIMIT}o`));

            expect(await readDispatched(fixture, { message, leg, access: 'members', publication: toGrowingPublication('') }))
                .toMatchObject(toRefused('oversized'));
            expect(fixture.admitted).toEqual([]);
        });

        it('judges a staged value again as its stamp grew it at its opportunity, by the stamped payload\'s size', async () => {
            const engine = new InboxOutboxEngine({ nowEpochMs: Date.now, random: () => 0.5, reportTaskFailure: () => undefined });
            const fixture = createTopicPolicyDispatchFixture({ policy: LIMIT_POLICY, permissions: undefined, engine });
            const grown = toLivePublication(withResource(toRoomSend(fixture, 'room.capped-feed'), AT_LIMIT));
            const handle = fixture.deliveries.open({ message: grown, carrier: leg.carrier, readDeadlineEpochMs: Date.now });

            fixture.dispatch.send(toDelivery(fixture, { message: grown, leg, access: 'members', publication: toGrowingPublication('#') }));
            await engine.runOnce();
            await engine.stop();

            expect((await handle.wait({ until: ['rejected'] })).lifecycle).toMatchObject(toRefused('oversized'));
            expect(fixture.admitted).toEqual([]);
        });
    });

    describe.each(LEGS)('the WS server\'s own payload limit, starting on $name', (leg) => {
        it('refuses a send over the WS server\'s own limit on a topic that declares none, as oversized, on every carrier, with no hand-over', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: ROUTER_LIMIT_POLICY, permissions: undefined });
            const message = withResource(toRoomSend(fixture, 'room.implicit-feed'), OVER_ROUTER_LIMIT);

            const readRefusalDetails = watchRefusalDetails(fixture);

            expect(await readDispatched(fixture, { message, leg, access: 'members' })).toMatchObject(toRefused('oversized'));
            expect(readRefusalDetails()).toEqual(['The payload is over the WS server\'s own limit.']);
            expect(fixture.admitted).toEqual([]);
        });

        it('refuses the same on a declared topic that states no limit', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: ROUTER_LIMIT_POLICY, permissions: undefined });
            const message = withResource(toRoomSend(fixture, 'room.live-feed'), OVER_ROUTER_LIMIT);

            const readRefusalDetails = watchRefusalDetails(fixture);

            expect(await readDispatched(fixture, { message, leg, access: 'members' })).toMatchObject(toRefused('oversized'));
            expect(readRefusalDetails()).toEqual(['The payload is over the WS server\'s own limit.']);
            expect(fixture.admitted).toEqual([]);
        });

        it('carries over RTC a send over the WS server\'s own limit on a topic the server does not carry', async () => {
            const fixture = createTopicPolicyDispatchFixture({
                policy: { ...ROUTER_LIMIT_POLICY, allowImplicitUserTopics: false },
                permissions: undefined
            });
            const message = withResource(toRoomSend(fixture, 'app.peer-only'), OVER_ROUTER_LIMIT);

            expect(await readDispatched(fixture, { message, leg, access: 'members' }))
                .toMatchObject(leg.carrier === 'ws' ? toRefused('unsupported') : { state: 'queued' });
            expect(fixture.admitted).toEqual(leg.carrier === 'ws' ? [] : ['rtc']);
        });
    });

    describe.each(LEGS)('a room-scoped topic, starting on $name', (leg) => {
        it('refuses a send that names no room on a topic the server declares room-scoped, as unauthorized, on every carrier, with no hand-over', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: SCOPE_POLICY, permissions: undefined });
            // A page refuses a world send on a `room.` topic at the call; on an `app.` topic it reaches the dispatch.
            const topicIds = ['room.scoped-feed', 'app.room-scoped-feed'];

            const readRefusalDetails = watchRefusalDetails(fixture);

            for (const topicId of topicIds) {
                expect(await readDispatched(fixture, { message: toWorldSend(fixture, topicId), leg, access: 'members' }))
                    .toMatchObject(toRefused('unauthorized'));
            }
            expect(readRefusalDetails()).toEqual(topicIds.map(() => 'A room-scoped topic\'s send names a room.'));
            expect(fixture.admitted).toEqual([]);
        });

        it('carries a room send on a room-scoped topic', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: SCOPE_POLICY, permissions: undefined });

            expect(await readDispatched(fixture, { message: toRoomSend(fixture, 'room.scoped-feed'), leg, access: 'members' }))
                .toMatchObject({ state: 'queued' });
            expect(fixture.admitted).toEqual([leg.carrier]);
        });

        it('carries a world send on a topic declared app-scoped, world-scoped or with no scope', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: SCOPE_POLICY, permissions: undefined });
            const topicIds = ['app.app-feed', 'app.world-feed', 'app.plain-feed'];

            for (const topicId of topicIds) {
                expect(await readDispatched(fixture, { message: toWorldSend(fixture, topicId), leg, access: 'members' }))
                    .toMatchObject({ state: 'queued' });
            }
            expect(fixture.admitted).toEqual(topicIds.map(() => leg.carrier));
        });

        it('keeps unsupported for a granted topic\'s send that names no room', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: SCOPE_POLICY, permissions: undefined });

            for (const access of ['members', 'granted'] as const) {
                expect(await readDispatched(fixture, { message: toWorldSend(fixture, 'room.granted-feed'), leg, access }))
                    .toMatchObject(toRefused('unsupported'));
            }
            expect(fixture.admitted).toEqual([]);
        });
    });

    describe('the WS-first strategy, ws-then-rtc', () => {
        const wsThenRtc: TopicPolicyLeg = { name: 'ws-then-rtc', carrier: 'ws', canFallback: true };

        it('hands a send on a topic the server does not carry to RTC, which carries it', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: PEER_ONLY_POLICY, permissions: undefined });

            expect(await readDispatched(fixture, { message: toRoomSend(fixture, 'app.peer-only'), leg: wsThenRtc, access: 'members' }))
                .toMatchObject({ state: 'queued', evidence: { failure: undefined } });
            expect(fixture.admitted).toEqual(['rtc']);
        });

        it('hands to RTC a send whose topic the server does not carry, and no limit of another type of its id binds it there', async () => {
            const policy = { ...LIMIT_POLICY, allowImplicitUserTopics: false };
            const fixture = createTopicPolicyDispatchFixture({ policy, permissions: undefined });
            const message = withResource(toRoomSend(fixture, 'room.typed-cap', 'other.v1'), `${AT_LIMIT}over`);

            expect(await readDispatched(fixture, { message, leg: wsThenRtc, access: 'members' })).toMatchObject({ state: 'queued' });
            expect(fixture.admitted).toEqual(['rtc']);
        });

        it('does not hand to RTC a send over its topic\'s declared limit', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: LIMIT_POLICY, permissions: undefined });
            const message = withResource(toRoomSend(fixture, 'room.capped-feed'), `${AT_LIMIT}o`);

            expect(await readDispatched(fixture, { message, leg: wsThenRtc, access: 'members' })).toMatchObject(toRefused('oversized'));
            expect(fixture.admitted).toEqual([]);
        });

        it('does not hand to RTC a send over the WS server\'s own limit', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: ROUTER_LIMIT_POLICY, permissions: undefined });
            const message = withResource(toRoomSend(fixture, 'room.implicit-feed'), OVER_ROUTER_LIMIT);

            expect(await readDispatched(fixture, { message, leg: wsThenRtc, access: 'members' })).toMatchObject(toRefused('oversized'));
            expect(fixture.admitted).toEqual([]);
        });

        it('does not hand to RTC a send that names no room on a room-scoped topic', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: SCOPE_POLICY, permissions: undefined });
            const message = toWorldSend(fixture, 'room.scoped-feed');

            expect(await readDispatched(fixture, { message, leg: wsThenRtc, access: 'members' })).toMatchObject(toRefused('unauthorized'));
            expect(fixture.admitted).toEqual([]);
        });

        it('does not hand to RTC a send a rule of every carrier refuses', async () => {
            const fixture = createTopicPolicyDispatchFixture({ policy: POLICY, permissions: undefined });
            const message = toLivePublication(toRoomSend(fixture, 'room.outbox-feed'));

            expect(await readDispatched(fixture, { message, leg: wsThenRtc, access: 'members' })).toMatchObject(toRefused('unsupported'));
            expect(fixture.admitted).toEqual([]);
        });
    });

    it('refuses the WS leg a post-admission hand-over readmits on a topic the server does not carry, and the handle ends rejected', async () => {
        const fixture = createTopicPolicyDispatchFixture({ policy: PEER_ONLY_POLICY, permissions: undefined });
        const message = toRoomSend(fixture, 'app.peer-only');
        const handle = fixture.deliveries.open({ message, carrier: 'rtc', readDeadlineEpochMs: Date.now });
        fixture.dispatch.send(toDelivery(fixture, { message, leg: LEGS[2], access: 'members' }));
        expect((await handle.wait({ until: ['queued'] })).lifecycle).toMatchObject({ state: 'queued' });

        fixture.deliveries.record({
            kind: 'not-yet-in-sync-exhausted',
            msgId: message.id.msgId,
            traceId: message.id.traceId,
            carrier: 'rtc',
            atMs: Date.now(),
            detail: 'The not-yet-in-sync retry budget ran out.'
        });

        // The readmitted copy (`carrier: 'ws'`, `admittedCopy: true`, `canFallback: false`) is refused before the WS
        // carrier: the handle shows the hand-over and then the WS refusal as its terminal failure.
        expect((await handle.wait({ until: ['rejected'] })).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: {
                carrierFallback: { reason: 'not-yet-in-sync-exhausted' },
                failure: { kind: 'refused', reason: 'unsupported' }
            }
        });
        expect(fixture.admitted).toEqual(['rtc']);
    });

    it('refuses a live channel\'s send on an outbox topic before it is staged', async () => {
        const middleware = createDefaultApiMiddlewareTestDouble({ middleware: { wsTopicPolicy: POLICY } });
        const fixture = createBrowserMessageSenderFixture(undefined, undefined, middleware);
        const admitted: ALMessage[] = [];
        middleware.middleware.rtcRxStreamer.enqueueOutboxIfAbsent = async (message: ALMessage) => {
            admitted.push(message);
            return await Promise.resolve(toQueuedMessageAdmission(message));
        };
        const live: BrowserTypedChannelPolicy = {
            purpose: 'live',
            access: 'members',
            durability: undefined,
            onStorageUnavailable: 'refuse',
            publication: { cadenceMs: 60_000, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            order: undefined
        };

        const handle = await fixture.sender.sendRtc(
            { topicId: 'room.outbox-feed', typeId: 'feed.v1', roomId: 'room', resourceId: 'one', payload: {} },
            live
        );

        expect((await handle.wait({ until: ['queued'] })).lifecycle)
            .toMatchObject({ state: 'rejected', evidence: { failure: { kind: 'refused', reason: 'unsupported' } } });
        expect(admitted).toEqual([]);
    });
});

/**
 * A refusal at the origin ends the send on its first leg: no admission, and no refused leg handed to the other carrier,
 * which would stand as a refused attempt.
 */
function toRefused(reason: string): object {
    return {
        state: 'rejected',
        evidence: { attempts: [], carrierFallback: undefined, failure: { kind: 'refused', reason } }
    };
}

/** Reads the detail of each refused admission the dispatch records from now on; a lifecycle states none. */
function watchRefusalDetails(fixture: TopicPolicyDispatchFixture): () => string[] {
    const record = vi.spyOn(fixture.deliveries, 'record');
    return () =>
        record.mock.calls.flatMap(([settlement]) =>
            settlement.kind === 'admission' && settlement.verdict.kind === 'refused' ? [settlement.verdict.detail] : []
        );
}

async function readDispatched(
    fixture: TopicPolicyDispatchFixture,
    send: DispatchedSend
): Promise<ALDeliveryLifecycle | undefined> {
    const handle = fixture.deliveries.open({ message: send.message, carrier: send.leg.carrier, readDeadlineEpochMs: Date.now });
    fixture.dispatch.send(toDelivery(fixture, send));
    return (await handle.wait({ until: ['queued'] })).lifecycle;
}

function toDelivery(fixture: TopicPolicyDispatchFixture, send: DispatchedSend): BrowserRallarMessageDispatch.Delivery {
    return {
        context: fixture.context,
        message: send.message,
        carrier: send.leg.carrier,
        requestedConfiguration: undefined,
        rtcCapture: { status: 'unavailable', reason: 'absent' },
        canFallback: send.leg.canFallback,
        purpose: undefined,
        admittedCopy: false,
        payloadIssues: [],
        access: send.access,
        onStorageUnavailable: 'refuse',
        publication: send.publication
    };
}

function createTopicPolicyDispatchFixture(input: TopicPolicyFixtureInput): TopicPolicyDispatchFixture {
    const admitted: ALDeliveryCarrier[] = [];
    const admit = (carrier: ALDeliveryCarrier) => ({
        enqueueOutboxIfAbsent: async (message: ALMessage) => {
            admitted.push(carrier);
            return await Promise.resolve(toQueuedMessageAdmission(message));
        }
    });
    const context = createDefaultApiMiddlewareTestDouble({
        middleware: {
            webSocketQueueBox: admit('ws'),
            rtcRxStreamer: admit('rtc'),
            wsTopicPolicy: input.policy,
            ...(input.engine === undefined ? {} : { qboxEngine: input.engine })
        }
    });
    const deliveries = new BrowserRallarDeliveryRegistry({
        nowMs: Date.now,
        timers: createDefaultTimers(),
        retainTerminalMs: 100,
        maxEntries: 16,
        cancel: () => {}
    });
    const feed = new BrowserDeliverySettlements();
    const sessionDeliveries = new BrowserSessionDeliveries(deliveries, {
        readMiddleware: () => context,
        readRtcCaptureReceipt: () => undefined,
        deliverySettlements: feed
    }, () => context.session);
    sessionDeliveries.beginSession(context.session);
    feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const dispatch = new BrowserRallarMessageDispatch({
        deliveries,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        readRoomSessions: () => [],
        readPublicationPermissions: () => input.permissions
    });
    return { dispatch, deliveries, context, admitted };
}

function toRoomSend(fixture: TopicPolicyDispatchFixture, topicId: string, typeId = 'feed.v1'): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: fixture.context.session.sessionId,
        route: { topicId, contextId: ROOM_REF.groupId, resourceId: 'one' },
        groupRef: ROOM_REF,
        typeId,
        resource: {},
        options: { ack: 'none', ttlMs: 30_000 }
    });
}

/** A send that names no room: a world broadcast, which carries no GroupRef. */
function toWorldSend(fixture: TopicPolicyDispatchFixture, topicId: string): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: fixture.context.session.sessionId,
        route: { topicId, contextId: 'world', resourceId: 'one' },
        scope: 'world',
        typeId: 'feed.v1',
        resource: {},
        options: { ack: 'none', ttlMs: 30_000 }
    });
}

/** The wire signature of a live channel's send: best-effort, no receipt, volatile and latest-wins. */
function toLivePublication(message: ALMessage): ALMessage {
    return {
        ...message,
        delivery: { reliability: 'best-effort', ack: 'none' },
        qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins' } }
    };
}

function toServerUnicast(message: ALMessage): ALMessage {
    return { ...message, targets: { mode: 'unicast', toPeerId: SERVER_PEER_ID } };
}

function withResource(message: ALMessage, text: string): ALMessage {
    return { ...message, payload: { ...message.payload, resource: JSON.stringify(text) } };
}

/** A live channel's pacing whose stamp at the opportunity prefixes the payload, as an edge-order wrapper grows it. */
function toGrowingPublication(prefix: string): BrowserPublicationRequest {
    return {
        policy: LIVE_POLICY,
        laneKey: 'room.capped-feed/feed.v1',
        streamKey: 'room.capped-feed/feed.v1/one',
        stampAtOpportunity: (message) => ({
            message: withResource(message, prefix + (JSON.parse(message.payload.resource) as string)),
            payloadIssues: []
        })
    };
}
