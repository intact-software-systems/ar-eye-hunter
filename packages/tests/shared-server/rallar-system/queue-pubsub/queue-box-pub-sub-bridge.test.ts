import { Temporal } from '@js-temporal/polyfill';
import { toPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import {
    createQueueBoxPubSubOutboxPublisher,
    installQueueBoxPubSubBridge,
    type CreateQueueBoxPubSubOutboxPublisherOptions,
    type InstallQueueBoxPubSubBridgeOptions,
    type QueueBoxPubSubOutboxPublisher,
    type QueueBoxPubSubWsService
} from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts';
import type { QueueBoxPubSubBridge, QueueBoxPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import {
    newALBroadcastMessage,
    newALRoute,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { newALServerControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage, decodePersistedALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import type { ALOutboundCapturedPolicy } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import {
    captureALOutboundCreationExpiry,
    toALOutboundCanonicalKey,
    toALOutboundIdentityEntry,
    toALOutboundIdentityKey,
    toALOutboundMessageReference
} from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import { WsCapturedAudienceReadDeadlineError } from '@shared/services/ws-queue-box-server/scope/read-ws-queue-box-server-eligible-audience.ts';
import type { WsQueueBoxServerClusterPublication } from '@shared/services/ws-queue-box-server/ws-queue-box-server-cluster-publication.ts';
import type {
    CapturedWsRecipientEligibilityInputDto,
    WsCapturedRecipientEligibilityFilter,
    WsCapturedRecipientEligibilityFilters,
    WsServerLiveSendInputDto,
    WsServerLiveSendResult
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerReceiptObservation } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-observation.ts';
import type { WsOutsideAudienceJudgement } from '@shared/services/ws-queue-box-server/ws-queue-box-server-track-order.ts';
import { ExpectedConnectionHolds } from '@shared/websocket/expected-connection-holds.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { createManualTimers } from '../../../shared/resilience/manual-timers.ts';

/** A publication whose commit handed no policy, so the publisher reads the stored one. */
const STORED_POLICY_HANDOFF: WsQueueBoxServerClusterPublication.Handoff = {
    committedPolicy: undefined,
    deferObservation: undefined,
    judgedDrops: undefined
};

type InstallTestQueueBoxPubSubBridgeOptions =
    & CreateQueueBoxPubSubOutboxPublisherOptions
    & Omit<InstallQueueBoxPubSubBridgeOptions, 'publisher'>;

/** One instance joined to the bridge: its publisher, the fake service each publication passes as local delivery. */
interface TestQueueBoxPubSubInstance {
    readonly publisher: QueueBoxPubSubOutboxPublisher;
    readonly localDelivery: QueueBoxPubSubWsService;
    readonly readiness: Promise<void>;
}

interface TestQueueBoxPubSubBridge extends QueueBoxPubSubBridge {
    readonly published: PublishedQueueMessage[];
    readonly subscribedChannels: string[];
    readonly subscriber?: Parameters<QueueBoxPubSubBridge['subscribe']>[1];
}

interface PublishedQueueMessage {
    readonly channel: string;
    readonly message: QueueBoxPubSubMessage;
}

describe('QueueBoxPubSubBridge', () => {
    it('exposes the actual transport subscription as readiness', async () => {
        const subscription = Promise.withResolvers<void>();
        const timingEvents: RallarTimingEvent[] = [];
        const bridge: QueueBoxPubSubBridge = {
            publish: async () => undefined,
            subscribe: async () => await subscription.promise
        };
        const wsQBoxServerService = createTestQueueBoxPubSubWsService();

        const { readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge,
            channel: 'queuebox-events',
            publisherId: 'publisher-1',
            timing: (event) => timingEvents.push(event)
        });

        expect(readiness).toBeInstanceOf(Promise);
        let ready = false;
        void readiness.then(() => {
            ready = true;
        });
        await Promise.resolve();
        expect(ready).toBe(false);

        subscription.resolve();
        await readiness;

        expect(ready).toBe(true);
        const listenerEvent = timingEvents.find(
            (event) => event.operation === 'listener-subscribe'
        );
        expect(listenerEvent).toMatchObject({
            component: 'queuebox-pubsub',
            operation: 'listener-subscribe',
            status: 'ok',
            details: { channel: 'queuebox-events' }
        });
        expect(Object.keys(listenerEvent?.details ?? {})).toEqual(['channel']);
    });

    it('rejects readiness when the transport subscription fails', async () => {
        const failure = new Error('subscription failed');
        const timingEvents: RallarTimingEvent[] = [];
        const bridge: QueueBoxPubSubBridge = {
            publish: async () => undefined,
            subscribe: async () => {
                throw failure;
            }
        };
        const wsQBoxServerService = createTestQueueBoxPubSubWsService();
        const reportFailure = vi
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        onTestFinished(() => reportFailure.mockRestore());

        const { readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge,
            channel: 'queuebox-events',
            publisherId: 'publisher-1',
            timing: (event) => timingEvents.push(event)
        });

        expect(readiness).toBeInstanceOf(Promise);
        await expect(readiness).rejects.toBe(failure);
        expect(timingEvents).toContainEqual(expect.objectContaining({
            component: 'queuebox-pubsub',
            operation: 'listener-subscribe',
            status: 'error',
            details: { channel: 'queuebox-events' },
            error: {
                name: 'Error',
                message: 'subscription failed'
            }
        }));
        expect(reportFailure).toHaveBeenCalledWith(
            'QueueBox pub/sub bridge listener failed:',
            failure
        );
    });

    it('publishes a durable outbox key and sends the message to local recipients', async () => {
        const bridge = createBridge();
        const deliveredMessages: ALMessage[] = [];
        const wsQBoxServerService = createTestQueueBoxPubSubWsService({
            sendToTargetsWithResult: (message) => {
                deliveredMessages.push(message);
                return sentLiveResult(message);
            }
        });

        const { publisher, localDelivery } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge,
            channel: 'queuebox-events',
            publisherId: 'publisher-1'
        });
        const entry = createWsOutboxEntry();

        const message = decodePersistedALMessage(entry.resource);
        await publisher.publish({ message, entry, ...STORED_POLICY_HANDOFF }, localDelivery);

        expect(bridge.published).toEqual([
            {
                channel: 'queuebox-events',
                message: {
                    key: entry.key,
                    channel: 'queuebox-events',
                    publisherId: 'publisher-1',
                    typeId: EnqueuedType.WS_OUTBOX,
                    delivery: 'key',
                    expiresAtMs: decodePersistedALMessage(entry.resource).constraints?.expiresAtMs
                }
            }
        ]);
        expect(bridge.subscribedChannels).toEqual(['queuebox-events']);
        expect(deliveredMessages).toEqual([message]);
    });

    it('names the receipt control\'s trace on its cluster publication', async () => {
        const observations: WsQueueBoxServerReceiptObservation[] = [];
        const { publisher, localDelivery } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService(),
            bridge: createBridge(),
            channel: 'queuebox-events',
            publisherId: 'publisher-1',
            receiptObserver: (observation) => observations.push(observation)
        });
        const receipt = decodePersistedALMessageValue({
            ...newALServerControlMessage({ v: 4, msgId: 'receipt-1', senderId: 'server', ts: Date.now(), traceId: 'trace-receipt-subject-1' }, {
                type: 'receipt',
                payload: {
                    msgId: 'subject',
                    originPeerId: 'origin',
                    phase: 'complete',
                    expectedRecipientPeerIds: ['recipient'],
                    confirmedRecipientPeerIds: ['recipient'],
                    outsideAudienceRecipientPeerIds: [],
                    snapshotVersion: 7,
                    observedAtEpochMs: 1000
                }
            }),
            constraints: { expiresAtMs: Date.now() + 30_000 }
        });

        await publisher.publish({
            message: receipt,
            entry: QueueBoxUtilities.toResourceEntryFromMsg(receipt, EnqueuedType.WS_OUTBOX, Temporal.Now.instant()),
            ...STORED_POLICY_HANDOFF
        }, localDelivery);

        expect(observations).toEqual([expect.objectContaining({
            kind: 'receipt-publication',
            receiptControlMsgId: 'receipt-1',
            traceId: 'trace-receipt-subject-1',
            publisherId: 'publisher-1',
            outcome: 'returned'
        })]);
    });

    it('marks the exact key before a held cluster publish and after its return', async () => {
        const release = Promise.withResolvers<void>();
        const timingEvents: RallarTimingEvent[] = [];
        const bridge: QueueBoxPubSubBridge = {
            publish: async () => await release.promise,
            subscribe: async () => undefined
        };
        const wsQBoxServerService = createTestQueueBoxPubSubWsService();
        const { publisher, localDelivery } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge,
            channel: 'queuebox-events',
            publisherId: 'publisher-1',
            timing: (event) => timingEvents.push(event)
        });
        const entry = createWsOutboxEntry();
        const publishing = publisher.publish({ message: decodePersistedALMessage(entry.resource), entry, ...STORED_POLICY_HANDOFF }, localDelivery);

        expect(timingEvents.filter((event) => event.operation === 'outbox-cluster-publish-start'))
            .toEqual([expect.objectContaining({
                status: 'ok',
                details: expect.objectContaining(entry.key)
            })]);
        expect(timingEvents.some((event) => event.operation === 'outbox-cluster-publish')).toBe(false);

        release.resolve();
        await publishing;
        expect(timingEvents.map((event) => event.operation)).toContain('outbox-cluster-publish');
    });

    it.each(['returned', 'error', 'throwing-timing'] as const)('separates held captured-policy read from local send with its %s outcome', async (outcome) => {
        const events: RallarTimingEvent[] = [];
        const entered = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const sends: WsServerLiveSendInputDto[] = [];
        const service = createTestQueueBoxPubSubWsService({
            sends,
            readAudience: async () => {
                entered.resolve();
                await release.promise;
                if (outcome === 'error') {
                    throw new Error('captured policy unavailable');
                }
                return ['captured-session'];
            },
            sendToTargetsWithResult: (message) => {
                expect(events.filter((event) => event.operation === 'outbox-captured-policy-read')).toHaveLength(1);
                expect(events.some((event) => event.operation === 'outbox-direct-send')).toBe(false);
                return sentLiveResult(message);
            }
        });
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: service,
            bridge: createBridge(),
            channel: 'queuebox-events',
            publisherId: 'publisher',
            timing: (event) => {
                events.push(event);
                if (outcome === 'throwing-timing') {
                    throw new Error('optional publication timing failed');
                }
            }
        });
        await readiness;
        const entry = createWsOutboxEntry();
        const publication = publisher.publish({ message: decodePersistedALMessage(entry.resource), entry, ...STORED_POLICY_HANDOFF }, localDelivery);
        await entered.promise;
        expect(events.some((event) => event.operation === 'outbox-cluster-publish')).toBe(true);
        expect(events.some((event) => event.operation === 'outbox-captured-policy-read')).toBe(false);
        expect(sends).toEqual([]);
        release.resolve();
        if (outcome === 'error') {
            await expect(publication).rejects.toThrow('captured policy unavailable');
        }
        else {
            await publication;
        }
        expect(events.filter((event) => event.operation === 'outbox-captured-policy-read')).toEqual([
            expect.objectContaining({ status: outcome === 'error' ? 'error' : 'ok', details: expect.objectContaining(entry.key) })
        ]);
        expect(sends).toHaveLength(outcome === 'error' ? 0 : 1);
        if (outcome !== 'error') {
            expect(sends[0]?.admittedPeerIds).toEqual(['captured-session']);
        }
    });

    it('marks a rejected cluster publish without claiming a returned publication', async () => {
        const timingEvents: RallarTimingEvent[] = [];
        const failure = new Error('publication unavailable');
        const { publisher, localDelivery } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService(),
            bridge: {
                publish: async () => {
                    throw failure;
                },
                subscribe: async () => undefined
            },
            channel: 'queuebox-events',
            publisherId: 'publisher-1',
            timing: (event) => timingEvents.push(event)
        });
        const entry = createWsOutboxEntry();

        await expect(publisher.publish({ message: decodePersistedALMessage(entry.resource), entry, ...STORED_POLICY_HANDOFF }, localDelivery)).rejects.toBe(
            failure
        );
        expect(
            timingEvents.filter((event) => event.operation.startsWith('outbox-cluster-publish'))
                .map((event) => event.operation)
        ).toEqual([
            'outbox-cluster-publish-start',
            'outbox-cluster-publish-error'
        ]);
        expect(timingEvents.find((event) => event.operation === 'outbox-cluster-publish-error'))
            .toMatchObject({ status: 'error', details: expect.objectContaining(entry.key) });
    });

    it('holds rows for a session whose upgrade committed here, keeping the newest when the hold is full', async () => {
        const timingEvents: RallarTimingEvent[] = [];
        const held: ALMessage[] = [];
        let socketOpened = false;
        const wsQBoxServerService = createTestQueueBoxPubSubWsService({
            readAudience: async () => ['awaited-session'],
            sendToTargetsWithResult: (message, _recipients, admittedPeerIds) => {
                if (socketOpened && admittedPeerIds?.length === 1 && admittedPeerIds[0] === 'awaited-session') {
                    held.push(message);
                }
                return noRecipientLiveSendResult(message);
            }
        });
        const holds = wsQBoxServerService.socket.expectedConnections;
        holds.expect({ id: 'awaited-session', generationId: 'generation-1', expiresAtEpochMs: Date.now() + 60_000 });
        const { publisher, localDelivery } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge: createBridge(),
            channel: 'queuebox-events',
            publisherId: 'publisher-1',
            timing: (event) => timingEvents.push(event)
        });
        const rowCount = ExpectedConnectionHolds.MAX_HELD_SENDS_PER_CONNECTION + 6;
        const messages: ALMessage[] = [];
        for (let index = 0; index < rowCount; index += 1) {
            const entry = createWsOutboxEntry();
            messages.push(decodePersistedALMessage(entry.resource));
            await publisher.publish({ message: messages.at(-1)!, entry, ...STORED_POLICY_HANDOFF }, localDelivery);
        }
        // Rows addressed to the session while its connect waits; the connect's own rows arrive last.
        socketOpened = true;
        holds.open({ id: 'awaited-session', generationId: 'generation-1' });

        // A held send runs behind the session's earlier held sends, so it lands on a later turn.
        await expect.poll(() => held).toHaveLength(ExpectedConnectionHolds.MAX_HELD_SENDS_PER_CONNECTION);
        expect(held.at(-1)).toEqual(messages.at(-1));
        const evicted = timingEvents
            .filter((event) => event.operation === 'outbox-direct-send')
            .reduce((sum, event) => sum + Number(event.details?.deferEvictedCount ?? 0), 0);
        expect(evicted).toBe(6);
    });

    it('logs a failing held send and still sends the session\'s next held row', async () => {
        const held: ALMessage[] = [];
        let socketOpened = false;
        let heldSendCount = 0;
        const failure = new Error('held send failed');
        const loggedErrors: (readonly [string, Error])[] = [];
        const consoleError = vi.spyOn(console, 'error').mockImplementation((message: string, error: Error) => {
            loggedErrors.push([message, error]);
        });
        onTestFinished(() => consoleError.mockRestore());
        const wsQBoxServerService = createTestQueueBoxPubSubWsService({
            readAudience: async () => ['awaited-session'],
            sendToTargetsWithResult: (message, _recipients, admittedPeerIds) => {
                if (socketOpened && admittedPeerIds?.length === 1 && admittedPeerIds[0] === 'awaited-session') {
                    heldSendCount += 1;
                    if (heldSendCount === 1) {
                        throw failure;
                    }
                    held.push(message);
                }
                return noRecipientLiveSendResult(message);
            }
        });
        const holds = wsQBoxServerService.socket.expectedConnections;
        holds.expect({ id: 'awaited-session', generationId: 'generation-1', expiresAtEpochMs: Date.now() + 60_000 });
        const { publisher, localDelivery } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge: createBridge(),
            channel: 'queuebox-events',
            publisherId: 'publisher-1'
        });
        const messages: ALMessage[] = [];
        for (let index = 0; index < 2; index += 1) {
            const entry = createWsOutboxEntry();
            messages.push(decodePersistedALMessage(entry.resource));
            await publisher.publish({ message: messages.at(-1)!, entry, ...STORED_POLICY_HANDOFF }, localDelivery);
        }
        socketOpened = true;
        holds.open({ id: 'awaited-session', generationId: 'generation-1' });

        await expect.poll(() => held).toEqual([messages[1]]);
        expect(heldSendCount).toBe(2);
        expect(loggedErrors).toEqual([['Held WebSocket send failed:', failure]]);
    });

    it('releases the session\'s next held row at the deadline when a held send\'s re-check never settles', async () => {
        const held: string[] = [];
        const rechecks: string[] = [];
        const loggedErrors: (readonly [string, boolean])[] = [];
        const consoleError = vi.spyOn(console, 'error').mockImplementation((message: string, error: Error) => {
            loggedErrors.push([message, error instanceof WsCapturedAudienceReadDeadlineError]);
        });
        onTestFinished(() => consoleError.mockRestore());
        const timers = createManualTimers(1_000);
        const service = createTestQueueBoxPubSubWsService({
            readAudience: async () => ['late'],
            requiresFrozenAudience: () => true,
            sendToTargetsWithResult: (message, recipientSessionIds) => {
                if (recipientSessionIds?.includes('late')) {
                    held.push(message.id.msgId);
                }
                return recipientSessionIds?.length ? sentLiveResult(message) : noRecipientLiveSendResult(message);
            }
        });
        service.socket.expectedConnections.expect({ id: 'late', generationId: 'generation', expiresAtEpochMs: Date.now() + 60_000 });
        const rows = [createCanonicalRoomOutboxEntry(Date.now()), createCanonicalRoomOutboxEntry(Date.now() + 1)];
        const [stalledMsgId, nextMsgId] = rows.map((row) => decodePersistedALMessage(row.resource).id.msgId);
        let socketOpened = false;
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: service,
            bridge: createBridge(),
            channel: 'queuebox-events',
            publisherId: 'local',
            timers,
            capturedRecipientEligibilityFilters: toUnjudgedRecheckFilters(async (input) => {
                rechecks.push(input.message.id.msgId);
                if (!socketOpened) {
                    return [];
                }
                return input.message.id.msgId === stalledMsgId
                    ? await new Promise<readonly string[]>(() => undefined)
                    : input.candidateSessionIds;
            })
        });
        await readiness;
        for (const row of rows) {
            await publisher.publish({ message: decodePersistedALMessage(row.resource), entry: row, ...STORED_POLICY_HANDOFF }, localDelivery);
        }

        socketOpened = true;
        service.socket.expectedConnections.open({ id: 'late', generationId: 'generation' });
        await expect.poll(() => rechecks).toEqual([stalledMsgId, nextMsgId, stalledMsgId]);
        expect(timers.pendingCount()).toBe(1);
        await timers.advance(4_999);
        expect(held).toEqual([]);
        await timers.advance(1);

        await expect.poll(() => held).toEqual([nextMsgId]);
        expect(loggedErrors).toEqual([['Held WebSocket send failed:', true]]);
    });

    it('excludes late joiners from the captured audience on both publishing and receiving instances', async () => {
        const bridge = createBridge();
        const entry = createWsOutboxEntry();
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const addressed: Array<readonly string[] | undefined> = [];
        const wsQBoxServerService = createTestQueueBoxPubSubWsService({
            outbox,
            readAudience: async () => ['admitted-session'],
            sendToTargetsWithResult: (message, recipientSessionIds) => {
                addressed.push(recipientSessionIds);
                return sentLiveResult(message);
            }
        });
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local',
            capturedRecipientEligibilityFilters: toUnjudgedRecheckFilters(async (input) => input.candidateSessionIds)
        });
        await readiness;

        await publisher.publish({ message: decodePersistedALMessage(entry.resource), entry, ...STORED_POLICY_HANDOFF }, localDelivery);
        await bridge.subscriber!(toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined }));

        expect(addressed).toEqual([['admitted-session'], ['admitted-session']]);
    });

    it('re-checks a frozen-audience room row\'s captured sessions before the local and the remote send (D498)', async () => {
        const bridge = createBridge();
        const entry = createCanonicalRoomOutboxEntry(Date.now());
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const addressed: Array<readonly string[] | undefined> = [];
        const rechecked: Array<readonly string[]> = [];
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                readAudience: async () => ['subscriber', 'revoked'],
                requiresFrozenAudience: () => true,
                sendToTargetsWithResult: (message, recipientSessionIds) => {
                    addressed.push(recipientSessionIds);
                    return sentLiveResult(message);
                }
            }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local',
            capturedRecipientEligibilityFilters: toUnjudgedRecheckFilters(async (input) => {
                rechecked.push(input.candidateSessionIds);
                return input.candidateSessionIds.filter((sessionId) => sessionId !== 'revoked');
            })
        });
        await readiness;

        await publisher.publish({ message: decodePersistedALMessage(entry.resource), entry, ...STORED_POLICY_HANDOFF }, localDelivery);
        await bridge.subscriber!(toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined }));

        expect(rechecked).toEqual([['subscriber', 'revoked'], ['subscriber', 'revoked']]);
        expect(addressed).toEqual([['subscriber'], ['subscriber']]);
    });

    it('has the remote instance send the ordering report from the notice\'s judgement after its local copies, the origin\'s socket being anywhere', async () => {
        const bridge = createBridge();
        const entry = createCanonicalRoomOutboxEntry(Date.now());
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const orderingReports: OrderingReportSend[] = [];
        const sends: WsServerLiveSendInputDto[] = [];
        await installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                readAudience: async () => ['subscriber', 'revoked'],
                orderingReports,
                sends
            }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local'
        }).readiness;

        await bridge.subscriber!(
            toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: ['revoked'] })
        );

        expect(orderingReports).toEqual([{
            msgId: decodePersistedALMessage(entry.resource).id.msgId,
            audiencePeerIds: ['subscriber', 'revoked'],
            judgedDrops: ['revoked'],
            localSendsBefore: 1
        }]);
    });

    it('sends nothing and requeues a remote frozen-audience row whose re-check cannot read (D498)', async () => {
        const bridge = createBridge();
        const entry = { ...createCanonicalRoomOutboxEntry(Date.now()), status: EntityStatus.RESERVED };
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const sends: WsServerLiveSendInputDto[] = [];
        await installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                sends,
                readAudience: async () => ['subscriber'],
                requiresFrozenAudience: () => true
            }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local',
            capturedRecipientEligibilityFilters: toUnjudgedRecheckFilters(async () => {
                throw new Error('snapshot probe failed');
            })
        }).readiness;

        await bridge.subscriber!(toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined }));

        expect(sends).toEqual([]);
        expect((await outbox.getItem(entry.key))?.status).toBe(EntityStatus.RETRY);
    });

    it('rejects the local publish of a frozen-audience row whose re-check cannot read, after publishing its cluster notice, so the row retries (D498)', async () => {
        const bridge = createBridge();
        const entry = createCanonicalRoomOutboxEntry(Date.now());
        const sends: WsServerLiveSendInputDto[] = [];
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                sends,
                readAudience: async () => ['subscriber'],
                requiresFrozenAudience: () => true
            }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local',
            capturedRecipientEligibilityFilters: toUnjudgedRecheckFilters(async () => {
                throw new Error('snapshot probe failed');
            })
        });
        await readiness;

        const publication = () => publisher.publish({ message: decodePersistedALMessage(entry.resource), entry, ...STORED_POLICY_HANDOFF }, localDelivery);
        await expect(publication()).rejects.toThrow('snapshot probe failed');
        await expect(publication()).rejects.toThrow('snapshot probe failed');

        expect(sends).toEqual([]);
        expect(bridge.published.map((published) => published.message.key)).toEqual([entry.key, entry.key]);
    });

    it('sends two held frozen-audience rows to their session in the order they were held however long their re-checks take', async () => {
        const held: string[] = [];
        const service = createTestQueueBoxPubSubWsService({
            readAudience: async () => ['late'],
            requiresFrozenAudience: () => true,
            sendToTargetsWithResult: (message, recipientSessionIds) => {
                if (recipientSessionIds?.includes('late')) {
                    held.push(message.id.msgId);
                }
                return recipientSessionIds?.length ? sentLiveResult(message) : noRecipientLiveSendResult(message);
            }
        });
        service.socket.expectedConnections.expect({ id: 'late', generationId: 'generation', expiresAtEpochMs: Date.now() + 60_000 });
        let rechecks = 0;
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: service,
            bridge: createBridge(),
            channel: 'queuebox-events',
            publisherId: 'local',
            capturedRecipientEligibilityFilters: toUnjudgedRecheckFilters(async (input) => {
                rechecks += 1;
                if (rechecks === 3) {
                    await new Promise((resolve) => setTimeout(resolve, 30));
                }
                return rechecks > 2 ? input.candidateSessionIds : [];
            })
        });
        await readiness;
        const rows = [createCanonicalRoomOutboxEntry(Date.now()), createCanonicalRoomOutboxEntry(Date.now() + 1)];
        for (const row of rows) {
            await publisher.publish({ message: decodePersistedALMessage(row.resource), entry: row, ...STORED_POLICY_HANDOFF }, localDelivery);
        }

        service.socket.expectedConnections.open({ id: 'late', generationId: 'generation' });

        await expect.poll(() => held).toEqual(rows.map((row) => decodePersistedALMessage(row.resource).id.msgId));
    });

    it('the cluster send hands the re-check each captured generation, and a held row keeps that session\'s generation', async () => {
        const rechecks: CapturedWsRecipientEligibilityInputDto[] = [];
        const service = createTestQueueBoxPubSubWsService({
            requiresFrozenAudience: () => true,
            sendToTargetsWithResult: (message, recipientSessionIds) =>
                recipientSessionIds?.length ? sentLiveResult(message) : noRecipientLiveSendResult(message)
        });
        service.socket.expectedConnections.expect({ id: 'late', generationId: 'generation', expiresAtEpochMs: Date.now() + 60_000 });
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: service,
            bridge: createBridge(),
            channel: 'queuebox-events',
            publisherId: 'local',
            capturedRecipientEligibilityFilters: toUnjudgedRecheckFilters(async (input) => {
                rechecks.push(input);
                return input.candidateSessionIds;
            })
        });
        await readiness;
        const row = createCanonicalRoomOutboxEntry(Date.now());
        const generations = { early: 'subscription-generation-early', late: 'subscription-generation-late' };
        const committedPolicy: ALOutboundCapturedPolicy = {
            persist: true,
            ackTracking: null,
            retryTracking: null,
            repairTracking: null,
            supersedenceTracking: null,
            fallbackCarrier: null,
            admittedAudience: ['early', 'late'],
            admittedConnectionGenerationIds: generations
        };

        await publisher.publish({
            message: decodePersistedALMessage(row.resource),
            entry: row,
            committedPolicy,
            deferObservation: undefined,
            judgedDrops: undefined
        }, localDelivery);
        service.socket.expectedConnections.open({ id: 'late', generationId: 'generation' });

        await expect.poll(() =>
            rechecks.map((input) => ({
                candidateSessionIds: input.candidateSessionIds,
                capturedConnectionGenerationIds: input.capturedConnectionGenerationIds
            }))
        ).toEqual([
            { candidateSessionIds: ['early', 'late'], capturedConnectionGenerationIds: generations },
            { candidateSessionIds: ['late'], capturedConnectionGenerationIds: { late: 'subscription-generation-late' } }
        ]);
    });

    it('sends a held row after a fresh local re-check although its publication carried a judgement', async () => {
        const filterLog: ('local' | 'socket')[] = [];
        const held: string[] = [];
        const service = createTestQueueBoxPubSubWsService({
            requiresFrozenAudience: () => true,
            sendToTargetsWithResult: (message, recipientSessionIds) => {
                if (recipientSessionIds?.includes('late')) {
                    held.push(message.id.msgId);
                }
                return recipientSessionIds?.length ? sentLiveResult(message) : noRecipientLiveSendResult(message);
            }
        });
        service.socket.expectedConnections.expect({ id: 'late', generationId: 'generation', expiresAtEpochMs: Date.now() + 60_000 });
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: service,
            bridge: createBridge(),
            channel: 'queuebox-events',
            publisherId: 'local',
            capturedRecipientEligibilityFilters: {
                local: async (input) => {
                    filterLog.push('local');
                    return input.candidateSessionIds;
                },
                socket: async () => {
                    filterLog.push('socket');
                    return [];
                }
            }
        });
        await readiness;
        const row = createCanonicalRoomOutboxEntry(Date.now());
        const message = decodePersistedALMessage(row.resource);
        const committedPolicy: ALOutboundCapturedPolicy = {
            persist: true,
            ackTracking: null,
            retryTracking: null,
            repairTracking: null,
            supersedenceTracking: null,
            fallbackCarrier: null,
            admittedAudience: ['late'],
            admittedConnectionGenerationIds: { late: 'subscription-generation-late' }
        };

        await publisher.publish({ message, entry: row, committedPolicy, deferObservation: undefined, judgedDrops: [] }, localDelivery);
        service.socket.expectedConnections.open({ id: 'late', generationId: 'generation' });

        await expect.poll(() => held).toEqual([message.id.msgId]);
        expect(filterLog).toEqual(['socket', 'local']);
    });

    it('sends nobody for a frozen row with no re-check wired, judgement or not', async () => {
        const sends: WsServerLiveSendInputDto[] = [];
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                sends,
                readAudience: async () => ['subscriber'],
                requiresFrozenAudience: () => true
            }),
            bridge: createBridge(),
            channel: 'queuebox-events',
            publisherId: 'local'
        });
        await readiness;
        const row = createCanonicalRoomOutboxEntry(Date.now());
        const message = decodePersistedALMessage(row.resource);

        await publisher.publish({ message, entry: row, ...STORED_POLICY_HANDOFF, judgedDrops: [] }, localDelivery);
        await publisher.publish({ message, entry: row, ...STORED_POLICY_HANDOFF }, localDelivery);

        expect(sends.map((send) => send.recipientSessionIds)).toEqual([[], []]);
    });

    it('preserves an empty captured audience without falling back to current room members', async () => {
        const entry = createWsOutboxEntry();
        const addressed: Array<readonly string[] | undefined> = [];
        const wsQBoxServerService = createTestQueueBoxPubSubWsService({
            readAudience: async () => [],
            sendToTargetsWithResult: (message, recipientSessionIds) => {
                addressed.push(recipientSessionIds);
                return noRecipientLiveSendResult(message);
            }
        });
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge: createBridge(),
            channel: 'queuebox-events',
            publisherId: 'local',
            capturedRecipientEligibilityFilters: toUnjudgedRecheckFilters(async (input) => input.candidateSessionIds)
        });
        await readiness;

        await expect(publisher.publish({ message: decodePersistedALMessage(entry.resource), entry, ...STORED_POLICY_HANDOFF }, localDelivery)).resolves
            .toBeUndefined();
        expect(addressed).toEqual([[]]);
    });

    it('keeps long valid AL identities in storage while publishing bounded advisory claims', async () => {
        const original = createWsOutboxEntry();
        const message = decodePersistedALMessage(original.resource);
        const longMessage = { ...message, id: { ...message.id, msgId: 'm'.repeat(10_000), senderId: 's'.repeat(10_000) } };
        const entry = { ...original, resource: JSON.stringify(longMessage) };
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const bridge = createBridge();
        const delivered: ALMessage[] = [];
        await installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                sendToTargetsWithResult: (msg) => {
                    delivered.push(msg);
                    return sentLiveResult(msg);
                }
            }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local'
        }).readiness;
        const notice = toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined });
        expect(new TextEncoder().encode(JSON.stringify(notice)).length).toBeLessThan(8_000);
        expect(JSON.stringify(notice)).not.toContain(longMessage.id.msgId);
        await bridge.subscriber?.(notice);
        expect(delivered).toEqual([longMessage]);
    });

    it('does not wake topology or send when loading the identity fact crosses the claimed deadline', async () => {
        onTestFinished(() => {
            vi.restoreAllMocks();
        });
        let nowMs = Date.now();
        const entry = createWsOutboxEntry();
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const bridge = createBridge();
        const send = vi.fn(sentLiveResult);
        const wake = vi.fn();
        await installTestQueueBoxPubSubBridge({
            clock: { nowMs: () => nowMs },
            wsQBoxServerService: createTestQueueBoxPubSubWsService({ outbox, sendToTargetsWithResult: send }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local',
            onValidatedOutboxKeyReceived: wake
        }).readiness;
        const notice = toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined });
        const getItem = outbox.getItem.bind(outbox);
        vi.spyOn(outbox, 'getItem').mockImplementation(async (key) => {
            if (key.topicId === 'AL_OUTBOUND_IDENTITY') {
                nowMs = notice.expiresAtMs;
            }
            return await getItem(key);
        });
        await expect(bridge.subscriber!(notice)).resolves.toBeUndefined();
        expect(wake).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
    });

    it('rejects malformed and oversized notices before loading canonical storage', async () => {
        const entry = createWsOutboxEntry();
        const notice = toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined });
        const outbox = new InMemoryQueueBox();
        const read = vi.spyOn(outbox, 'getItem');
        const bridge = createBridge();
        await installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({ outbox }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local'
        }).readiness;
        for (
            const malformed of [
                { ...notice, key: { ...notice.key, topicId: 't'.repeat(37) } },
                { ...notice, key: { ...notice.key, resourceId: 'r'.repeat(129) } },
                { ...notice, key: { ...notice.key, contextId: 'c'.repeat(129) } },
                { ...notice, publisherId: 'p'.repeat(8_000) },
                { ...notice, expiresAtMs: 1.5 }
            ]
        ) {
            await bridge.subscriber?.(malformed);
        }
        expect(read).not.toHaveBeenCalled();
    });

    it('drops a notice whose carried drops are duplicated, empty, too long or not a list as malformed', async () => {
        const entry = createCanonicalRoomOutboxEntry(Date.now());
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const notice = toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined });
        const bridge = createBridge();
        const events: RallarTimingEvent[] = [];
        const sends: WsServerLiveSendInputDto[] = [];
        await installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({ outbox, sends, readAudience: async () => ['a'] }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local',
            timing: (event) => events.push(event)
        }).readiness;
        events.length = 0;

        for (const droppedSessionIds of [['a', 'a'], [''], ['d'.repeat(129)], 'a']) {
            await bridge.subscriber!({ ...notice, droppedSessionIds });
        }

        expect(events.map((event) => event.operation)).toEqual([
            'drop-malformed',
            'drop-malformed',
            'drop-malformed',
            'drop-malformed'
        ]);
        expect(sends).toEqual([]);
    });

    it.each(['missing', 'malformed-json', 'malformed-provenance'] as const)(
        'rejects a %s live identity fact before topology wake or delivery',
        async (corruption) => {
            const entry = createWsOutboxEntry();
            const outbox = new InMemoryQueueBox();
            await outbox.enqueue(entry);
            if (corruption !== 'missing') {
                const reference = toALOutboundMessageReference('cluster-test', entry, decodePersistedALMessage(entry.resource));
                const identity = toALOutboundIdentityEntry(reference, entry, captureALOutboundCreationExpiry(decodePersistedALMessage(entry.resource)));
                await outbox.enqueue({
                    ...identity,
                    resource: corruption === 'malformed-json' ? '{' : JSON.stringify({ reference, creationExpiry: 'invalid' })
                });
            }
            const bridge = createBridge();
            const wake = vi.fn();
            const send = vi.fn(sentLiveResult);
            await installTestQueueBoxPubSubBridge({
                wsQBoxServerService: createTestQueueBoxPubSubWsService({ outbox, sendToTargetsWithResult: send }),
                bridge,
                channel: 'queuebox-events',
                publisherId: 'local',
                onValidatedOutboxKeyReceived: wake
            }).readiness;
            await expect(bridge.subscriber!(toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined })))
                .rejects.toBeInstanceOf(ALAdmissionCorruptionError);
            expect(wake).not.toHaveBeenCalled();
            expect(send).not.toHaveBeenCalled();
        }
    );

    it('does not dispatch an expired notice for a later incarnation at the same physical key', async () => {
        const original = createWsOutboxEntry();
        const originalMessage = decodePersistedALMessage(original.resource);
        const expiredMessage = { ...originalMessage, constraints: { expiresAtMs: Date.now() - 1 } };
        const expiredEntry = { ...original, resource: JSON.stringify(expiredMessage) };
        const notice = toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry: expiredEntry, droppedSessionIds: undefined });
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, original);
        const load = vi.spyOn(outbox, 'getItem');
        const bridge = createBridge();
        const send = vi.fn(sentLiveResult);
        await installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({ outbox, sendToTargetsWithResult: send }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local'
        }).readiness;
        await expect(bridge.subscriber!(notice)).resolves.toBeUndefined();
        expect(load).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
    });

    it('rejects publication of entries outside the durable WS outbox', () => {
        const entry = createWsEntry();

        expect(() =>
            toPubSubMessage({
                channel: 'queuebox-events',
                publisherId: 'publisher-1',
                entry,
                droppedSessionIds: undefined
            })
        ).toThrow('QueueBox cluster notifications require admitted WS outbox work');
    });

    it('can build key-only envelopes without embedding the queue payload', () => {
        const entry = createWsOutboxEntry();
        const message = toPubSubMessage({
            channel: 'queuebox-events',
            publisherId: 'publisher-1',
            entry,
            droppedSessionIds: undefined
        });

        expect(message).toEqual({
            key: entry.key,
            channel: 'queuebox-events',
            publisherId: 'publisher-1',
            typeId: entry.typeId,
            delivery: 'key',
            expiresAtMs: decodePersistedALMessage(entry.resource).constraints?.expiresAtMs
        });
        expect(JSON.stringify(message)).not.toContain(entry.resource);
    });

    it('builds a notice carrying its drops, and one whose drops the decoder would refuse carrying none', () => {
        const entry = createWsOutboxEntry();
        const notices = [['a'], ['a', 'a'], ['x'.repeat(129)], undefined].map((droppedSessionIds) =>
            toPubSubMessage({ channel: 'queuebox-events', publisherId: 'publisher-1', entry, droppedSessionIds })
        );

        expect(notices.map((notice) => Object.hasOwn(notice, 'droppedSessionIds') ? notice.droppedSessionIds : 'absent'))
            .toEqual([['a'], 'absent', 'absent', 'absent']);
    });

    it('keeps the drops of a judged notice encoding at 7,999 bytes and publishes one at 8,000 bytes without them', () => {
        const entry = createWsOutboxEntry();
        const unjudged = toPubSubMessage({ channel: 'queuebox-events', publisherId: 'publisher-1', entry, droppedSessionIds: undefined });
        const drops = [7_999, 8_000].map((targetBytes) => toDropsEncodingAt(unjudged, targetBytes));

        expect(drops.map((droppedSessionIds) => computeUtf8ByteLength(JSON.stringify({ ...unjudged, droppedSessionIds }))))
            .toEqual([7_999, 8_000]);
        expect(
            drops.map((droppedSessionIds) =>
                Object.keys(
                    toPubSubMessage({ channel: 'queuebox-events', publisherId: 'publisher-1', entry, droppedSessionIds })
                ).toSorted()
            )
        ).toEqual([
            ['channel', 'delivery', 'droppedSessionIds', 'expiresAtMs', 'key', 'publisherId', 'typeId'],
            ['channel', 'delivery', 'expiresAtMs', 'key', 'publisherId', 'typeId']
        ]);
    });

    it('hands a row with no captured audience to the local and the remote send as absent, so each resolves its targets as before', async () => {
        const bridge = createBridge();
        const entry = createWsOutboxEntry();
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const handedAudiences: (readonly string[] | undefined)[] = [];
        const wsQBoxServerService = createTestQueueBoxPubSubWsService({
            outbox,
            sendToTargetsWithResult: (message, _recipientSessionIds, admittedPeerIds) => {
                handedAudiences.push(admittedPeerIds);
                return sentLiveResult(message);
            },
            readAudience: () => Promise.resolve(undefined)
        });
        const { publisher, localDelivery } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge,
            channel: 'queuebox-events',
            publisherId: 'publisher-1'
        });

        await publisher.publish({ message: decodePersistedALMessage(entry.resource), entry, ...STORED_POLICY_HANDOFF }, localDelivery);
        await bridge.subscriber?.(toPubSubMessage({ channel: 'queuebox-events', publisherId: 'publisher-2', entry, droppedSessionIds: undefined }));

        expect(handedAudiences).toEqual([undefined, undefined]);
    });

    it('loads durable outbox work before sending subscribed messages', async () => {
        const bridge = createBridge();
        const entry = createWsOutboxEntry();
        const timingEvents: RallarTimingEvent[] = [];
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const delivered: ALMessage[] = [];
        const wsQBoxServerService = createTestQueueBoxPubSubWsService({
            outbox,
            sendToTargetsWithResult: (message) => {
                delivered.push(message);
                return sentLiveResult(message);
            }
        });

        installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge,
            channel: 'queuebox-events',
            publisherId: 'publisher-1',
            timing: (event) => timingEvents.push(event)
        });

        await bridge.subscriber?.(
            toPubSubMessage({
                channel: 'queuebox-events',
                publisherId: 'publisher-2',
                entry,
                droppedSessionIds: undefined
            })
        );

        expect(delivered).toEqual([decodePersistedALMessage(entry.resource)]);
        expect(await outbox.getAllKeys()).toHaveLength(2);
        expect((await outbox.getItem(entry.key))?.dequeueAudit.attempts).toBe(0);
        const receiveEvent = timingEvents.find(
            (event) => event.operation === 'cluster-receive'
        );
        expect(receiveEvent).toMatchObject({
            component: 'queuebox-pubsub',
            operation: 'cluster-receive',
            status: 'ok',
            details: {
                channel: 'queuebox-events',
                delivery: 'key',
                entryKind: 'ws-outbox'
            }
        });
        expect(Object.keys(receiveEvent?.details ?? {}).sort()).toEqual([
            'channel',
            'delivery',
            'entryKind'
        ]);
    });

    it('receives no notice once its publisher stops receiving, and loads no row for one', async () => {
        const bridge = createBridge();
        const entry = createWsOutboxEntry();
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const loadedKeys: string[] = [];
        const outboxLoads = Object.assign(Object.create(outbox) as InMemoryQueueBox, {
            getItem: async (key: Parameters<InMemoryQueueBox['getItem']>[0]) => {
                loadedKeys.push(key.resourceId);
                return await outbox.getItem(key);
            }
        });
        const delivered: ALMessage[] = [];
        const wsQBoxServerService = createTestQueueBoxPubSubWsService({
            outbox: outboxLoads,
            sendToTargetsWithResult: (message) => {
                delivered.push(message);
                return sentLiveResult(message);
            }
        });
        const { publisher } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge,
            channel: 'queuebox-events',
            publisherId: 'publisher-1'
        });

        publisher.stopReceiving();
        await bridge.subscriber?.(
            toPubSubMessage({ channel: 'queuebox-events', publisherId: 'publisher-2', entry, droppedSessionIds: undefined })
        );

        expect({ loadedKeys, delivered }).toEqual({ loadedKeys: [], delivered: [] });
    });

    it('announces a requeued row as an external write, because the requeue runs outside every runtime', async () => {
        const bridge = createBridge();
        // A remote process reserved the row; delivery on this one is what fails below.
        const entry = { ...createWsOutboxEntry(), status: EntityStatus.RESERVED };
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const wakeQueueEngine = vi.fn();
        installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                sendToTargetsWithResult: failedLiveSendResult
            }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'publisher-1',
            wakeQueueEngine
        });

        await bridge.subscriber?.(
            toPubSubMessage({ channel: 'queuebox-events', publisherId: 'publisher-2', entry, droppedSessionIds: undefined })
        );

        // The row is back in the queue and the owner that must claim it learns of it only from here.
        expect((await outbox.getItem(entry.key))?.status).toBe(EntityStatus.RETRY);
        expect(wakeQueueEngine).toHaveBeenCalledOnce();
    });

    it('requeues a remote row when reading captured admission fails transiently', async () => {
        const bridge = createBridge();
        const entry = { ...createWsOutboxEntry(), status: EntityStatus.RESERVED };
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const wakeQueueEngine = vi.fn();
        const send = vi.fn(sentLiveResult);
        await installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                readAudience: async () => {
                    throw new Error('admission backend unavailable');
                },
                sendToTargetsWithResult: send
            }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local',
            wakeQueueEngine,
            capturedRecipientEligibilityFilters: toUnjudgedRecheckFilters(async (input) => input.candidateSessionIds)
        }).readiness;

        await expect(bridge.subscriber!(toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined })))
            .resolves.toBeUndefined();
        expect(send).not.toHaveBeenCalled();
        expect((await outbox.getItem(entry.key))?.status).toBe(EntityStatus.RETRY);
        expect(wakeQueueEngine).toHaveBeenCalledOnce();
    });

    it('does not requeue a remote row with no captured local recipient', async () => {
        const bridge = createBridge();
        const entry = { ...createWsOutboxEntry(), status: EntityStatus.RESERVED };
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const wakeQueueEngine = vi.fn();
        const addressed: Array<readonly string[] | undefined> = [];
        await installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                readAudience: async () => [],
                sendToTargetsWithResult: (message, _recipientSessionIds, admittedPeerIds) => {
                    addressed.push(admittedPeerIds);
                    return noRecipientLiveSendResult(message);
                }
            }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local',
            wakeQueueEngine
        }).readiness;

        await bridge.subscriber!(toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined }));
        expect(addressed).toEqual([[]]);
        expect((await outbox.getItem(entry.key))?.status).toBe(EntityStatus.RESERVED);
        expect(wakeQueueEngine).not.toHaveBeenCalled();
    });

    it('sends and requeues nothing for a remote row whose admission expired with its message', async () => {
        const bridge = createBridge();
        const entry = { ...createWsOutboxEntry(), status: EntityStatus.RESERVED };
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const sends: WsServerLiveSendInputDto[] = [];
        const orderingReports: OrderingReportSend[] = [];
        await installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({ outbox, admissionExpired: true, sends, orderingReports }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local'
        }).readiness;

        await bridge.subscriber!(toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined }));
        expect(sends).toEqual([]);
        expect(orderingReports).toEqual([]);
        expect((await outbox.getItem(entry.key))?.status).toBe(EntityStatus.RESERVED);
    });

    it.each(['canonical row', 'identity fact'] as const)(
        'sends nothing for a notice whose %s the store expired with its message, this instance\'s clock short of the deadline',
        async (expiredAtLoadOf) => {
            onTestFinished(() => {
                vi.restoreAllMocks();
            });
            const storeClock = { aheadMs: 0 };
            const outbox = new InMemoryQueueBox(undefined, () => Temporal.Now.instant().add({ milliseconds: storeClock.aheadMs }));
            const entry = createWsOutboxEntry();
            await persistCanonicalEntry(outbox, entry);
            const notice = toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined });
            moveStoreClockToDeadlineAtLoadOf(outbox, expiredAtLoadOf, () => {
                storeClock.aheadMs = notice.expiresAtMs - Date.now();
            });
            const bridge = createBridge();
            const sends: WsServerLiveSendInputDto[] = [];
            const validatedKeys: ResourceEntry['key'][] = [];
            await installTestQueueBoxPubSubBridge({
                wsQBoxServerService: createTestQueueBoxPubSubWsService({ outbox, sends }),
                bridge,
                channel: 'queuebox-events',
                publisherId: 'local',
                onValidatedOutboxKeyReceived: (validated) => validatedKeys.push(validated.key)
            }).readiness;

            await expect(bridge.subscriber!(notice)).resolves.toBeUndefined();
            expect(Date.now()).toBeLessThan(notice.expiresAtMs);
            expect(sends).toEqual([]);
            expect(validatedKeys).toEqual([]);
        }
    );

    it('still refuses a notice whose identity fact is missing while the store\'s clock is short of the deadline', async () => {
        onTestFinished(() => {
            vi.restoreAllMocks();
        });
        const outbox = new InMemoryQueueBox();
        const entry = createWsOutboxEntry();
        await persistCanonicalEntry(outbox, entry);
        await outbox.removeItem(toALOutboundIdentityKey(entry.key));
        const bridge = createBridge();
        const sends: WsServerLiveSendInputDto[] = [];
        await installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({ outbox, sends }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local'
        }).readiness;

        await expect(bridge.subscriber!(
            toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined })
        )).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        expect(sends).toEqual([]);
    });

    it('reports only exact durable outbox key receives through the optional wake seam', async () => {
        const bridge = createBridge();
        const entry = createWsOutboxEntry();
        const validatedOutboxEntries: ResourceEntry[] = [];
        const deliveredMessages: ALMessage[] = [];
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const wsQBoxServerService = createTestQueueBoxPubSubWsService({
            outbox,
            sendToTargetsWithResult: (message) => {
                deliveredMessages.push(message);
                return noRecipientLiveSendResult(message);
            }
        });
        installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge,
            channel: 'queuebox-events',
            publisherId: 'publisher-1',
            onValidatedOutboxKeyReceived: (validatedEntry) => {
                validatedOutboxEntries.push(validatedEntry);
            }
        });

        await bridge.subscriber?.(
            toPubSubMessage({
                channel: 'queuebox-events',
                publisherId: 'publisher-2',
                entry,
                droppedSessionIds: undefined
            })
        );
        await bridge.subscriber?.({
            ...toPubSubMessage({ channel: 'queuebox-events', publisherId: 'publisher-2', entry, droppedSessionIds: undefined }),
            delivery: 'entry',
            payload: entry.resource
        });

        // The bridge reports the row the outbox holds, under the number the outbox gave it.
        expect(validatedOutboxEntries).toEqual([{ ...entry, db: { id: '1' } }]);
        expect(deliveredMessages).toEqual([
            decodePersistedALMessage(entry.resource)
        ]);
    });

    it('rejects missing live durable key-only messages with timing details', async () => {
        const bridge = createBridge();
        const entry = createWsOutboxEntry();
        const timingEvents: RallarTimingEvent[] = [];
        const outbox = new InMemoryQueueBox();
        const sendToTargetsWithResult = vi.fn(sentLiveResult);
        const wsQBoxServerService = createTestQueueBoxPubSubWsService({ outbox, sendToTargetsWithResult });

        installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge,
            channel: 'queuebox-events',
            publisherId: 'publisher-1',
            timing: (event) => timingEvents.push(event)
        });

        await expect(bridge.subscriber!(
            toPubSubMessage({
                channel: 'queuebox-events',
                publisherId: 'publisher-2',
                entry,
                droppedSessionIds: undefined
            })
        )).rejects.toBeInstanceOf(ALAdmissionCorruptionError);

        expect(sendToTargetsWithResult).not.toHaveBeenCalled();
        expect(timingEvents).toContainEqual(
            expect.objectContaining({
                component: 'queuebox-pubsub',
                operation: 'key-load-miss',
                status: 'ok',
                details: expect.objectContaining({
                    channel: 'queuebox-events',
                    resourceId: entry.key.resourceId
                })
            })
        );
    });

    it('drops a durable key load whose identity differs from its envelope', async () => {
        const bridge = createBridge();
        const entry = createWsOutboxEntry();
        const timingEvents: RallarTimingEvent[] = [];
        const outbox = new InMemoryQueueBox();
        vi.spyOn(outbox, 'getItem').mockResolvedValue({
            ...entry,
            key: { ...entry.key, resourceId: 'different-resource' }
        });
        const sendToTargetsWithResult = vi.fn(sentLiveResult);
        const wsQBoxServerService = createTestQueueBoxPubSubWsService({ outbox, sendToTargetsWithResult });
        installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge,
            channel: 'queuebox-events',
            publisherId: 'publisher-1',
            timing: (event) => timingEvents.push(event)
        });

        await expect(bridge.subscriber!(
            toPubSubMessage({
                channel: 'queuebox-events',
                publisherId: 'publisher-2',
                entry,
                droppedSessionIds: undefined
            })
        )).rejects.toBeInstanceOf(ALAdmissionCorruptionError);

        expect(sendToTargetsWithResult).not.toHaveBeenCalled();
        expect(timingEvents).toContainEqual(expect.objectContaining({
            operation: 'key-load-mismatch',
            details: expect.objectContaining({ resourceId: entry.key.resourceId })
        }));
    });

    it.each(['entry', 'key'])('rejects inbox %s notifications before loading or sending', async (delivery) => {
        const bridge = createBridge();
        const entry = createWsEntry();
        const timingEvents: RallarTimingEvent[] = [];
        const outbox = new InMemoryQueueBox();
        const read = vi.spyOn(outbox, 'getItem');
        const sendToTargetsWithResult = vi.fn(sentLiveResult);
        const wsQBoxServerService = createTestQueueBoxPubSubWsService({ outbox, sendToTargetsWithResult });

        installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge,
            channel: 'queuebox-events',
            publisherId: 'publisher-1',
            timing: (event) => timingEvents.push(event)
        });

        await bridge.subscriber?.({
            key: entry.key,
            channel: 'queuebox-events',
            publisherId: 'publisher-2',
            typeId: EnqueuedType.WS_INBOX,
            delivery,
            ...(delivery === 'entry' ? { payload: entry.resource } : {})
        });

        expect(read).not.toHaveBeenCalled();
        expect(sendToTargetsWithResult).not.toHaveBeenCalled();
        expect(timingEvents).toContainEqual(expect.objectContaining({
            component: 'queuebox-pubsub',
            operation: 'drop-malformed',
            status: 'ok'
        }));
    });

    it('rejects durable outbox work whose retained payload is not an AL message', async () => {
        const bridge = createBridge();
        const outbox = new InMemoryQueueBox();
        const valid = createWsOutboxEntry();
        const notice = toPubSubMessage({ channel: 'queuebox-events', publisherId: 'publisher-2', entry: valid, droppedSessionIds: undefined });
        const entry = { ...valid, resource: '{"hello":"world"}' };
        await outbox.enqueue(entry);
        const sendToTargetsWithResult = vi.fn(sentLiveResult);
        await installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({ outbox, sendToTargetsWithResult }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'publisher-1'
        }).readiness;

        await expect(bridge.subscriber!(notice)).rejects.toThrow();
        expect(sendToTargetsWithResult).not.toHaveBeenCalled();
    });
});

