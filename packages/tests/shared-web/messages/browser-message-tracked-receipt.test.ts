import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { BROWSER_DELIVERY_RETENTION } from '@shared-web/browser/composition/browser-delivery-composition.ts';
import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type {
    RallarMessageHandle,
    RallarTypedMessageChannelDefinition
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import {
    newALNackControlMessage,
    newALServerControlMessage,
    type ALNackReason,
    type ALReceiptPayload
} from '@shared/al-contracts/al-control.ts';
import { resolveALChannelSendDefaults } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { isALDeliveryTerminal, type ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import type { GroupPublicationTopicPermissions } from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { drainUntil } from '../../shared/advance-until.ts';
import {
    acknowledgeAtOrigin,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    toOriginDirectedSnapshot,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../../shared/signature/publication-crypto-fixtures.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';

const SESSION_ID = 'session-1';
const TTL_MS = 30_000;
const SERVER_PEER_ID = 'server';
const MEMBERS_PUBLICATION: DispatchHarnessPublication = { access: 'members', permissions: undefined };

interface DispatchHarness {
    readonly registry: BrowserRallarDeliveryRegistry;
    send(message: ALMessage): RallarMessageHandle;
}

type CarrierAdmission = (message: ALMessage) => Promise<ALOutboundEnqueueResult>;

/** The channel access a dispatched send carries, and the publish grant the room's cached snapshot holds for it. */
interface DispatchHarnessPublication {
    readonly access: RallarTypedMessageChannelDefinition['access'];
    readonly permissions: GroupPublicationTopicPermissions | undefined;
}

/** The one topic the server in these tests declares granted. */
const GRANTED_TOPIC_ID = 'room.granted-chat';

interface DispatchHarnessInput {
    readonly registry: BrowserRallarDeliveryRegistry;
    readonly carrier: ALDeliveryCarrier;
    readonly admits: Readonly<Partial<Record<ALDeliveryCarrier, CarrierAdmission>>>;
    readonly publication: DispatchHarnessPublication;
}

/** The origin WS client and the browser's dispatch over it, so a test can hand the client the server's controls. */
interface WsLeg {
    readonly ws: WsQueueBoxClientService;
    readonly harness: DispatchHarness;
}

interface LeaderRtcLeg {
    readonly fixture: RtcOriginOverlayFixture;
    readonly harness: DispatchHarness;
    readonly wsAdmissions: readonly ALMessage[];
}

interface CreateServerReceiptInput {
    readonly msgId: string;
    readonly phase: ALReceiptPayload['phase'];
    readonly expectedRecipientPeerIds: readonly string[];
    readonly confirmedRecipientPeerIds: readonly string[];
    readonly nowMs: () => number;
}

describe('the receipt a WS send tracks reaches its handle (R-S3a-4)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });

    it.each([
        {
            ackLabel: 'qos.ack hop',
            ack: 'none' as const,
            qos: { ack: { algo: 'hop' as const } },
            requested: 'hop' as const
        },
        {
            ackLabel: 'qos.ack subtree',
            ack: 'none' as const,
            qos: { ack: { algo: 'subtree' as const } },
            requested: 'subtree' as const
        }
    ])(
        'keeps a room send asking $ackLabel open past transport acceptance, tracking the server as its hop (R-S3a-4)',
        async ({ ack, qos, requested }) => {
            const harness = await createWsDispatchHarness(SERVER_PEER_ID);
            const handle = harness.send(
                newALMulticastMessage({
                    createdAtEpochMs: Date.now(),
                    senderId: SESSION_ID,
                    route: toRoute('room-hop'),
                    groupRef: ORIGIN_ROOM,
                    typeId: 'chat.message.v1',
                    resource: {
                        text: 'hop'
                    },
                    options: { reliability: 'at-least-once', ack, ttlMs: TTL_MS, qos }
                })
            );

            await expect.poll(() => handle.lifecycle().state).toBe('transport-accepted');

            expect(handle.lifecycle()).toMatchObject({ receiptAlgo: requested });
            expect(handle.lifecycle().evidence.receiptDowngrade).toBeUndefined();
            expect(isALDeliveryTerminal(handle.lifecycle())).toBe(false);
        }
    );

    it.each([
        {
            ackLabel: 'qos.ack hop',
            ack: 'none' as const,
            qos: { ack: { algo: 'hop' as const } },
            requested: 'hop' as const
        },
        {
            ackLabel: 'qos.ack subtree',
            ack: 'none' as const,
            qos: { ack: { algo: 'subtree' as const } },
            requested: 'subtree' as const
        }
    ])(
        'ends a room send asking $ackLabel at transport-accepted, naming the downgrade, while the server named no peer id (R-S3c-i-6)',
        async ({ ack, qos, requested }) => {
            const harness = await createWsDispatchHarness(undefined);
            const handle = harness.send(
                newALMulticastMessage({
                    createdAtEpochMs: Date.now(),
                    senderId: SESSION_ID,
                    route: toRoute('room-hop-server-unknown'),
                    groupRef: ORIGIN_ROOM,
                    typeId: 'chat.message.v1',
                    resource: {
                        text: 'hop'
                    },
                    options: { reliability: 'at-least-once', ack, ttlMs: TTL_MS, qos }
                })
            );

            await expect.poll(() => handle.lifecycle().state).toBe('transport-accepted');

            expect(handle.lifecycle()).toMatchObject({ receiptAlgo: 'none' });
            expect(handle.lifecycle().evidence.receiptDowngrade).toEqual({ requested, tracked: 'none' });
            expect(isALDeliveryTerminal(handle.lifecycle())).toBe(true);
        }
    );

    it('keeps a unicast send asking qos.ack hop open past transport acceptance, with no downgrade', async () => {
        const harness = await createWsDispatchHarness(SERVER_PEER_ID);
        const handle = harness.send({
            ...newALUnicastMessage({
                createdAtEpochMs: Date.now(),
                senderId: SESSION_ID,
                route: toRoute('unicast-hop'),
                toPeerId: 'peer-b',
                typeId: 'chat.message.v1',
                resource: { text: 'hop' },
                options: {
                    ttlMs: TTL_MS
                }
            }),
            delivery: { reliability: 'at-least-once', ack: 'none' },
            qos: { ack: { algo: 'hop' } }
        });

        await expect.poll(() => handle.lifecycle().state).toBe('transport-accepted');

        expect(handle.lifecycle()).toMatchObject({ receiptAlgo: 'hop' });
        expect(handle.lifecycle().evidence.receiptDowngrade).toBeUndefined();
        expect(isALDeliveryTerminal(handle.lifecycle())).toBe(false);
    });

    it('keeps a default notification room send tracking receiver, with no downgrade', async () => {
        const harness = await createWsDispatchHarness(SERVER_PEER_ID);
        const defaults = resolveALChannelSendDefaults({ purpose: 'notification', durability: undefined, hasLogicalAudience: true });
        const handle = harness.send(newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: SESSION_ID,
            route: toRoute('room-default'),
            groupRef: ORIGIN_ROOM,
            typeId: 'chat.message.v1',
            resource: {
                text: 'default'
            },
            options: {
                reliability: defaults.reliability,
                ack: defaults.ack,
                ttlMs: defaults.ttlMs,
                qos: { durability: { algo: defaults.durability } }
            }
        }));

        await expect.poll(() => handle.lifecycle().state).toBe('transport-accepted');

        expect(handle.lifecycle()).toMatchObject({ receiptAlgo: 'receiver' });
        expect(handle.lifecycle().evidence.receiptDowngrade).toBeUndefined();
        expect(isALDeliveryTerminal(handle.lifecycle())).toBe(false);
    });
});

