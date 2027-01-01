import { describe, expect, it, onTestFinished } from 'vitest';

import type { GroupPublicationAuthority } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import { createServerPublishRoomAudienceReader } from '@shared-server/rallar-system/websocket/read-server-publish-room-audience.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import type {
    RallarServerWsPublishResult,
    RallarServerWsRoomAuthorizationInput,
    RallarServerWsRouterOptions,
    RallarServerWsUnicastInputDto
} from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import { createWsServerTargetResolver } from '@shared-server/rallar-system/websocket/targets/create-ws-server-target-resolver.ts';
import { createGroupRoomWsAuthorizer } from '@shared-server/rallar-system/websocket/ws-topic-room-authorizer.ts';
import { newALBroadcastMessage, newALEventRoute, type ALMessage, type ALTargets } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage, parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { readALNoneKeptReport } from '@shared/al-contracts/none-kept/read-al-none-kept-report.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { createRallarGroupDirectorAppointment, mergeRallarGroupDirectorMetadata } from '@shared/api/group-director.ts';
import type { GroupPublicationTopicPermissions } from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupTopicSubscription } from '@shared/api/group-publication/group-topic-subscriptions.ts';
import type { GroupMember, GroupPresenceSession, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarServerWsFanout } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import {
    createDefaultWsQueueBoxServerService,
    type WsQueueBoxServerService
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import { toTestALNackPayload } from '../../../../al-control-test-payloads.ts';
import { createTestGroup } from '../../../../create-test-group.ts';
import { attachTestWebSocket } from '../../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../../shared/websocket/test-web-socket.ts';
import { createRecordingLiveWsPublication } from './recording-live-ws-publication.ts';

const ROOM: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const FEED = 'room.feed';
/** Granted by its name alone: the fixture's router defines no such topic (D1515). */
const NAMED_FEED = 'room.granted.stage.show';
const PRODUCER = 'feed-producer';
/** Session id → principal: alice publishes and subscribes (two sessions), bob subscribes, carol holds nothing, dan is a demoted spectator. */
const SESSIONS = { alice: 'alice', 'alice-2': 'alice', bob: 'bob', carol: 'carol', dan: 'dan' } as const;
type SessionId = keyof typeof SESSIONS;

const GRANTS: Readonly<Record<string, GroupPublicationTopicPermissions>> = {
    alice: { publish: true, subscribe: true },
    bob: { publish: false, subscribe: true },
    dan: { publish: true, subscribe: true }
};

interface GrantedFixture {
    readonly service: WsQueueBoxServerService;
    readonly router: RallarServerWsRouter;
    readonly socketServer: JsonWebSocketServer;
    readonly grantedTopics: WsGrantedTopicSet;
    readonly outboundStores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
    readonly sockets: Readonly<Record<SessionId, TestWebSocket>>;
    readonly authorizations: RallarServerWsRoomAuthorizationInput[];
    /** What the room authorizer read, in order. */
    readonly roomReads: ('snapshot' | 'authority' | 'pre-activation policy')[];
    /** The snapshot each authority read answers, in read order; the last repeats. */
    readonly snapshots: GroupSnapshot[];
    /** The sessions holding a live subscription to FEED asserted by their live generation; every session by default. */
    readonly subscribed: Set<SessionId>;
    /** When set, each publication authority read takes the next subscribed set instead of `subscribed`; the last repeats. */
    readonly subscriptionReads: ReadonlySet<SessionId>[];
}

describe('a granted WS topic (D486, D487)', () => {
    it('defineTopic refuses a granted definition without scope room', () => {
        const fixture = createGrantedFixture('live-only');

        expect(() => fixture.router.defineTopic({ topicId: 'room.unscoped', participation: 'granted', serverProducerIds: [] })).toThrow(/scoped to a room/u);
        expect(fixture.grantedTopics.has('room.unscoped')).toBe(false);
    });

    it('defineTopic refuses one topicId defined both members and granted', () => {
        const fixture = createGrantedFixture('live-only');
        fixture.router.defineTopic({ topicId: 'room.mixed', typeId: 'a.v1', participation: 'members' });

        expect(() =>
            fixture.router.defineTopic({
                topicId: 'room.mixed',
                typeId: 'b.v1',
                scope: 'room',
                participation: 'granted',
                serverProducerIds: []
            })
        ).toThrow(/one participation/u);
        expect(() => fixture.router.defineTopic({ topicId: FEED, typeId: 'other.v1', participation: 'members' }))
            .toThrow(/one participation/u);
    });

    it('an implicit room topic is members', async () => {
        const fixture = createGrantedFixture('live-only');
        const message = roomBroadcast('carol', 'room.chat', 'implicit');

        expect((await fixture.service.acceptIncomingMessage(message, 'carol')).right).toEqual({ kind: 'admitted' });

        await expect.poll(() => readDelivered(fixture.sockets.bob, 'implicit')).toBe(1);
        expect(fixture.authorizations[0]?.topic).toEqual({ participation: 'members' });
        expect(readDelivered(fixture.sockets.alice, 'implicit')).toBe(1);
    });

    it('a client publish without a grant is NACKed unauthorized with reason no-publish-grant at socket admission', async () => {
        const fixture = createGrantedFixture('live-only');

        const refused = await fixture.service.acceptIncomingMessage(roomBroadcast('bob', FEED, 'ungranted'), 'bob');

        expect(refused.left?.code).toBe('unauthorized');
        await expect.poll(() => readNacks(fixture.sockets.bob)).toEqual([{ msgId: 'ungranted', reason: 'no-publish-grant' }]);
        await settle();
        expect(readDelivered(fixture.sockets.alice, 'ungranted')).toBe(0);
    });

    it('a granted app topic sent as a world broadcast is refused unsupported at ingress', async () => {
        const fixture = createGrantedFixture('live-only');
        fixture.router.defineTopic({ topicId: 'app.scores', scope: 'room', participation: 'granted', serverProducerIds: [] });
        const base = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'alice',
            route: newALEventRoute('app.scores', 'world', 'world-scores'),
            scope: 'world',
            typeId: 'scores.v1',
            resource: {}
        });

        const refused = await fixture.service.acceptIncomingMessage({ ...base, id: { ...base.id, msgId: 'world-scores' } }, 'alice');

        expect(refused.left?.code).toBe('unsupported');
        await expect.poll(() => readNacks(fixture.sockets.alice)).toEqual([{ msgId: 'world-scores', reason: 'unsupported' }]);
        expect(fixture.authorizations).toEqual([]);
    });

    it('a revoke between socket admission and route refuses at route with NACK no-publish-grant and writes no outbox row', async () => {
        const fixture = createGrantedFixture('outbox');
        // Socket admission and inbox dispatch read the grant; the revoke commits before route's read.
        fixture.snapshots.push(createSnapshot(), createSnapshot(), createSnapshot({ alice: undefined }));
        const message = { ...roomBroadcast('alice', FEED, 'held-revoked'), delivery: { reliability: 'at-least-once', ack: 'receiver' } } as const;

        expect((await fixture.service.acceptIncomingMessage(message, 'alice')).right).toEqual({ kind: 'admitted' });

        await expect.poll(() => readNacks(fixture.sockets.alice)).toEqual([{ msgId: 'held-revoked', reason: 'no-publish-grant' }]);
        expect(fixture.authorizations).toHaveLength(3);
        await settle();
        expect(readDelivered(fixture.sockets.bob, 'held-revoked')).toBe(0);
        expect(await readOutboxRowCount(fixture, 'held-revoked')).toBe(0);
    });

    it('an origin session\'s sibling receives the publication', async () => {
        const fixture = createGrantedFixture('live-only');

        expect((await fixture.service.acceptIncomingMessage(roomBroadcast('alice', FEED, 'from-alice'), 'alice')).right)
            .toEqual({ kind: 'admitted' });

        await expect.poll(() => readDelivered(fixture.sockets['alice-2'], 'from-alice')).toBe(1);
        await expect.poll(() => readDelivered(fixture.sockets.bob, 'from-alice')).toBe(1);
        expect(readDelivered(fixture.sockets.alice, 'from-alice')).toBe(0);
        expect(readDelivered(fixture.sockets.carol, 'from-alice')).toBe(0);
    });

    it('a server publish with a listed producer reaches subscribe-granted sessions only', async () => {
        const fixture = createGrantedFixture('live-only');

        const result = await fixture.router.publish({
            message: roomBroadcast(fixture.router.serverPeerId, FEED, 'produced'),
            producerId: PRODUCER
        });

        expect(result.status).toBe('sent-live');
        expect(readDeliveredBy(fixture, 'produced')).toEqual({ alice: 1, 'alice-2': 1, bob: 1, carol: 0, dan: 1 });
    });

    it('an unlisted producer returns status refused with refusal topic-not-granted and no outbox row', async () => {
        const fixture = createGrantedFixture('outbox');

        const result = await fixture.router.publish({
            message: roomBroadcast(fixture.router.serverPeerId, FEED, 'unlisted'),
            producerId: 'other-producer'
        });

        expect(result).toMatchObject({ status: 'refused', refusal: 'topic-not-granted', entries: [] });
        await settle();
        expect(await readOutboxRowCount(fixture, 'unlisted')).toBe(0);
        expect(readDeliveredBy(fixture, 'unlisted')).toEqual({ alice: 0, 'alice-2': 0, bob: 0, carol: 0, dan: 0 });
    });

    it('a server publish on a granted topic with no server publish audience reader composed returns refused unsupported and no outbox row', async () => {
        const fixture = createGrantedFixture('outbox', { composesServerPublishAudience: false });

        const result = await fixture.router.publish({
            message: roomBroadcast(fixture.router.serverPeerId, FEED, 'unread'),
            producerId: PRODUCER
        });

        expect(result).toMatchObject({ status: 'refused', refusal: 'unsupported', entries: [] });
        await settle();
        expect(await readOutboxRowCount(fixture, 'unread')).toBe(0);
        expect(readDeliveredBy(fixture, 'unread')).toEqual({ alice: 0, 'alice-2': 0, bob: 0, carol: 0, dan: 0 });
    });

    it('a proxy rule relaying a subscriber-only sender onto a granted topic is refused', async () => {
        const fixture = createGrantedFixture('live-only');
        relayChatOntoFeed(fixture);

        await fixture.service.acceptIncomingMessage(roomBroadcast('bob', 'room.chat', 'bob-relay'), 'bob');

        await expect.poll(() => readDelivered(fixture.sockets.carol, 'bob-relay', 'room.chat')).toBe(1);
        await settle();
        expect(readDelivered(fixture.sockets.alice, 'bob-relay', FEED)).toBe(0);
        expect(readDelivered(fixture.sockets['alice-2'], 'bob-relay', FEED)).toBe(0);
    });

    it('a publish-granted sender\'s relay is admitted on the result topic\'s definition', async () => {
        const fixture = createGrantedFixture('live-only');
        relayChatOntoFeed(fixture);

        await fixture.service.acceptIncomingMessage(roomBroadcast('alice', 'room.chat', 'alice-relay'), 'alice');

        await expect.poll(() => readDelivered(fixture.sockets.bob, 'alice-relay', FEED)).toBe(1);
        expect(readDelivered(fixture.sockets.carol, 'alice-relay', FEED)).toBe(0);
        const relayed = fixture.authorizations.find((input) => input.topicId === FEED);
        expect(relayed?.topic).toEqual({ participation: 'granted', serverProducerIds: [PRODUCER] });
        expect(relayed?.senderId).toBe('alice');
    });

    it('the unfrozen resolver returns no recipients for a granted topic', () => {
        const fixture = createGrantedFixture('live-only');
        const resolver = createWsServerTargetResolver(fixture.socketServer, {
            findGroupSnapshotByRef: () => createSnapshot(),
            grantedTopics: fixture.grantedTopics
        });

        const unfrozen = roomBroadcast('alice', FEED, 'unfrozen');
        expect(resolver.resolveBroadcastRecipients?.('room', unfrozen)).toEqual([]);
        expect(resolver.requiresFrozenAudience(unfrozen)).toBe(true);
        expect(resolver.resolveBroadcastRecipients?.('room', roomBroadcast('alice', 'room.chat', 'members'))).toHaveLength(5);
    });

    it('the resolver resolves no world, all or unicast targets on a granted topic', () => {
        const fixture = createGrantedFixture('live-only');
        const resolver = createWsServerTargetResolver(fixture.socketServer, {
            findGroupSnapshotByRef: () => createSnapshot(),
            grantedTopics: fixture.grantedTopics
        });

        for (const scope of ['world', 'all'] as const) {
            expect(resolver.resolveBroadcastRecipients?.(scope, ungroupedSend(FEED, { mode: 'broadcast', scope }))).toEqual([]);
            expect(resolver.resolveBroadcastRecipients?.(scope, ungroupedSend('app.news', { mode: 'broadcast', scope })))
                .toHaveLength(5);
        }
        expect(resolver.resolvePeerRecipients?.('bob', ungroupedSend(FEED, { mode: 'unicast', toPeerId: 'bob' }))).toEqual([]);
        expect(resolver.resolvePeerRecipients?.('bob', ungroupedSend('app.news', { mode: 'unicast', toPeerId: 'bob' })))
            .toEqual([{ peerId: 'bob', connectionId: 'bob' }]);
    });

    it('a server publish of a granted topic as a world broadcast or a scope-less unicast returns refused unsupported and sends nothing', async () => {
        const recording = createRecordingLiveWsPublication();
        const fixture = createGrantedFixture('live-only', { livePublication: recording.livePublication });
        const scope = { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId };

        const results = [
            await fixture.router.publish({
                message: ungroupedSend(FEED, { mode: 'broadcast', scope: 'world' }, fixture.router.serverPeerId),
                scope,
                producerId: PRODUCER
            }),
            await fixture.router.publish({
                message: ungroupedSend(FEED, { mode: 'unicast', toPeerId: 'bob' }, fixture.router.serverPeerId),
                scope,
                producerId: 'unlisted-producer'
            })
        ];

        expect(results.map((result) => [result.status, result.refusal])).toEqual([
            ['refused', 'unsupported'],
            ['refused', 'unsupported']
        ]);
        expect(recording.notices).toEqual([]);
        await settle();
        expect(readDeliveredBy(fixture, 'ungrouped')).toEqual({ alice: 0, 'alice-2': 0, bob: 0, carol: 0, dan: 0 });
    });

    it('a proxy publishing onto a granted topic through toAll or toPeer is refused and sends nothing', async () => {
        const fixture = createGrantedFixture('live-only');
        const statuses: string[] = [];
        fixture.router.on({ topicId: 'room.chat' }, async (message, context) => {
            const relayed = { ...message.raw, route: { ...message.raw.route, topicId: FEED } };
            statuses.push((await context.proxy.toAll(relayed)).status);
            statuses.push(
                (await context.proxy.toPeer({
                    message: relayed,
                    peerId: 'bob',
                    scope: { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId }
                })).status
            );
        });

        await fixture.service.acceptIncomingMessage(roomBroadcast('alice', 'room.chat', 'proxy-ungrouped'), 'alice');

        await expect.poll(() => statuses).toEqual(['refused', 'refused']);
        await settle();
        expect(readDelivered(fixture.sockets.bob, 'proxy-ungrouped', FEED)).toBe(0);
        expect(readDelivered(fixture.sockets.carol, 'proxy-ungrouped', FEED)).toBe(0);
    });

    it('a proxy toPeer without a scope still fails', async () => {
        const fixture = createGrantedFixture('live-only');
        const results: RallarServerWsPublishResult[] = [];
        fixture.router.on({ topicId: 'room.chat' }, async (message, context) => {
            results.push(
                await context.proxy.toPeer({
                    message: { ...message.raw, route: { ...message.raw.route, topicId: 'app.news' } },
                    peerId: 'bob'
                } as RallarServerWsUnicastInputDto)
            );
        });

        await fixture.service.acceptIncomingMessage(roomBroadcast('alice', 'room.chat', 'scope-less-peer'), 'alice');

        await expect.poll(() => results.map((result) => result.status)).toEqual(['failed']);
        expect(readDelivered(fixture.sockets.bob, 'scope-less-peer', 'app.news')).toBe(0);
    });

    it('a granted room broadcast with no subscribed session is admitted, reaches no session and its receipt completes with no expected recipients', async () => {
        const fixture = createGrantedFixture('outbox');
        fixture.subscribed.clear();
        const message = { ...roomBroadcast('alice', FEED, 'nobody-subscribed'), delivery: { reliability: 'at-least-once', ack: 'receiver' } } as const;

        expect((await fixture.service.acceptIncomingMessage(message, 'alice')).right).toEqual({ kind: 'admitted' });

        await expect.poll(() => readOriginReceipts(fixture.sockets.alice, 'nobody-subscribed'))
            .toEqual([{ phase: 'admitted', expected: [], confirmed: [] }]);
        await settle();
        expect(readDeliveredBy(fixture, 'nobody-subscribed')).toEqual({ alice: 0, 'alice-2': 0, bob: 0, carol: 0, dan: 0 });
        expect(readNacks(fixture.sockets.alice)).toEqual([]);
    });

    it('an unsubscribe between socket admission and route leaves the session out of the cluster live notice', async () => {
        const recording = createRecordingLiveWsPublication();
        const fixture = createGrantedFixture('live-only', { livePublication: recording.livePublication });
        const everyone = new Set(Object.keys(SESSIONS) as SessionId[]);
        // Socket admission and inbox dispatch read bob's subscription; his unsubscribe commits before route's read.
        fixture.subscriptionReads.push(everyone, everyone, new Set([...everyone].filter((sessionId) => sessionId !== 'bob')));

        expect((await fixture.service.acceptIncomingMessage(roomBroadcast('alice', FEED, 'route-unsubscribed'), 'alice')).right)
            .toEqual({ kind: 'admitted' });

        await expect.poll(() => recording.notices.length).toBe(1);
        expect(recording.notices).toMatchObject([{ audience: { mode: 'room', recipientSessionIds: ['alice-2', 'dan'] } }]);
    });

    it('a group-leader ack whose leader is not subscribed is NACKed no-leader', async () => {
        const fixture = createGrantedFixture('live-only');
        fixture.snapshots.push(withDirector(createSnapshot(), 'bob'));
        fixture.subscribed.delete('bob');
        const unsubscribedLeader = {
            ...roomBroadcast('alice', FEED, 'to-unsubscribed-leader'),
            delivery: { reliability: 'at-least-once', ack: 'group-leader' }
        } as const;

        const refused = await fixture.service.acceptIncomingMessage(unsubscribedLeader, 'alice');
        fixture.subscribed.add('bob');
        const admitted = await fixture.service.acceptIncomingMessage(
            { ...unsubscribedLeader, id: { ...unsubscribedLeader.id, msgId: 'to-subscribed-leader' } },
            'alice'
        );

        expect(refused.left?.code).toBe('unauthorized');
        await expect.poll(() => readNacks(fixture.sockets.alice)).toEqual([{ msgId: 'to-unsubscribed-leader', reason: 'no-leader' }]);
        expect(admitted.right).toEqual({ kind: 'admitted' });
        await expect.poll(() => readDelivered(fixture.sockets.bob, 'to-subscribed-leader')).toBe(1);
        expect(readDelivered(fixture.sockets.bob, 'to-unsubscribed-leader')).toBe(0);
    });

    it('a room unicast to an unsubscribed session is NACKed unauthorized', async () => {
        const fixture = createGrantedFixture('live-only');
        fixture.subscribed.delete('bob');
        const toBob = { ...roomBroadcast('alice', FEED, 'unicast-to-bob'), targets: { mode: 'unicast', toPeerId: 'bob', groupRef: ROOM } } as const;

        const refused = await fixture.service.acceptIncomingMessage(toBob, 'alice');

        expect(refused.left?.code).toBe('unauthorized');
        await expect.poll(() => readNacks(fixture.sockets.alice)).toEqual([{ msgId: 'unicast-to-bob', reason: 'unauthorized' }]);
        await settle();
        expect(readDelivered(fixture.sockets.bob, 'unicast-to-bob')).toBe(0);
    });

    it('a server producer\'s publication reaches subscribed sessions only', async () => {
        const fixture = createGrantedFixture('live-only');
        fixture.subscribed.clear();
        fixture.subscribed.add('alice').add('bob').add('carol');

        const result = await fixture.router.publish({
            message: roomBroadcast(fixture.router.serverPeerId, FEED, 'produced-for-subscribers'),
            producerId: PRODUCER
        });

        expect(result.status).toBe('sent-live');
        expect(readDeliveredBy(fixture, 'produced-for-subscribers')).toEqual({ alice: 1, 'alice-2': 0, bob: 1, carol: 0, dan: 0 });
    });

    it('a proxy relay reaches subscribed sessions only', async () => {
        const fixture = createGrantedFixture('live-only');
        relayChatOntoFeed(fixture);
        fixture.subscribed.clear();
        fixture.subscribed.add('bob');

        await fixture.service.acceptIncomingMessage(roomBroadcast('alice', 'room.chat', 'relay-for-subscribers'), 'alice');

        await expect.poll(() => readDelivered(fixture.sockets.bob, 'relay-for-subscribers', FEED)).toBe(1);
        await settle();
        expect(readDelivered(fixture.sockets['alice-2'], 'relay-for-subscribers', FEED)).toBe(0);
        expect(readDelivered(fixture.sockets.dan, 'relay-for-subscribers', FEED)).toBe(0);
    });

    it('a demoted spectator keeps subscribe and is refused publish', async () => {
        const fixture = createGrantedFixture('live-only');

        const refused = await fixture.service.acceptIncomingMessage(roomBroadcast('dan', FEED, 'from-spectator'), 'dan');
        await fixture.service.acceptIncomingMessage(roomBroadcast('alice', FEED, 'to-spectator'), 'alice');

        expect(refused.left?.code).toBe('unauthorized');
        await expect.poll(() => readNacks(fixture.sockets.dan)).toEqual([{ msgId: 'from-spectator', reason: 'no-publish-grant' }]);
        await expect.poll(() => readDelivered(fixture.sockets.dan, 'to-spectator')).toBe(1);
        expect(readDelivered(fixture.sockets.bob, 'from-spectator')).toBe(0);
    });
});

