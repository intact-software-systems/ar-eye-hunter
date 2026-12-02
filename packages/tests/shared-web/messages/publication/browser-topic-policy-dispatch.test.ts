import { describe, expect, it } from 'vitest';

import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserGrantedTopics } from '@shared-web/browser/messages/publication/browser-granted-topics.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { createDefaultApiMiddlewareTestDouble } from '../../api-middleware-test-double.ts';
import { toQueuedMessageAdmission } from '../browser-message-sender-fixture.ts';

const ROOM_REF: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const CARRIERS: readonly ALDeliveryCarrier[] = ['ws', 'rtc'];

interface TopicPolicyDispatchFixture {
    readonly dispatch: BrowserRallarMessageDispatch;
    readonly deliveries: BrowserRallarDeliveryRegistry;
    readonly context: ApiMiddleware;
    /** Every carrier admission the dispatch reached, by carrier. */
    readonly admitted: ALDeliveryCarrier[];
}

/**
 * The two differences A7 names, pinned as the page behaves before it reads the server's topic policy. The WS server's
 * own answers are pinned in `rallar-server-ws-ingress-refusal.test.ts` (D482) and `ws-room-granted-delivery.test.ts`.
 */
describe('a send the WS server refuses by its topic policy, before the page reads that policy (A7)', () => {
    it.each(CARRIERS)(
        'carries over %s a lane send on a topic only the server declares granted: no channel declares it and no grant row names it',
        async (carrier) => {
            const fixture = createTopicPolicyDispatchFixture();
            const message = toRoomSend(fixture.context.session.sessionId, 'room.server-granted-feed');

            expect(await readDispatchedState(fixture, message, carrier)).toBe('queued');
            expect(fixture.admitted).toEqual([carrier]);
        }
    );

    it.each(CARRIERS)(
        'carries over %s a live publication on a topic whose server fanout is outbox',
        async (carrier) => {
            const fixture = createTopicPolicyDispatchFixture();
            const message = toLivePublication(toRoomSend(fixture.context.session.sessionId, 'room.outbox-feed'));

            expect(await readDispatchedState(fixture, message, carrier)).toBe('queued');
            expect(fixture.admitted).toEqual([carrier]);
        }
    );
});

async function readDispatchedState(
    fixture: TopicPolicyDispatchFixture,
    message: ALMessage,
    carrier: ALDeliveryCarrier
): Promise<string | undefined> {
    const handle = fixture.deliveries.open({ message, carrier, readDeadlineEpochMs: Date.now });
    fixture.dispatch.send({
        context: fixture.context,
        message,
        carrier,
        requestedConfiguration: undefined,
        rtcCapture: { status: 'unavailable', reason: 'absent' },
        canFallback: false,
        admittedCopy: false,
        payloadIssues: [],
        access: 'members',
        onStorageUnavailable: 'refuse',
        publication: undefined
    });
    return (await handle.wait({ until: ['queued'] })).lifecycle?.state;
}

function createTopicPolicyDispatchFixture(): TopicPolicyDispatchFixture {
    const admitted: ALDeliveryCarrier[] = [];
    const admit = (carrier: ALDeliveryCarrier) => ({
        enqueueOutboxIfAbsent: async (message: ALMessage) => {
            admitted.push(carrier);
            return await Promise.resolve(toQueuedMessageAdmission(message));
        }
    });
    const context = createDefaultApiMiddlewareTestDouble({
        middleware: { webSocketQueueBox: admit('ws'), rtcRxStreamer: admit('rtc') }
    });
    const deliveries = new BrowserRallarDeliveryRegistry({
        nowMs: Date.now,
        retainTerminalMs: 100,
        maxEntries: 8,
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
        // The room is cached and no grant row names the topic: the principal holds neither permission on it.
        readPublicationPermissions: () => ({ publish: false, subscribe: false }),
        grantedTopics: new BrowserGrantedTopics({ findGroupSnapshot: () => undefined })
    });
    return { dispatch, deliveries, context, admitted };
}

function toRoomSend(senderId: string, topicId: string): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId,
        route: { topicId, contextId: ROOM_REF.groupId, resourceId: 'one' },
        groupRef: ROOM_REF,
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