describe('the send-time drops of a remote send', () => {
    it('reports the captured sessions its re-check dropped beside the skips', async () => {
        const bridge = createBridge();
        const entry = createCanonicalRoomOutboxEntry(Date.now());
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const outsideWrites: NonNullable<CreateTestQueueBoxPubSubWsServiceInput['outsideWrites']> = [];
        await installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                readAudience: async () => ['a', 'b', 'c'],
                requiresFrozenAudience: () => true,
                sendToTargetsWithResult: (message) => ({ ...sentLiveResult(message), belowPositionPeerIds: ['a'] }),
                outsideWrites
            }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local',
            capturedRecipientEligibilityFilters: toUnjudgedRecheckFilters(async () => ['a'])
        }).readiness;

        await bridge.subscriber!(toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined }));

        expect(outsideWrites).toEqual([{
            msgId: decodePersistedALMessage(entry.resource).id.msgId,
            sessionIds: ['a', 'b', 'c'],
            judgement: 'open-here'
        }]);
    });

    it('reports no drop for a frozen-audience row with no re-check wired, whose sessions stay expected', async () => {
        const bridge = createBridge();
        const entry = createCanonicalRoomOutboxEntry(Date.now());
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const outsideWrites: NonNullable<CreateTestQueueBoxPubSubWsServiceInput['outsideWrites']> = [];
        await installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                readAudience: async () => ['a', 'b'],
                requiresFrozenAudience: () => true,
                outsideWrites
            }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local'
        }).readiness;

        await bridge.subscriber!(toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined }));

        expect(outsideWrites).toEqual([{
            msgId: decodePersistedALMessage(entry.resource).id.msgId,
            sessionIds: [],
            judgement: 'open-here'
        }]);
    });

    it('reports only the skips for a row whose send resolves its own targets', async () => {
        const bridge = createBridge();
        const entry = createWsOutboxEntry();
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const outsideWrites: NonNullable<CreateTestQueueBoxPubSubWsServiceInput['outsideWrites']> = [];
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                readAudience: () => Promise.resolve(undefined),
                sendToTargetsWithResult: (message) => ({ ...sentLiveResult(message), belowPositionPeerIds: ['a'] }),
                outsideWrites
            }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local'
        });
        await readiness;

        await bridge.subscriber!(toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined }));

        expect(outsideWrites).toEqual([{
            msgId: decodePersistedALMessage(entry.resource).id.msgId,
            sessionIds: ['a'],
            judgement: 'open-here'
        }]);
    });
});