describe('a WS topic whose id starts with room.granted. and that no definition names (D1515)', () => {
    it('NACKs a sender without a grant no-publish-grant and delivers its message to nobody', async () => {
        const fixture = createGrantedFixture('live-only');

        const refused = await fixture.service.acceptIncomingMessage(roomBroadcast('carol', NAMED_FEED, 'ungranted'), 'carol');

        expect(refused.left?.code).toBe('unauthorized');
        await expect.poll(() => readNacks(fixture.sockets.carol)).toEqual([{ msgId: 'ungranted', reason: 'no-publish-grant' }]);
        await settle();
        expect(readDeliveredBy(fixture, 'ungranted')).toEqual({ alice: 0, 'alice-2': 0, bob: 0, carol: 0, dan: 0 });
    });

    it('carries a granted publisher\'s message to the subscribed holders of subscribe alone', async () => {
        const fixture = createGrantedFixture('live-only');
        fixture.subscribed.delete('dan');

        expect((await fixture.service.acceptIncomingMessage(roomBroadcast('alice', NAMED_FEED, 'granted'), 'alice')).right)
            .toEqual({ kind: 'admitted' });

        await expect.poll(() => readDelivered(fixture.sockets.bob, 'granted')).toBe(1);
        await settle();
        expect(readDeliveredBy(fixture, 'granted')).toEqual({ alice: 0, 'alice-2': 1, bob: 1, carol: 0, dan: 0 });
        expect(fixture.authorizations[0]?.topic).toEqual({ participation: 'granted', serverProducerIds: [] });
    });

    it('refuses a send that names no room unsupported, before any room is asked', async () => {
        const fixture = createGrantedFixture('live-only');

        const refused = await fixture.service.acceptIncomingMessage(
            ungroupedSend(NAMED_FEED, { mode: 'unicast', toPeerId: 'bob' }),
            'alice'
        );

        expect(refused.left?.code).toBe('unsupported');
        await expect.poll(() => readNacks(fixture.sockets.alice)).toEqual([{ msgId: 'ungrouped', reason: 'unsupported' }]);
        expect(fixture.authorizations).toEqual([]);
    });

    it('leaves an undeclared room topic beside it open to every member', async () => {
        const fixture = createGrantedFixture('live-only');

        await fixture.service.acceptIncomingMessage(roomBroadcast('carol', 'room.granted-feed', 'open'), 'carol');

        await expect.poll(() => readDelivered(fixture.sockets.bob, 'open')).toBe(1);
        expect(fixture.authorizations[0]?.topic).toEqual({ participation: 'members' });
    });

    it('takes no server producer, since no definition lists one', async () => {
        const fixture = createGrantedFixture('live-only');

        const result = await fixture.router.publish({
            message: roomBroadcast(fixture.router.serverPeerId, NAMED_FEED, 'produced'),
            producerId: PRODUCER
        });

        expect(result).toMatchObject({ status: 'refused', refusal: 'topic-not-granted' });
    });

    it('is never resolved from its targets', () => {
        const fixture = createGrantedFixture('live-only');
        const resolver = createWsServerTargetResolver(fixture.socketServer, {
            findGroupSnapshotByRef: () => createSnapshot(),
            grantedTopics: fixture.grantedTopics
        });
        const unfrozen = roomBroadcast('alice', NAMED_FEED, 'unfrozen');

        expect(resolver.requiresFrozenAudience(unfrozen)).toBe(true);
        expect(resolver.resolveBroadcastRecipients?.('room', unfrozen)).toEqual([]);
        expect(resolver.resolvePeerRecipients?.('bob', unfrozen)).toEqual([]);
    });

    it('may be defined granted, for a fanout and producers of its own, and stays granted when that definition is removed', async () => {
        const fixture = createGrantedFixture('live-only');
        fixture.router.defineTopic({ topicId: NAMED_FEED, scope: 'room', participation: 'granted', serverProducerIds: [PRODUCER], fanout: 'live-only' });
        const publish = async (msgId: string) =>
            (await fixture.router.publish({ message: roomBroadcast(fixture.router.serverPeerId, NAMED_FEED, msgId), producerId: PRODUCER })).status;

        expect(await publish('defined')).toBe('sent-live');
        expect(fixture.router.removeTopic({ topicId: NAMED_FEED })).toBe(true);
        expect(await publish('removed')).toBe('refused');
        expect(fixture.grantedTopics.has(NAMED_FEED)).toBe(true);
    });

    it('cannot be defined with another participation', () => {
        const fixture = createGrantedFixture('live-only');

        expect(() => fixture.router.defineTopic({ topicId: NAMED_FEED, scope: 'room', participation: 'members' })).toThrow(/granted by its name/u);
        expect(fixture.router.getTopicPolicy().topics.map((topic) => topic.topicId)).toEqual([FEED]);
    });

    it('takes no fast message', async () => {
        const fixture = createGrantedFixture('live-only');
        const message = roomBroadcast('alice', NAMED_FEED, 'fast');

        const refused = await fixture.service.acceptIncomingMessage({ ...message, delivery: { reliability: 'fast', ack: 'none' } }, 'alice');

        expect(refused.left?.code).toBe('unsupported');
        await settle();
        expect(readDelivered(fixture.sockets.bob, 'fast')).toBe(0);
    });
});