describe('the receipt an RTC send tracks reaches its handle (R-S3a-4)', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('keeps a room send asking qos.ack hop tracking hop, with no downgrade', async () => {
        vi.useFakeTimers();
        const fixture = createRtcOriginOverlayFixture({ snapshot: createOriginSnapshot(['a', 'b', 'c'], 4), nextHopPeerIds: ['b', 'c'] });
        const harness = createDispatchHarness({
            registry: createRegistry(),
            carrier: 'rtc',
            admits: { rtc: (message) => fixture.manager.enqueueIfAbsent(message) },
            publication: MEMBERS_PUBLICATION
        });
        const handle = harness.send(newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: toRoute('rtc-hop'),
            groupRef: ORIGIN_ROOM,
            typeId: 'chat.message.v1',
            resource: { text: 'hop' },
            options: {
                reliability: 'at-least-once',
                ack: 'none',
                ttlMs: TTL_MS,
                qos: { ack: { algo: 'hop' } }
            }
        }));

        // The admission signs the room send with real WebCrypto, which fake time does not run.
        await drainUntil(() => handle.lifecycle().evidence.admittedAtMs !== undefined);

        expect(handle.lifecycle().evidence.admittedAtMs).toBeDefined();
        expect(handle.lifecycle()).toMatchObject({ receiptAlgo: 'hop' });
        expect(handle.lifecycle().evidence.receiptDowngrade).toBeUndefined();
        expect(isALDeliveryTerminal(handle.lifecycle())).toBe(false);
    });
});