describe('the judgement a cluster notice carries', () => {
    interface RemoteRecheck {
        readonly filter: 'local' | 'socket';
        readonly candidateSessionIds: readonly string[];
        readonly capturedConnectionGenerationIds: Readonly<Record<string, string>> | null;
    }

    interface PublishToRemoteInput {
        readonly captured: readonly string[];
        readonly judgedDrops: readonly string[];
        readonly openOnRemote: readonly string[];
        readonly capturedGenerations?: Readonly<Record<string, string>>;
    }

    interface PublishedToRemote {
        readonly notices: readonly QueueBoxPubSubMessage[];
        readonly remoteRechecks: readonly RemoteRecheck[];
        readonly remoteAddressed: readonly (readonly string[] | undefined)[];
    }

    /** One instance publishes a judged frozen-audience row; the other receives its notice and sends to its sockets. */
    async function publishToRemote(input: PublishToRemoteInput): Promise<PublishedToRemote> {
        const entry = createCanonicalRoomOutboxEntry(Date.now());
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const publisherBridge = createBridge();
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                readAudience: async () => input.captured,
                requiresFrozenAudience: () => true
            }),
            bridge: publisherBridge,
            channel: 'queuebox-events',
            publisherId: 'publisher',
            capturedRecipientEligibilityFilters: { local: async () => [], socket: async () => [] }
        });
        await readiness;
        const remoteBridge = createBridge();
        const remoteRechecks: RemoteRecheck[] = [];
        const remoteAddressed: (readonly string[] | undefined)[] = [];
        const open = new Set(input.openOnRemote);
        const createRecordedRecheck = (filter: RemoteRecheck['filter']): WsCapturedRecipientEligibilityFilter => async (recheck) => {
            remoteRechecks.push({
                filter,
                candidateSessionIds: recheck.candidateSessionIds,
                capturedConnectionGenerationIds: recheck.capturedConnectionGenerationIds
            });
            return recheck.candidateSessionIds.filter((sessionId) => open.has(sessionId));
        };
        await installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                readAudience: async () => input.captured,
                capturedGenerations: input.capturedGenerations,
                requiresFrozenAudience: () => true,
                sendToTargetsWithResult: (message, recipientSessionIds) => {
                    remoteAddressed.push(recipientSessionIds);
                    return recipientSessionIds?.length ? sentLiveResult(message) : noRecipientLiveSendResult(message);
                }
            }),
            bridge: remoteBridge,
            channel: 'queuebox-events',
            publisherId: 'remote',
            capturedRecipientEligibilityFilters: { local: createRecordedRecheck('local'), socket: createRecordedRecheck('socket') }
        }).readiness;

        await publisher.publish(
            { message: decodePersistedALMessage(entry.resource), entry, ...STORED_POLICY_HANDOFF, judgedDrops: input.judgedDrops },
            localDelivery
        );
        for (const published of publisherBridge.published) {
            await remoteBridge.subscriber!(published.message);
        }

        return { notices: publisherBridge.published.map((published) => published.message), remoteRechecks, remoteAddressed };
    }

    it('a remote send narrows a carried judgement by its sockets and reads no re-check', async () => {
        const generations = { b: 'generation-b', c: 'generation-c', d: 'generation-d' };

        const published = await publishToRemote({
            captured: ['b', 'c', 'd'],
            judgedDrops: ['c'],
            openOnRemote: ['b', 'c'],
            capturedGenerations: generations
        });

        expect(published.notices.map((notice) => notice.droppedSessionIds)).toEqual([['c']]);
        expect(published.remoteRechecks).toEqual([
            { filter: 'socket', candidateSessionIds: ['b', 'd'], capturedConnectionGenerationIds: generations }
        ]);
        expect(published.remoteAddressed).toEqual([['b']]);
    });

    it('a carried drop outside the captured audience changes nothing', async () => {
        const published = await publishToRemote({ captured: ['b', 'c', 'd'], judgedDrops: ['z'], openOnRemote: ['b', 'd'] });

        expect(published.remoteRechecks).toEqual([
            { filter: 'socket', candidateSessionIds: ['b', 'c', 'd'], capturedConnectionGenerationIds: null }
        ]);
        expect(published.remoteAddressed).toEqual([['b', 'd']]);
    });

    it('publishes a notice whose drops would pass the cap without them, and its receiver re-checks', async () => {
        const judgedDrops = Array.from({ length: 400 }, (_, index) => `${index}`.padStart(40, 's'));

        const published = await publishToRemote({ captured: ['b', ...judgedDrops], judgedDrops, openOnRemote: ['b'] });

        expect(published.notices.map((notice) => Object.keys(notice).toSorted())).toEqual([
            ['channel', 'delivery', 'expiresAtMs', 'key', 'publisherId', 'typeId']
        ]);
        expect(published.remoteRechecks.map((recheck) => recheck.filter)).toEqual(['local']);
        expect(published.remoteAddressed).toEqual([['b']]);
    });
});