describe('who a receiver\'s none-kept report reaches', () => {
    it('is the origin of a granted topic\'s value, from a subscriber that publishes nothing itself', async () => {
        const fixture = createGrantedFixture('live-only');

        await fixture.service.acceptIncomingMessage(noneKeptReport({ from: 'bob', to: 'alice', topicId: FEED }), 'bob');

        expect(readNacks(fixture.sockets.alice)).toEqual([{ msgId: 'refused-value', reason: 'none-kept' }]);
    });

    it.each<[string, (fixture: GrantedFixture) => void, SessionId, SessionId, string]>([
        ['a reporter whose principal holds no subscribe on the topic', () => undefined, 'carol', 'alice', FEED],
        ['a reporter that never elected to receive the topic', (fixture) => fixture.subscribed.delete('bob'), 'bob', 'alice', FEED],
        ['an origin that may not publish on the topic', () => undefined, 'alice', 'bob', FEED],
        ['a stranger in no room of the reporter\'s', (fixture) => fixture.snapshots.push(withoutSession('alice')), 'bob', 'alice', 'room.chat'],
        ['a room the reporter has left', (fixture) => fixture.snapshots.push(withoutSession('bob')), 'bob', 'alice', 'room.chat'],
        ['a reserved topic', () => undefined, 'bob', 'alice', AppTopics.rtcSignaling]
    ])('is nobody for %s, and the reporter is not answered', async (_, arrange, from, to, topicId) => {
        const fixture = createGrantedFixture('live-only');
        arrange(fixture);

        const refused = await fixture.service.acceptIncomingMessage(noneKeptReport({ from, to, topicId }), from);

        expect(refused.right).toBeUndefined();
        expect(Object.values(fixture.sockets).flatMap(readNacks)).toEqual([]);
    });

    it.each<[string, (fixture: GrantedFixture) => void, SessionId, readonly string[], string, readonly SessionId[]]>([
        ['an origin that may not publish on the topic', () => undefined, 'bob', ['carol', 'alice', 'dan', 'alice-2'], FEED, ['alice', 'alice-2']],
        ['a stranger in no room of the reporter\'s', (fixture) => fixture.snapshots.push(withoutSession('alice')), 'bob', ['alice', 'carol'], 'room.chat', [
            'carol'
        ]],
        ['an origin that does not exist', () => undefined, 'bob', ['nobody', 'alice', 'nobody-2'], 'room.chat', ['alice']],
        ['a spectator, who publishes nothing', () => undefined, 'bob', ['dan', 'alice'], 'room.chat', ['alice']],
        ['a guest whose lease has ended', (fixture) => fixture.snapshots.push(withEndedGuestLease('carol')), 'bob', ['carol', 'alice'], 'room.chat', ['alice']]
    ])('is each permitted origin of a report that also names %s', async (_, arrange, from, named, topicId, reached) => {
        const fixture = createGrantedFixture('live-only');
        arrange(fixture);

        await fixture.service.acceptIncomingMessage(noneKeptReport({ from, to: named, topicId }), from);

        expect(Object.entries(fixture.sockets).filter(([, socket]) => socket.sent.length > 0).map(([sessionId]) => sessionId)).toEqual(reached);
        reached.forEach((sessionId) => expect(readReportedOrigins(fixture.sockets[sessionId])).toEqual([[sessionId]]));
    });

    it.each<[string, SessionId, readonly string[]]>([
        ['whose reporter holds no subscribe on the topic', 'carol', ['alice', 'alice-2']],
        ['whose reporter never elected to receive the topic', 'alice-2', ['alice', 'bob']]
    ])('is none of those named in a report %s', async (_, from, named) => {
        const fixture = createGrantedFixture('live-only');
        fixture.subscribed.delete('alice-2');

        const refused = await fixture.service.acceptIncomingMessage(noneKeptReport({ from, to: named, topicId: FEED }), from);

        expect(refused.left?.code).toBe('unauthorized');
        expect(Object.values(fixture.sockets).flatMap(readNacks)).toEqual([]);
    });

    it.each([['open to members', 'room.chat'], ['granted', FEED]])('costs one read of the room for 199 names on a topic %s', async (_, topicId) => {
        const fixture = createGrantedFixture('live-only');
        const snapshot = createSnapshot();
        fixture.snapshots.push({ ...snapshot, group: { ...snapshot.group, lifecycleState: 'forming' } });
        const strangers = Array.from({ length: 198 }, (_, index) => `stranger-${index}`);

        await fixture.service.acceptIncomingMessage(noneKeptReport({ from: 'bob', to: [...strangers, 'alice'], topicId }), 'bob');

        expect(readReportedOrigins(fixture.sockets.alice)).toEqual([['alice']]);
        expect(fixture.authorizations).toHaveLength(199);
        expect(fixture.roomReads).toEqual([topicId === FEED ? 'authority' : 'snapshot', 'pre-activation policy']);
    });

    it('is answered the same for an origin that does not exist and one that is not connected', async () => {
        const fixture = createGrantedFixture('live-only');
        fixture.snapshots.push(withoutSession('alice'));
        const answers = await Promise.all(
            ['alice', 'nobody'].map(async (to) => await fixture.service.acceptIncomingMessage(noneKeptReport({ from: 'bob', to, topicId: 'room.chat' }), 'bob'))
        );

        expect(answers[0]?.left?.code).toBe('unauthorized');
        expect(answers.map((answer) => answer.left?.code)).toEqual(['unauthorized', 'unauthorized']);
        expect(readNacks(fixture.sockets.bob)).toEqual([]);
    });

    it('is nobody for another NACK that names a room in its envelope', async () => {
        const fixture = createGrantedFixture('live-only');
        const other = newALNackControlMessage(
            { v: 4, msgId: 'other-nack', ts: 1, senderId: 'bob', traceId: 'trace-none-kept-report' },
            toTestALNackPayload({ msgId: 'refused-value', fromPeerId: 'bob', toPeerId: 'alice', reason: 'expired' })
        );

        await fixture.service.acceptIncomingMessage({ ...other, targets: { mode: 'unicast', toPeerId: 'alice', groupRef: ROOM } }, 'bob');

        expect(Object.values(fixture.sockets).flatMap(readNacks)).toEqual([]);
    });

    it('is the origin of a members topic\'s value, a spectator\'s report included', async () => {
        const fixture = createGrantedFixture('live-only');

        await fixture.service.acceptIncomingMessage(noneKeptReport({ from: 'dan', to: 'alice', topicId: 'room.chat' }), 'dan');

        expect(readNacks(fixture.sockets.alice)).toEqual([{ msgId: 'refused-value', reason: 'none-kept' }]);
    });
});