// The conformance churn's sender leaves after its last track: only `acknowledged`, the receiver's own receipt, proves
// that receiver admitted the track, since RTC `transport-accepted` is the frame leaving the page's data channel.
describe('a default notification room send on RTC to its one recipient', () => {
    it('stays transport-accepted until the recipient confirms it, then ends acknowledged', async () => {
        const fixture = createRtcOriginOverlayFixture({
            snapshot: createOriginSnapshot(['a', 'b'], 4),
            nextHopPeerIds: ['b'],
            publicationCrypto: ROOM_PUBLICATION_CRYPTO
        });
        const harness = createDispatchHarness({
            registry: createRegistry(),
            carrier: 'rtc',
            admits: { rtc: (message) => fixture.manager.enqueueIfAbsent(message) },
            publication: MEMBERS_PUBLICATION
        });
        const defaults = resolveALChannelSendDefaults({ purpose: 'notification', durability: undefined, hasLogicalAudience: true });
        const handle = harness.send(newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: toRoute('rtc-default'),
            groupRef: ORIGIN_ROOM,
            typeId: 'chat.message.v1',
            resource: { text: 'track' },
            options: { reliability: defaults.reliability, ack: defaults.ack, ttlMs: defaults.ttlMs }
        }));

        const isSent = (settlement: ALDeliverySettlement) => settlement.kind === 'attempt-settled' && settlement.outcome === 'sent';
        await expect.poll(() => fixture.settlements.some(isSent)).toBe(true);
        fixture.settlements.forEach((settlement) => harness.registry.record(settlement));
        expect(handle.lifecycle().state).toBe('transport-accepted');
        await acknowledgeAtOrigin(fixture.manager, {
            msgId: handle.msgId,
            fromPeerId: 'b',
            logicalRecipientPeerId: 'b',
            status: 'delivered',
            key: ROOM_PUBLICATION_CRYPTO
        });
        await recordCompleteAcknowledgement({ fixture, harness, wsAdmissions: [] });

        expect(handle.lifecycle()).toMatchObject({ state: 'acknowledged', receiptAlgo: 'receiver' });
    });
});

describe('the receipt a WS fallback leg tracks reaches its handle (R-S3a-4)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });

    // The RTC leg's `unroutable` leaves the handle's receipt alone; the WS leg that takes over tracks the server as the
    // room send's one hop, so the handle stays open for the server's ACK (R-S3a-4 closed by S3c-i).
    it('keeps a room send asking qos.ack hop open on its WS leg after its RTC leg is unroutable', async () => {
        const registry = createRegistry();
        const ws = await createWsClient(registry, 'a', SERVER_PEER_ID);
        const fixture = createRtcOriginOverlayFixture({
            snapshot: createOriginSnapshot(['a', 'b'], 4),
            nextHopPeerIds: []
        });
        const harness = createDispatchHarness({
            registry,
            carrier: 'rtc',
            admits: {
                rtc: (message) => fixture.manager.enqueueIfAbsent(message),
                ws: (message) => ws.enqueueOutboxIfAbsent(message)
            },
            publication: MEMBERS_PUBLICATION
        });
        const handle = harness.send(
            newALMulticastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: toRoute('fallback-hop'),
                groupRef: ORIGIN_ROOM,
                typeId: 'chat.message.v1',
                resource: {
                    text: 'hop'
                },
                options: {
                    reliability: 'at-least-once',
                    ack: 'none',
                    ttlMs: TTL_MS,
                    qos: { ack: { algo: 'hop' } }
                }
            })
        );

        await expect.poll(() => handle.lifecycle().state).toBe('transport-accepted');

        expect(handle.lifecycle()).toMatchObject({ receiptAlgo: 'hop' });
        expect(handle.lifecycle().evidence.receiptDowngrade).toBeUndefined();
        expect(
            handle.lifecycle().evidence.attempts.map(({ carrier, outcome }) => ({ carrier, outcome }))
        ).toEqual([
            { carrier: 'rtc', outcome: 'unroutable' },
            { carrier: 'ws', outcome: 'sent' }
        ]);
        expect(isALDeliveryTerminal(handle.lifecycle())).toBe(false);
    });
});