describe('the captured audience of a cluster publication', () => {
    interface CapturedAudienceCase {
        readonly name: string;
        readonly captured: readonly string[] | undefined;
        readonly expired: boolean;
        readonly handed: readonly (readonly string[] | undefined)[];
        readonly reads: number;
    }

    it.each<CapturedAudienceCase>([
        {
            name: 'an admitted audience',
            captured: ['b', 'c'],
            expired: false,
            handed: [['b', 'c'], ['b', 'c']],
            reads: 2
        },
        {
            name: 'no admitted audience',
            captured: undefined,
            expired: false,
            handed: [undefined, undefined],
            reads: 2
        },
        {
            name: 'a session that joined after admission',
            captured: ['b'],
            expired: false,
            handed: [['b'], ['b']],
            reads: 2
        },
        {
            name: 'a row whose deadline passed before the notice arrived',
            captured: ['b'],
            expired: true,
            handed: [['b']],
            reads: 1
        }
    ])(
        'reads the captured policy once per publish and once per receive for $name',
        async (input) => {
            let nowMs = Date.now();
            const bridge = createBridge();
            const entry = createCanonicalRoomOutboxEntry(nowMs);
            const message = decodePersistedALMessage(entry.resource);
            const outbox = new InMemoryQueueBox();
            await persistCanonicalEntry(outbox, entry);
            let reads = 0;
            const handed: (readonly string[] | undefined)[] = [];
            const wsQBoxServerService = createTestQueueBoxPubSubWsService({
                outbox,
                readAudience: async () => {
                    reads += 1;
                    return input.captured;
                },
                sendToTargetsWithResult: (sent, _recipientSessionIds, admittedPeerIds) => {
                    handed.push(admittedPeerIds);
                    return sentLiveResult(sent);
                }
            });
            const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
                wsQBoxServerService,
                bridge,
                channel: 'queuebox-events',
                publisherId: 'local',
                clock: { nowMs: () => nowMs }
            });
            await readiness;

            await publisher.publish({ message, entry, ...STORED_POLICY_HANDOFF }, localDelivery);
            if (input.expired) {
                nowMs = message.constraints!.expiresAtMs! + 1;
            }
            await bridge.subscriber!(
                toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined })
            );

            expect(handed).toEqual(input.handed);
            expect(reads).toBe(input.reads);
        }
    );

    it('hands a world row the scope it captured on the local and the remote send', async () => {
        const bridge = createBridge();
        const entry = createCanonicalWorldOutboxEntry(Date.now());
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const sends: WsServerLiveSendInputDto[] = [];
        const recipientScope = { applicationId: 'app-1', workspaceId: 'workspace-1' };
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                recipientScope,
                sends
            }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local'
        });
        await readiness;

        await publisher.publish({ message: decodePersistedALMessage(entry.resource), entry, ...STORED_POLICY_HANDOFF }, localDelivery);
        await bridge.subscriber!(toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined }));

        expect(sends.map((send) => send.recipientScope)).toEqual([recipientScope, recipientScope]);
    });

    it('sends a row under the policy its commit handed over, after the cluster publish, and reads only the remote copy', async () => {
        const bridge = createBridge();
        const entry = createCanonicalRoomOutboxEntry(Date.now());
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const effects: string[] = [];
        const policyReads: (ALOutboundCapturedPolicy | undefined)[] = [];
        const committedPolicy: ALOutboundCapturedPolicy = {
            persist: true,
            ackTracking: null,
            retryTracking: null,
            repairTracking: null,
            supersedenceTracking: null,
            fallbackCarrier: null,
            admittedAudience: ['committed-session']
        };
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                policyReads,
                readAudience: async () => {
                    effects.push('stored-read');
                    return ['stored-session'];
                },
                sendToTargetsWithResult: (message, _recipientSessionIds, admittedPeerIds) => {
                    effects.push(`send:${admittedPeerIds?.join()}`);
                    return sentLiveResult(message);
                }
            }),
            bridge: {
                ...bridge,
                publish: async (channel, message) => {
                    effects.push('publish');
                    await bridge.publish(channel, message);
                }
            },
            channel: 'queuebox-events',
            publisherId: 'local'
        });
        await readiness;

        await publisher.publish({
            message: decodePersistedALMessage(entry.resource),
            entry,
            committedPolicy,
            deferObservation: undefined,
            judgedDrops: undefined
        }, localDelivery);
        await bridge.subscriber!(toPubSubMessage({ channel: 'queuebox-events', publisherId: 'remote', entry, droppedSessionIds: undefined }));

        expect(effects).toEqual(['publish', 'send:committed-session', 'stored-read', 'send:stored-session']);
        expect(policyReads).toEqual([committedPolicy, undefined]);
    });

    it('names on the captured-policy read whether the commit handed the policy over or the store answered it', async () => {
        const events: RallarTimingEvent[] = [];
        const entry = createCanonicalRoomOutboxEntry(Date.now());
        const outbox = new InMemoryQueueBox();
        await persistCanonicalEntry(outbox, entry);
        const committedPolicy: ALOutboundCapturedPolicy = {
            persist: true,
            ackTracking: null,
            retryTracking: null,
            repairTracking: null,
            supersedenceTracking: null,
            fallbackCarrier: null,
            admittedAudience: ['committed-session']
        };
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                outbox,
                readAudience: async () => ['stored-session'],
                sendToTargetsWithResult: (message) => sentLiveResult(message)
            }),
            bridge: createBridge(),
            channel: 'queuebox-events',
            publisherId: 'local',
            timing: (event) => events.push(event)
        });
        await readiness;
        const message = decodePersistedALMessage(entry.resource);

        await publisher.publish({ message, entry, committedPolicy, deferObservation: undefined, judgedDrops: undefined }, localDelivery);
        await publisher.publish({ message, entry, ...STORED_POLICY_HANDOFF }, localDelivery);

        expect(events.filter((event) => event.operation === 'outbox-captured-policy-read')).toEqual([
            expect.objectContaining({ details: expect.objectContaining({ capturedPolicy: 'committed' }) }),
            expect.objectContaining({ details: expect.objectContaining({ capturedPolicy: 'stored' }) })
        ]);
    });

    it('fails the local publish closed when the captured policy is missing, as the remote receive does', async () => {
        const entry = createCanonicalRoomOutboxEntry(Date.now());
        const sent: ALMessage[] = [];
        const wsQBoxServerService = createTestQueueBoxPubSubWsService({
            readAudience: async () => {
                throw new ALAdmissionCorruptionError(
                    'sent-message',
                    new TypeError('missing admission')
                );
            },
            sendToTargetsWithResult: (message) => {
                sent.push(message);
                return sentLiveResult(message);
            }
        });
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService,
            bridge: createBridge(),
            channel: 'queuebox-events',
            publisherId: 'local'
        });
        await readiness;

        await expect(publisher.publish({ message: decodePersistedALMessage(entry.resource), entry, ...STORED_POLICY_HANDOFF }, localDelivery))
            .rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        expect(sent).toEqual([]);
    });

    it('publishes the cluster notice and sends nothing locally for a row whose admission expired with its message', async () => {
        const bridge = createBridge();
        const entry = createCanonicalRoomOutboxEntry(Date.now());
        const sent: ALMessage[] = [];
        const { publisher, localDelivery, readiness } = installTestQueueBoxPubSubBridge({
            wsQBoxServerService: createTestQueueBoxPubSubWsService({
                admissionExpired: true,
                sendToTargetsWithResult: (message) => {
                    sent.push(message);
                    return sentLiveResult(message);
                }
            }),
            bridge,
            channel: 'queuebox-events',
            publisherId: 'local'
        });
        await readiness;

        await expect(publisher.publish({ message: decodePersistedALMessage(entry.resource), entry, ...STORED_POLICY_HANDOFF }, localDelivery))
            .resolves.toBeUndefined();
        expect(bridge.published).toHaveLength(1);
        expect(sent).toEqual([]);
    });
});