function noneKeptReport(input: { readonly from: SessionId; readonly to: string | readonly string[]; readonly topicId: string; }): ALMessage {
    const [first, ...others] = [input.to].flat().map((peerId) => ({ peerId, lateByMs: 110 }));
    return newALNackControlMessage(
        { v: 4, msgId: `report-${input.from}`, ts: 1, senderId: input.from, traceId: 'trace-none-kept-report' },
        toTestALNackPayload({
            msgId: 'refused-value',
            fromPeerId: input.from,
            toPeerId: first!.peerId,
            reason: 'none-kept',
            refusedChannel: { groupRef: ROOM, topicId: input.topicId, typeId: 'feed.v1', origins: [first!, ...others] }
        })
    );
}

/** Whom each report written to the socket names. */
function readReportedOrigins(socket: TestWebSocket): readonly (readonly string[])[] {
    return socket.sent.map(decodePersistedALMessage).flatMap((sent) => {
        const report = readALNoneKeptReport(sent);
        return report === undefined ? [] : [report.refusedChannel.origins.map(({ peerId }) => peerId)];
    });
}

function withoutSession(sessionId: SessionId): GroupSnapshot {
    const snapshot = createSnapshot();
    return { ...snapshot, activeSessions: snapshot.activeSessions.filter((session) => session.sessionId !== sessionId) };
}