describe('the leader receipt of a group-leader room send reaches its handle', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });

    it.each(['rtc', 'rtc-with-ws-fallback'] as const)(
        'ends a group-leader send on %s acknowledged when the director session confirms it, with no WS leg',
        async (strategy) => {
            const leg = await createLeaderRtcLeg(toOriginDirectedSnapshot(createOriginSnapshot(['a', 'b', 'c'], 4), 'c', Date.now()), strategy);
            const handle = leg.harness.send(createLeaderSend('a', `leader-acknowledged-${strategy}`));
            await expect.poll(() => handle.lifecycle().evidence.admittedAtMs).toBeDefined();

            await acknowledgeAtOrigin(leg.fixture.manager, {
                msgId: handle.msgId,
                fromPeerId: 'c',
                logicalRecipientPeerId: 'c',
                status: 'delivered',
                key: ROOM_PUBLICATION_CRYPTO
            });
            await recordCompleteAcknowledgement(leg);

            expect(handle.lifecycle()).toMatchObject({
                state: 'acknowledged',
                receiptAlgo: 'leader',
                evidence: { receiptMode: 'leader', expectedRecipientPeerIds: ['c'], confirmedRecipientPeerIds: ['c'] }
            });
            expect(leg.wsAdmissions).toEqual([]);
        }
    );

    it.each(['rtc', 'rtc-with-ws-fallback'] as const)(
        'ends a group-leader send on %s rejected for no leader when the room appoints no director, with no fallback',
        async (strategy) => {
            const leg = await createLeaderRtcLeg(createOriginSnapshot(['a', 'b', 'c'], 4), strategy);
            const handle = leg.harness.send(createLeaderSend('a', `leader-refused-${strategy}`));

            await expect.poll(() => handle.lifecycle().state).toBe('rejected');

            expect(handle.lifecycle().evidence.failure).toEqual({ kind: 'refused', reason: 'no-leader' });
            expect(handle.lifecycle().evidence.carrierFallback).toBeUndefined();
            expect(leg.wsAdmissions).toEqual([]);
        }
    );

    it('ends a group-leader send on ws acknowledged when the server\'s receipt names the director confirmed', async () => {
        const registry = createRegistry();
        const ws = await createWsClient(registry, SESSION_ID, SERVER_PEER_ID);
        const harness = createDispatchHarness({
            registry,
            carrier: 'ws',
            admits: { ws: (message) => ws.enqueueOutboxIfAbsent(message) },
            publication: MEMBERS_PUBLICATION
        });
        const handle = harness.send(createLeaderSend(SESSION_ID, 'leader-acknowledged-ws'));
        await expect.poll(() => handle.lifecycle().state).toBe('transport-accepted');

        await ws.acceptIncomingMessage(createServerReceipt({
            msgId: handle.msgId,
            phase: 'admitted',
            expectedRecipientPeerIds: ['director'],
            confirmedRecipientPeerIds: [],
            nowMs: Date.now
        }));
        await ws.acceptIncomingMessage(createServerReceipt({
            msgId: handle.msgId,
            phase: 'complete',
            expectedRecipientPeerIds: ['director'],
            confirmedRecipientPeerIds: ['director'],
            nowMs: Date.now
        }));

        await expect.poll(() => handle.lifecycle().state).toBe('acknowledged');
        expect(handle.lifecycle()).toMatchObject({
            receiptAlgo: 'leader',
            evidence: { receiptMode: 'leader', expectedRecipientPeerIds: ['director'], confirmedRecipientPeerIds: ['director'] }
        });
    });

    it('ends a group-leader send on ws rejected by the server\'s no-leader refusal, as its relay rejection', async () => {
        const registry = createRegistry();
        const ws = await createWsClient(registry, SESSION_ID, SERVER_PEER_ID);
        const harness = createDispatchHarness({
            registry,
            carrier: 'ws',
            admits: { ws: (message) => ws.enqueueOutboxIfAbsent(message) },
            publication: MEMBERS_PUBLICATION
        });
        const handle = harness.send(createLeaderSend(SESSION_ID, 'leader-refused-ws'));
        await expect.poll(() => handle.lifecycle().state).toBe('transport-accepted');

        await ws.acceptIncomingMessage(newALNackControlMessage(
            { v: 4, msgId: 'nack-no-leader', senderId: SERVER_PEER_ID, ts: Date.now(), traceId: 'trace-browser-message-tracked-receipt' },
            toTestALNackPayload({
                msgId: handle.msgId,
                fromPeerId: SERVER_PEER_ID,
                logicalRecipientPeerId: SERVER_PEER_ID,
                toPeerId: SESSION_ID,
                reason: 'no-leader',
                observedAtEpochMs: Date.now()
            })
        ));

        await expect.poll(() => handle.lifecycle().state).toBe('rejected');
        expect(handle.lifecycle().evidence.failure).toEqual({
            kind: 'relay-rejected',
            rejection: { relay: 'trusted-server', reason: 'no-leader' }
        });
    });
});