/** The re-checks of a publisher whose sends no dequeue judged: each runs `local`, so `socket` refuses. */
function toUnjudgedRecheckFilters(
    local: WsCapturedRecipientEligibilityFilter
): Pick<WsCapturedRecipientEligibilityFilters, 'local' | 'socket'> {
    return {
        local,
        socket: () => Promise.reject(new Error('A send no dequeue judged never runs the socket filter'))
    };
}

/** Unique drops that make the notice they join encode at exactly `targetBytes`: 100-character ids, then one to fill. */
function toDropsEncodingAt(notice: QueueBoxPubSubMessage, targetBytes: number): readonly string[] {
    const drops: string[] = [];
    const encodedBytes = () => computeUtf8ByteLength(JSON.stringify({ ...notice, droppedSessionIds: drops }));
    while (targetBytes - encodedBytes() > 130) {
        drops.push(`${drops.length}`.padStart(100, 's'));
    }
    const separatorAndQuotes = drops.length === 0 ? 2 : 3;
    drops.push('last'.padStart(targetBytes - encodedBytes() - separatorAndQuotes, 'x'));
    return drops;
}

function createBridge(): TestQueueBoxPubSubBridge {
    let subscriber: Parameters<QueueBoxPubSubBridge['subscribe']>[1] | undefined;
    const published: TestQueueBoxPubSubBridge['published'] = [];
    const subscribedChannels: string[] = [];

    return {
        published,
        subscribedChannels,
        publish: async (channel, message) => {
            published.push({ channel, message });
        },
        subscribe: async (channel, onMessage) => {
            subscribedChannels.push(channel);
            subscriber = onMessage;
        },
        get subscriber() {
            return subscriber;
        }
    };
}