function withEndedGuestLease(principalId: string): GroupSnapshot {
    const snapshot = createSnapshot();
    return {
        ...snapshot,
        members: snapshot.members.map((member) =>
            member.principalId === principalId ? { ...member, guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: 2 } } : member
        )
    };
}

interface GrantedFixtureOptions {
    readonly livePublication?: RallarServerWsRouterOptions['livePublication'];
    /** False leaves the router without a server publish audience reader, as a members-only composition is built. */
    readonly composesServerPublishAudience?: boolean;
}

function createGrantedFixture(fanout: RallarServerWsFanout, options: GrantedFixtureOptions = {}): GrantedFixture {
    const socketServer = new JsonWebSocketServer();
    const sockets = Object.fromEntries(
        (Object.keys(SESSIONS) as SessionId[]).map((sessionId) => [sessionId, new TestWebSocket(`ws://${sessionId}`)])
    ) as Record<SessionId, TestWebSocket>;
    for (const [sessionId, socket] of Object.entries(sockets)) {
        socket.open();
        attachTestWebSocket(socketServer, new ConnectionContext({ id: sessionId, socket }));
    }
    const grantedTopics = new WsGrantedTopicSet();
    const outboundStores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    const snapshots: GroupSnapshot[] = [];
    const readSnapshot = (): GroupSnapshot => snapshots.length > 1 ? snapshots.shift()! : snapshots[0] ?? createSnapshot();
    const subscribed = new Set(Object.keys(SESSIONS) as SessionId[]);
    const subscriptionReads: ReadonlySet<SessionId>[] = [];
    const readSubscribed = () => subscriptionReads.length > 1 ? subscriptionReads.shift()! : subscriptionReads[0] ?? subscribed;
    const readPublicationAuthority = async (_ref: GroupRef, topicId: string) => toSubscribedAuthority(readSnapshot(), topicId, readSubscribed());
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: outboundStores.workQueue,
        outboundStores,
        socket: socketServer,
        name: 'server-1',
        forwardsRoomScopedMessages: false,
        readAuthenticatedConnectionScope: () => ({
            scope: { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId },
            expiresAtEpochMs: Number.MAX_SAFE_INTEGER
        }),
        targetResolver: createWsServerTargetResolver(socketServer, { findGroupSnapshotByRef: () => createSnapshot(), grantedTopics })
    });
    onTestFinished(() => service.dispose());
    const authorizations: RallarServerWsRoomAuthorizationInput[] = [];
    const roomReads: GrantedFixture['roomReads'] = [];
    const authorizeGroupRoom = createGroupRoomWsAuthorizer({
        readGroupSnapshot: () => {
            roomReads.push('snapshot');
            return readSnapshot();
        },
        readPublicationAuthority: async (ref, topicId) => {
            roomReads.push('authority');
            return await readPublicationAuthority(ref, topicId);
        },
        readPreActivationAppData: () => {
            roomReads.push('pre-activation policy');
            return 'allowed';
        },
        nowEpochMs: Date.now
    });
    const router = new RallarServerWsRouter(service, {
        grantedTopics,
        fastMessages: NO_FAST_MESSAGES,
        authorizeRoomMessage: (input) => {
            authorizations.push(input);
            return authorizeGroupRoom(input);
        },
        readServerPublishAudience: options.composesServerPublishAudience === false
            ? undefined
            : createServerPublishRoomAudienceReader({
                readGroupSnapshot: () => Promise.resolve(readSnapshot()),
                readPublicationAuthority,
                nowEpochMs: Date.now
            }),
        livePublication: options.livePublication
    }).install().defineTopic({
        topicId: FEED,
        scope: 'room',
        participation: 'granted',
        serverProducerIds: [PRODUCER],
        fanout
    });
    return {
        service,
        router,
        socketServer,
        grantedTopics,
        outboundStores,
        sockets,
        authorizations,
        roomReads,
        snapshots,
        subscribed,
        subscriptionReads
    };
}