describe('the claim of an exclusive room send reaches its handle', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });

    it('ends an exclusive send on ws acknowledged when the server\'s receipt confirms every recipient', async () => {
        const { ws, harness } = await createWsLeg(MEMBERS_PUBLICATION);
        const handle = harness.send(createExclusiveSend('receiver'));
        await expect.poll(() => handle.lifecycle().state).toBe('transport-accepted');

        await ws.acceptIncomingMessage(createServerReceipt({
            msgId: handle.msgId,
            phase: 'admitted',
            expectedRecipientPeerIds: ['b', 'c'],
            confirmedRecipientPeerIds: [],
            nowMs: Date.now
        }));
        await ws.acceptIncomingMessage(createServerReceipt({
            msgId: handle.msgId,
            phase: 'complete',
            expectedRecipientPeerIds: ['b', 'c'],
            confirmedRecipientPeerIds: ['b', 'c'],
            nowMs: Date.now
        }));

        await expect.poll(() => handle.lifecycle().state).toBe('acknowledged');
        expect(handle.lifecycle().evidence).toMatchObject({
            confirmedRecipientPeerIds: ['b', 'c'],
            carrierFallback: undefined,
            failure: undefined
        });
    });

    it('ends a receipted exclusive send on ws rejected by the server\'s held-by-other refusal, as its relay rejection', async () => {
        const { ws, harness } = await createWsLeg(MEMBERS_PUBLICATION);
        const handle = harness.send(createExclusiveSend('receiver'));
        await expect.poll(() => handle.lifecycle().state).toBe('transport-accepted');

        await ws.acceptIncomingMessage(createServerNack(handle.msgId, 'held-by-other', Date.now));

        await expect.poll(() => handle.lifecycle().state).toBe('rejected');
        expect(handle.lifecycle().evidence.attempts).toHaveLength(1);
        expect(handle.lifecycle().evidence.failure).toEqual({
            kind: 'relay-rejected',
            rejection: { relay: 'trusted-server', reason: 'held-by-other' }
        });
    });

    it('ends a granted send its cached grant admitted rejected by the server\'s no-publish-grant refusal after its admitted receipt, terminal', async () => {
        const { ws, harness } = await createWsLeg({ access: 'granted', permissions: { publish: true, subscribe: false } });
        const handle = harness.send(createGrantedTopicSend());
        await expect.poll(() => handle.lifecycle().state).toBe('transport-accepted');
        await ws.acceptIncomingMessage(createServerReceipt({
            msgId: handle.msgId,
            phase: 'admitted',
            expectedRecipientPeerIds: ['b'],
            confirmedRecipientPeerIds: [],
            nowMs: Date.now
        }));

        await ws.acceptIncomingMessage(createServerNack(handle.msgId, 'no-publish-grant', Date.now));

        await expect.poll(() => handle.lifecycle().state).toBe('rejected');
        expect(isALDeliveryTerminal(handle.lifecycle())).toBe(true);
        expect(handle.lifecycle().evidence.failure).toEqual({
            kind: 'relay-rejected',
            rejection: { relay: 'trusted-server', reason: 'no-publish-grant' }
        });
    });

    it('keeps a receipt-less exclusive send transport-accepted and carries the server\'s held-by-other refusal as evidence', async () => {
        const { ws, harness } = await createWsLeg(MEMBERS_PUBLICATION);
        const handle = harness.send(createExclusiveSend('none'));
        await expect.poll(() => handle.lifecycle().state).toBe('transport-accepted');

        await ws.acceptIncomingMessage(createServerNack(handle.msgId, 'held-by-other', Date.now));

        await expect.poll(() => handle.lifecycle().evidence.relayRejection).toEqual({
            relay: 'trusted-server',
            reason: 'held-by-other'
        });
        expect(handle.lifecycle().state).toBe('transport-accepted');
        expect(handle.lifecycle().evidence.failure).toBeUndefined();
    });
});