interface CreateTestQueueBoxPubSubWsServiceInput {
    readonly outbox?: InMemoryQueueBox;
    readonly readAudience?: (message: ALMessage, entry: ResourceEntry) => Promise<readonly string[] | undefined>;
    /** The store answers that the row's admission expired with its message; it never does by default. */
    readonly admissionExpired?: boolean;
    readonly recipientScope?: StateScope;
    /** The connection generation the stored policy captured for each session; none by default. */
    readonly capturedGenerations?: Readonly<Record<string, string>>;
    readonly sends?: WsServerLiveSendInputDto[];
    /** The committed policy each captured-policy read was handed, or `undefined` for a stored read. */
    readonly policyReads?: (ALOutboundCapturedPolicy | undefined)[];
    readonly sendToTargetsWithResult?: (
        message: ALMessage,
        recipientSessionIds?: readonly string[],
        admittedPeerIds?: readonly string[]
    ) => WsServerLiveSendResult;
    /** Whether the row reaches only its frozen audience (a granted topic); none does by default. */
    readonly requiresFrozenAudience?: (message: ALMessage) => boolean;
    readonly outsideWrites?: { msgId: string; sessionIds: readonly string[]; judgement: WsOutsideAudienceJudgement; }[];
    readonly orderingReports?: OrderingReportSend[];
}