/** Each subscribed session's live row on the topic, asserted by its one live client generation. */
function toSubscribedAuthority(
    snapshot: GroupSnapshot,
    topicId: string,
    subscribed: ReadonlySet<SessionId>
): GroupPublicationAuthority {
    const sessionIds = [...subscribed];
    return {
        snapshot,
        subscriptions: sessionIds.map((sessionId): GroupTopicSubscription => ({
            sessionId,
            principalId: SESSIONS[sessionId],
            topicId,
            connectionGenerationId: `client-generation-${sessionId}`,
            leaseExpiresAtEpochMs: Date.now() + 120_000
        })),
        liveSessionGenerations: Object.fromEntries(sessionIds.map((sessionId) => [sessionId, [`client-generation-${sessionId}`]]))
    };
}

function withDirector(snapshot: GroupSnapshot, sessionId: SessionId): GroupSnapshot {
    const appointment = createRallarGroupDirectorAppointment({ session: { clientId: SESSIONS[sessionId], sessionId }, now: Date.now() });
    return { ...snapshot, group: { ...snapshot.group, metadata: mergeRallarGroupDirectorMetadata(snapshot.group.metadata, appointment) } };
}

function relayChatOntoFeed(fixture: GrantedFixture): void {
    fixture.router.proxy({
        id: 'chat-to-feed',
        from: { topicId: 'room.chat' },
        transform: (message) => ({ ...message.raw, route: { ...message.raw.route, topicId: FEED } })
    });
}