/** The RTC origin `a` and, on the fallback strategy, a WS leg that records every message handed to it. */
async function createLeaderRtcLeg(
    snapshot: GroupSnapshot,
    strategy: 'rtc' | 'rtc-with-ws-fallback'
): Promise<LeaderRtcLeg> {
    const registry = createRegistry();
    const fixture = createRtcOriginOverlayFixture({ snapshot, nextHopPeerIds: ['b', 'c'] });
    const wsAdmissions: ALMessage[] = [];
    const ws = strategy === 'rtc' ? undefined : await createWsClient(registry, 'a', SERVER_PEER_ID);
    const harness = createDispatchHarness({
        registry,
        carrier: 'rtc',
        admits: {
            rtc: (message) => fixture.manager.enqueueIfAbsent(message),
            ...(ws === undefined ? {} : {
                ws: (message: ALMessage) => {
                    wsAdmissions.push(message);
                    return ws.enqueueOutboxIfAbsent(message);
                }
            })
        },
        publication: MEMBERS_PUBLICATION
    });
    return { fixture, harness, wsAdmissions };
}

/**
 * The harness opens its delivery feed with a no-op relay, so the test relays the RTC origin's complete settlement to
 * the handle registry itself.
 */
async function recordCompleteAcknowledgement(leg: LeaderRtcLeg): Promise<void> {
    const isComplete = (settlement: ALDeliverySettlement) => settlement.kind === 'acknowledgement' && settlement.complete;
    await expect.poll(() => leg.fixture.settlements.some(isComplete)).toBe(true);
    leg.fixture.settlements.filter(isComplete).forEach((settlement) => leg.harness.registry.record(settlement));
}

function createLeaderSend(senderId: string, resourceId: string): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId,
        route: toRoute(resourceId),
        groupRef: ORIGIN_ROOM,
        typeId: 'chat.message.v1',
        resource: { text: 'lead' },
        options: {
            reliability: 'at-least-once',
            ack: 'group-leader',
            ttlMs: TTL_MS
        }
    });
}

async function createWsLeg(publication: DispatchHarnessPublication): Promise<WsLeg> {
    const registry = createRegistry();
    const ws = await createWsClient(registry, SESSION_ID, SERVER_PEER_ID);
    return {
        ws,
        harness: createDispatchHarness({
            registry,
            carrier: 'ws',
            admits: { ws: (message) => ws.enqueueOutboxIfAbsent(message) },
            publication
        })
    };
}

/** A room broadcast claiming the one resource every exclusive send here names. */
function createExclusiveSend(ack: 'receiver' | 'none'): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: SESSION_ID,
        route: toRoute('pickup-1'),
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { text: 'mine' },
        options: {
            groupRef: ORIGIN_ROOM,
            reliability: 'at-least-once',
            ack,
            ownership: 'exclusive',
            ttlMs: TTL_MS
        }
    });
}

/** A receipted room publication on a topic the server enforces publication grants on. */
function createGrantedTopicSend(): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: SESSION_ID,
        route: { ...toRoute('feed-1'), topicId: GRANTED_TOPIC_ID },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { text: 'feed' },
        options: {
            groupRef: ORIGIN_ROOM,
            reliability: 'at-least-once',
            ack: 'receiver',
            ttlMs: TTL_MS
        }
    });
}

function createServerNack(msgId: string, reason: ALNackReason, nowMs: () => number): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `nack-${reason}-${msgId}`, senderId: SERVER_PEER_ID, ts: nowMs(), traceId: 'trace-browser-message-tracked-receipt' },
        toTestALNackPayload({
            msgId,
            fromPeerId: SERVER_PEER_ID,
            logicalRecipientPeerId: SERVER_PEER_ID,
            toPeerId: SESSION_ID,
            reason,
            observedAtEpochMs: nowMs()
        })
    );
}