/** One ordering report the bridge asked its service to send, as the row and judgement it named. */
interface OrderingReportSend {
    readonly msgId: string;
    readonly audiencePeerIds: readonly string[] | undefined;
    readonly judgedDrops: readonly string[] | undefined;
    /** How many local sends the instance had made when it offered the report: the report follows the row's copies. */
    readonly localSendsBefore: number | undefined;
}

/** Joins the fake's instance to the bridge as a composition does: the publisher first, then the subscription. */
function installTestQueueBoxPubSubBridge(options: InstallTestQueueBoxPubSubBridgeOptions): TestQueueBoxPubSubInstance {
    const {
        wsQBoxServerService,
        onSubscribed,
        clock,
        retryPolicy,
        jitterUnit,
        onValidatedOutboxKeyReceived,
        wakeQueueEngine,
        ...publisherOptions
    } = options;
    const publisher = createQueueBoxPubSubOutboxPublisher(publisherOptions);
    const readiness = installQueueBoxPubSubBridge({
        publisher,
        wsQBoxServerService,
        onSubscribed,
        clock,
        retryPolicy,
        jitterUnit,
        onValidatedOutboxKeyReceived,
        wakeQueueEngine
    });
    return { publisher, localDelivery: wsQBoxServerService, readiness };
}