/** The room with every session live; `overrides` replaces a principal's grant (undefined removes it). */
function createSnapshot(
    overrides: Readonly<Record<string, GroupPublicationTopicPermissions | undefined>> = {}
): GroupSnapshot {
    const principalIds = [...new Set(Object.values(SESSIONS))];
    const grants = { ...GRANTS, ...overrides };
    const group = createTestGroup({ ...ROOM, snapshotVersion: 3, presenceVersion: 1, activeMemberCount: principalIds.length });
    return {
        causalRevision: { groupRevision: 3, presenceRevision: 1 },
        group,
        members: principalIds.map((principalId): GroupMember => ({
            ...ROOM,
            principalId,
            role: principalId === 'alice' ? 'owner' : principalId === 'dan' ? 'spectator' : 'member',
            status: 'active',
            joined: group.created,
            updated: group.updated,
            left: null,
            removed: null,
            banned: null,
            invitedByPrincipalId: null,
            invitationExpiresAtEpochMs: null
        })),
        activeSessions: (Object.entries(SESSIONS) as [SessionId, string][]).map(([sessionId, principalId]): GroupPresenceSession => ({
            ...ROOM,
            principalId,
            sessionId,
            generationId: `generation-${sessionId}`,
            connectionGenerationId: `ws-generation-${sessionId}`,
            publicationKey: null,
            drainingAtEpochMs: null,
            generationVersion: 1,
            status: 'active',
            connectedAtEpochMs: 1,
            lastHeartbeatAtEpochMs: 2,
            expiresAtEpochMs: 4_000_000_000_000,
            disconnectedAtEpochMs: null,
            disconnectReason: null
        })),
        memberCount: principalIds.length,
        onlineMemberCount: principalIds.length,
        publicationGrants: Object.entries(grants)
            .filter((entry): entry is [string, GroupPublicationTopicPermissions] => entry[1] !== undefined)
            .sort(([left], [right]) => left < right ? -1 : 1)
            .map(([principalId, permissions]) => ({ ...ROOM, principalId, topics: { [FEED]: permissions, [NAMED_FEED]: permissions }, updated: group.updated }))
    };
}