function createServerReceipt(input: CreateServerReceiptInput): ALMessage {
    return newALServerControlMessage({
        v: 4,
        msgId: `receipt-${input.phase}-${input.msgId}`,
        senderId: SERVER_PEER_ID,
        ts: input.nowMs(),
        traceId: 'trace-browser-message-tracked-receipt'
    }, {
        type: 'receipt',
        payload: {
            msgId: input.msgId,
            originPeerId: SESSION_ID,
            expectedRecipientPeerIds: input.expectedRecipientPeerIds,
            confirmedRecipientPeerIds: input.confirmedRecipientPeerIds,
            outsideAudienceRecipientPeerIds: [],
            snapshotVersion: 4,
            phase: input.phase,
            observedAtEpochMs: input.nowMs()
        }
    });
}

function toRoute(resourceId: string): ALMessage['route'] {
    return { topicId: 'room.chat', resourceId, contextId: ORIGIN_ROOM.groupId };
}

/** The origin WS client, connected to a native socket that accepts every frame it writes. */
async function createWsDispatchHarness(serverPeerId: string | undefined): Promise<DispatchHarness> {
    const registry = createRegistry();
    const service = await createWsClient(registry, SESSION_ID, serverPeerId);
    return createDispatchHarness({
        registry,
        carrier: 'ws',
        admits: { ws: (message) => service.enqueueOutboxIfAbsent(message) },
        publication: MEMBERS_PUBLICATION
    });
}

async function createWsClient(
    registry: BrowserRallarDeliveryRegistry,
    sessionId: string,
    serverPeerId: string | undefined
): Promise<WsQueueBoxClientService> {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const client = new JsonWebSocketClient('ws://configured-server', createPassThroughTransportFaultPort());
    onTestFinished(() => client.close());
    const connected = client.connect();
    await Promise.resolve();
    TestWebSocket.instances.at(-1)!.open();
    await connected;
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        outbox: new InMemoryQueueBox(new Map()),
        socket: client,
        sessionId,
        serverPeerId,
        outboundStores: createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeALOutboundTransportMessage }),
        outboundSettlements: (settlement) => registry.record(settlement)
    });
    onTestFinished(() => service.close());
    return service;
}

function createRegistry(): BrowserRallarDeliveryRegistry {
    const registry = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        ...BROWSER_DELIVERY_RETENTION,
        cancel: () => {}
    });
    onTestFinished(() => registry.releaseAll());
    return registry;
}

/** The browser's own dispatch and registry over real carrier admissions; with both carriers it may fall back. */
function createDispatchHarness({ registry, carrier, admits, publication }: DispatchHarnessInput): DispatchHarness {
    const middleware: ApiMiddleware = createDefaultApiMiddlewareTestDouble({
        middleware: {
            ...(admits.ws === undefined ? {} : { webSocketQueueBox: { enqueueOutboxIfAbsent: admits.ws } }),
            ...(admits.rtc === undefined ? {} : { rtcRxStreamer: { enqueueOutboxIfAbsent: admits.rtc } }),
            wsTopicPolicy: { topics: [{ topicId: GRANTED_TOPIC_ID, participation: 'granted', fanout: 'outbox' }] }
        }
    });
    const feed = new BrowserDeliverySettlements();
    const sessionDeliveries = new BrowserSessionDeliveries(registry, {
        deliverySettlements: feed,
        readMiddleware: () => middleware,
        readRtcCaptureReceipt: () => undefined
    }, () => middleware.session);
    sessionDeliveries.beginSession(middleware.session);
    feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const dispatch = new BrowserRallarMessageDispatch({
        deliveries: registry,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        readRoomSessions: () => [],
        readPublicationPermissions: () => publication.permissions
    });
    const canFallback = admits.ws !== undefined && admits.rtc !== undefined;
    return {
        registry,
        send: (message) => {
            const handle = registry.open({ message: message, carrier: carrier, readDeadlineEpochMs: Date.now });
            dispatch.send({
                requestedConfiguration: undefined,
                rtcCapture: { status: 'unavailable', reason: 'absent' },
                context: middleware,
                carrier,
                message,
                canFallback,
                purpose: undefined,
                admittedCopy: false,
                payloadIssues: [],
                access: publication.access,
                onStorageUnavailable: 'refuse',
                publication: undefined
            });
            return handle;
        }
    };
}