function createTestQueueBoxPubSubWsService(
    input: CreateTestQueueBoxPubSubWsServiceInput = {}
): QueueBoxPubSubWsService {
    const service: QueueBoxPubSubWsService = {
        outbox: input.outbox ?? new InMemoryQueueBox(),
        socket: new JsonWebSocketServer(),
        requiresFrozenAudience: (message) => input.requiresFrozenAudience?.(message) ?? false,
        readSentPositions: () => Promise.resolve(null),
        resolveSupersededPeerIds: () => [],
        writeOutsideAudience: (message, sessionIds, judgement) => {
            input.outsideWrites?.push({ msgId: message.id.msgId, sessionIds, judgement });
            return Promise.resolve();
        },
        sendOrderingReport(message, audiencePeerIds, judgedDrops) {
            input.orderingReports?.push({
                msgId: message.id.msgId,
                audiencePeerIds,
                judgedDrops,
                localSendsBefore: input.sends?.length
            });
        },
        sendToTargetsWithResult(send) {
            input.sends?.push(send);
            const { message, recipientSessionIds, admittedPeerIds } = send;
            return input.sendToTargetsWithResult?.(message, recipientSessionIds, admittedPeerIds) ??
                noRecipientLiveSendResult(message);
        },
        async readCapturedPolicy(message, entry, committedPolicy) {
            input.policyReads?.push(committedPolicy);
            if (committedPolicy !== undefined) {
                return committedPolicy;
            }
            if (input.admissionExpired === true) {
                return undefined;
            }
            return {
                persist: true,
                ackTracking: null,
                retryTracking: null,
                repairTracking: null,
                supersedenceTracking: null,
                fallbackCarrier: null,
                admittedAudience: await input.readAudience?.(message, entry),
                ...(input.recipientScope === undefined ? {} : { recipientScope: input.recipientScope }),
                ...(input.capturedGenerations === undefined
                    ? {}
                    : { admittedConnectionGenerationIds: input.capturedGenerations })
            };
        }
    };

    return service;
}

function sentLiveResult(message: ALMessage): WsServerLiveSendResult {
    const recipient = { peerId: 'peer-1', connectionId: 'connection-1' };
    return {
        status: 'sent-live',
        message,
        recipients: [recipient],
        recipientCount: 1,
        sentCount: 1,
        failedCount: 0,
        failures: [],
        belowPositionPeerIds: [],
        supersededPeerIds: []
    };
}

function failedLiveSendResult(message: ALMessage): WsServerLiveSendResult {
    const recipient = { peerId: 'peer-1', connectionId: 'connection-1' };
    return {
        status: 'sent-live',
        message,
        recipients: [recipient],
        recipientCount: 1,
        sentCount: 0,
        failedCount: 1,
        failures: [{ ...recipient, reason: 'connection closed before the frame left' }],
        belowPositionPeerIds: [],
        supersededPeerIds: []
    };
}

function noRecipientLiveSendResult(message: ALMessage): WsServerLiveSendResult {
    return {
        status: 'no-recipients',
        message,
        recipients: [],
        recipientCount: 0,
        sentCount: 0,
        failedCount: 0,
        failures: [],
        belowPositionPeerIds: [],
        supersededPeerIds: []
    };
}

function createWsEntry(): ResourceEntry {
    return QueueBoxUtilities.toResourceEntryFromMsg(
        newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('app.todo', 'all', 'todo-1'),
                scope: 'all',
                typeId: 'todo.item.updated.v1',
                resource: { title: 'Ship bridge' }
            }
        ),
        EnqueuedType.WS_INBOX,
        Temporal.Now.instant()
    );
}

function createWsOutboxEntry(): ResourceEntry {
    return QueueBoxUtilities.toResourceEntryFromMsg(
        newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'rallar-server',
                route: newALRoute('rallar.overlay-topology.v1', 'room-1', 'topology-1'),
                scope: 'room',
                typeId: 'rallar.overlay-topology.v1',
                resource: { version: 1 },
                options: {
                    ttlMs: 60_000,
                    groupRef: {
                        applicationId: 'app-1',
                        workspaceId: 'workspace-1',
                        groupId: 'room-1'
                    }
                }
            }
        ),
        EnqueuedType.WS_OUTBOX,
        Temporal.Now.instant()
    );
}

/** A room broadcast stored under its canonical outbound key, as the server's outbound owner stores it. */
function createCanonicalRoomOutboxEntry(nowMs: number): ResourceEntry {
    const message = newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'rallar-server',
            route: newALRoute('room.snapshot', 'room-1', 'snapshot-1'),
            scope: 'room',
            typeId: 'room.snapshot.v1',
            resource: { version: 1 },
            options: {
                ttlMs: 60_000,
                groupRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' }
            }
        }
    );
    return createCanonicalOutboxEntry(message, nowMs);
}

/** A client's world broadcast stored under its canonical outbound key. */
function createCanonicalWorldOutboxEntry(nowMs: number): ResourceEntry {
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'peer-1',
        route: newALRoute('app.news', 'world', 'news-1'),
        scope: 'world',
        typeId: 'news.v1',
        resource: { version: 1 },
        options: {
            ttlMs: 60_000
        }
    });
    return createCanonicalOutboxEntry(message, nowMs);
}

function createCanonicalOutboxEntry(message: ALMessage, nowMs: number): ResourceEntry {
    const timed = {
        ...message,
        id: { ...message.id, ts: nowMs },
        constraints: { expiresAtMs: nowMs + 60_000 }
    };
    return {
        ...QueueBoxUtilities.toResourceEntryFromMsg(timed, EnqueuedType.WS_OUTBOX, Temporal.Now.instant()),
        key: toALOutboundCanonicalKey('cluster-test', timed)
    };
}

/** Runs `moveStoreClock` just before the outbox answers the load of the named row. */
function moveStoreClockToDeadlineAtLoadOf(
    outbox: InMemoryQueueBox,
    row: 'canonical row' | 'identity fact',
    moveStoreClock: () => void
): void {
    const getItem = outbox.getItem.bind(outbox);
    vi.spyOn(outbox, 'getItem').mockImplementation(async (key) => {
        if ((key.topicId === 'AL_OUTBOUND_IDENTITY') === (row === 'identity fact')) {
            moveStoreClock();
        }
        return await getItem(key);
    });
}

async function persistCanonicalEntry(outbox: InMemoryQueueBox, entry: ResourceEntry): Promise<void> {
    await outbox.enqueue(entry);
    await outbox.enqueue(toALOutboundIdentityEntry(
        toALOutboundMessageReference('cluster-test', entry, decodePersistedALMessage(entry.resource)),
        entry,
        captureALOutboundCreationExpiry(decodePersistedALMessage(entry.resource))
    ));
}