function roomBroadcast(senderId: string, topicId: string, msgId: string): ALMessage {
    const base = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId,
        route: newALEventRoute(topicId, ROOM.groupId, msgId),
        scope: 'room',
        typeId: 'feed.v1',
        resource: { msgId },
        options: {
            groupRef: ROOM,
            ttlMs: 30_000
        }
    });
    return { ...base, id: { ...base.id, msgId } };
}

/** A send that names no room: a world or all broadcast, or a unicast without a GroupRef. */
function ungroupedSend(topicId: string, targets: ALTargets, senderId = 'alice'): ALMessage {
    const base = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId,
        route: newALEventRoute(topicId, 'world', 'ungrouped'),
        scope: 'world',
        typeId: 'feed.v1',
        resource: {}
    });
    return { ...base, id: { ...base.id, msgId: 'ungrouped' }, targets };
}

async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 50));
}

function readDelivered(socket: TestWebSocket, msgId: string, topicId?: string): number {
    return socket.sent.map(decodePersistedALMessage)
        .filter((sent) => sent.id.msgId === msgId && (topicId === undefined || sent.route.topicId === topicId)).length;
}

function readDeliveredBy(fixture: GrantedFixture, msgId: string): Readonly<Record<SessionId, number>> {
    return Object.fromEntries(
        Object.entries(fixture.sockets).map(([sessionId, socket]) => [sessionId, readDelivered(socket, msgId)])
    ) as Record<SessionId, number>;
}

function readOriginReceipts(socket: TestWebSocket, msgId: string) {
    return socket.sent.map(decodePersistedALMessage).flatMap((sent) => {
        const control = parseALControlMessage(sent);
        return control?.type === 'receipt' && control.payload.msgId === msgId
            ? [{ phase: control.payload.phase, expected: control.payload.expectedRecipientPeerIds, confirmed: control.payload.confirmedRecipientPeerIds }]
            : [];
    });
}

function readNacks(socket: TestWebSocket): readonly Readonly<{ msgId: string; reason: string; }>[] {
    return socket.sent.map(decodePersistedALMessage).flatMap((sent) => {
        const control = parseALControlMessage(sent);
        return control?.type === 'nack' ? [{ msgId: control.payload.msgId, reason: control.payload.reason }] : [];
    });
}

async function readOutboxRowCount(fixture: GrantedFixture, msgId: string): Promise<number> {
    const workQueue = fixture.outboundStores.workQueue;
    const rows = await Promise.all((await workQueue.getAllKeys()).map((key) => workQueue.getItem(key)));
    return rows.filter((row) => row?.resource.includes(msgId) === true && !row.resource.includes('al.control')).length;
}
