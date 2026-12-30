import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserMessageInputValidator } from '@shared-web/browser/messages/browser-message-input-validator.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserRallarMessageSender } from '@shared-web/browser/messages/browser-rallar-message-sender.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserTypedMessageChannels } from '@shared-web/browser/messages/browser-typed-message-channels.ts';
import { EdgeOrderSendStreams } from '@shared-web/browser/messages/edge-order/edge-order-send-streams.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { BrowserChannelRecoveryOwners } from '@shared-web/browser/messages/tab-inbound/browser-channel-recovery-owners.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALPrincipalBroadcastMessage,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import {
    AL_DELIVERY_ADMITTED_STATES,
    type ALDeliveryAdmissionVerdict,
    type ALDeliverySettlement
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { AL_FALLBACK_NOT_READY_ATTEMPTS } from '@shared/alm/delivery/resolve-al-delivery-fallback-trigger.ts';
import { resolveALDeliveryReceiptAlgo } from '@shared/alm/delivery/resolve-al-delivery-receipt-algo.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isRallarValidationError } from '@shared/api/rallar-validation.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createBrowserMessageSenderFixture } from './browser-message-sender-fixture.ts';

const ROOM_REF = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const COMMAND_CHANNEL = {
    purpose: 'command',
    access: 'members',
    durability: undefined,
    onStorageUnavailable: 'refuse',
    publication: undefined,
    order: undefined
} as const;
const DIRECTOR = 'director';
/** The fixture's WS server names this peer id at its connect. */
const SERVER = 'server';
const INTENT = {
    typeId: 'room.director.intent.v1',
    topicId: 'room.director.intent',
    payload: { intent: 'pickup' }
};
const DIRECTOR_UNICAST = { mode: 'unicast', toPeerId: DIRECTOR, groupRef: ROOM_REF };
const ADMITTED: ALDeliveryAdmissionVerdict = {
    kind: 'admitted',
    durable: false,
    queuedAttempts: 1
};
const NO_ROUTE: ALDeliveryAdmissionVerdict = {
    kind: 'unroutable',
    reason: 'no-route',
    detail: 'Skipping RTC outbound dispatch without planned transport messages'
};
/** The deadline the RTC carrier double selects for an envelope it admits, counted from the envelope's own time. */
const RTC_DEADLINE_AFTER_SEND_MS = 29_000;
const IN_ROOM: PeerSendPage = { ambientRoom: ROOM_REF };
const NO_ROOM: PeerSendPage = { ambientRoom: undefined };
/** A send that names no room reaches the sender's world, so it names a topic outside `room.`. */
const WORLD_TOPIC_ID = 'app.director.intent';
const NO_ROOM_AUDIENCE: PeerSendAudience = { topicId: WORLD_TOPIC_ID };
const WORLD_AUDIENCE: PeerSendAudience = { roomRef: ROOM_REF, scope: 'world', topicId: WORLD_TOPIC_ID };
const SERVER_OVER_WS = 'The server is addressed over WS: a peer-addressed send to it takes the ws or rtc-with-ws-fallback strategy.';
const SERVER_NAMES_NO_PEER_ID = 'A peer-addressed send needs a server that names its peer id; this server names none.';
const CONTEXT_NAMES_ANOTHER_ROOM = 'A room send routes in the room it names: contextId must equal the room id.';

describe('a typed send addressed to one peer over RTC (Q11, C7)', () => {
    it.each(['rtc', 'rtc-with-ws-fallback'] as const)(
        'admits one receipted room unicast on RTC for a command channel on %s',
        async (strategy) => {
            const fixture = createBrowserMessageSenderFixture();
            const rtcAdmission = vi.spyOn(
                fixture.middleware.middleware.rtcRxStreamer,
                'enqueueOutboxIfAbsent'
            );

            const handle = await fixture.sender.sendTyped({
                ...INTENT,
                roomId: 'room',
                peerId: DIRECTOR,
                strategy
            }, COMMAND_CHANNEL);

            const message = rtcAdmission.mock.calls[0][0];
            expect(message.id.msgId).toBe(handle.msgId);
            expect(message.targets).toEqual(DIRECTOR_UNICAST);
            expect(message.route).toMatchObject({
                topicId: 'room.director.intent',
                contextId: 'room'
            });
            // A unicast that names its room has a logical audience, so a command asks the addressee receipt.
            expect(message.delivery).toEqual({
                ownership: 'shared',
                reliability: 'at-least-once',
                ack: 'receiver'
            });
            expect(message.qos?.durability).toEqual({ algo: 'volatile' });
        }
    );

    it('names the current room when the send names none: over RTC a peer send always names its room', async () => {
        const fixture = createBrowserMessageSenderFixture();
        const rtcAdmission = vi.spyOn(
            fixture.middleware.middleware.rtcRxStreamer,
            'enqueueOutboxIfAbsent'
        );

        await fixture.sender.sendTyped({ ...INTENT, peerId: DIRECTOR }, COMMAND_CHANNEL);

        const message = rtcAdmission.mock.calls[0][0];
        expect(message.targets).toEqual(DIRECTOR_UNICAST);
        expect(message.route.contextId).toBe('room');
    });

    it('sends a typed room channel send to one peer over RTC with WS fallback by default (D75)', async () => {
        const fixture = createBrowserMessageSenderFixture();
        const rtcAdmission = vi.spyOn(
            fixture.middleware.middleware.rtcRxStreamer,
            'enqueueOutboxIfAbsent'
        );
        const channels = new BrowserTypedMessageChannels({
            inputValidator: new BrowserMessageInputValidator({
                readMaxPayloadBytes: () => 64 * 1024
            }),
            sender: fixture.sender,
            rtc: { onMessage: () => () => {} },
            ws: { onMessage: () => () => {} },
            recoveryOwners: new BrowserChannelRecoveryOwners(),
            topicSubscriptions: {
                hold: () => {
                    throw new Error('No channel in this test subscribes.');
                }
            },
            edgeOrder: { declareEdgeOrder: () => {} },
            noneKeptLosses: { declare: () => {} }
        });
        const intents = channels.room<{ intent: string; }>({
            topicId: 'room.director.intent',
            typeId: 'room.director.intent.v1',
            roomId: 'room',
            purpose: 'command',
            access: 'members'
        });

        await intents.send({ intent: 'pickup' }, { peerId: DIRECTOR });

        const message = rtcAdmission.mock.calls[0][0];
        expect(message.targets).toEqual(DIRECTOR_UNICAST);
        expect(message.delivery).toMatchObject({ reliability: 'at-least-once', ack: 'receiver' });
    });

    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)(
        'refuses a contextId naming another room at the sender on %s (N1, C8)',
        async (strategy) => {
            const fixture = createBrowserMessageSenderFixture();
            const admitted = captureCarrierAdmissions(fixture);

            await expect(fixture.sender.sendTyped({
                ...INTENT,
                roomId: 'room',
                contextId: 'other-room',
                peerId: DIRECTOR,
                strategy
            }, COMMAND_CHANNEL)).rejects.toMatchObject({
                issues: [{
                    path: '$.contextId',
                    code: 'context-room-mismatch',
                    message: CONTEXT_NAMES_ANOTHER_ROOM
                }]
            });
            expect(admitted).toEqual([]);
        }
    );

    it('accepts a contextId that names its own room', async () => {
        const fixture = createBrowserMessageSenderFixture();
        const rtcAdmission = vi.spyOn(
            fixture.middleware.middleware.rtcRxStreamer,
            'enqueueOutboxIfAbsent'
        );

        await fixture.sender.sendTyped({
            ...INTENT,
            roomId: 'room',
            contextId: 'room',
            peerId: DIRECTOR
        }, COMMAND_CHANNEL);

        const message = rtcAdmission.mock.calls[0][0];
        expect(message.route.contextId).toBe('room');
    });

    it('refuses a send to the server on rtc: the server is addressed over WS (C9)', async () => {
        const fixture = createBrowserMessageSenderFixture();
        const admitted = captureCarrierAdmissions(fixture);

        await expect(
            fixture.sender.sendTyped(
                { ...INTENT, roomId: 'room', peerId: SERVER, strategy: 'rtc' },
                COMMAND_CHANNEL
            )
        )
            .rejects.toMatchObject({
                issues: [{ path: '$.peerId', code: 'unsupported', message: SERVER_OVER_WS }]
            });
        expect(admitted).toEqual([]);
    });

    it('refuses a fallback send while the server names no peer id, since its second leg is WS (R-S3c-i-32, C9)', async () => {
        const fixture = createBrowserMessageSenderFixture();
        Object.assign(fixture.middleware.middleware.webSocketQueueBox, { serverPeerId: undefined });

        await expect(
            fixture.sender.sendTyped(
                { ...INTENT, roomId: 'room', peerId: DIRECTOR },
                COMMAND_CHANNEL
            )
        )
            .rejects.toMatchObject({
                issues: [{
                    path: '$.peerId',
                    code: 'unsupported',
                    message: SERVER_NAMES_NO_PEER_ID
                }]
            });
    });

    it('sends a plain RTC peer send while the server names no peer id: it never reaches WS (C9)', async () => {
        const fixture = createBrowserMessageSenderFixture();
        Object.assign(fixture.middleware.middleware.webSocketQueueBox, { serverPeerId: undefined });
        const rtcAdmission = vi.spyOn(
            fixture.middleware.middleware.rtcRxStreamer,
            'enqueueOutboxIfAbsent'
        );

        await fixture.sender.sendTyped({
            ...INTENT,
            roomId: 'room',
            peerId: DIRECTOR,
            strategy: 'rtc'
        }, COMMAND_CHANNEL);

        const message = rtcAdmission.mock.calls[0][0];
        expect(message.targets).toEqual(DIRECTOR_UNICAST);
    });

    it.each([
        ['exclusions', { exceptPeerIds: ['peer-c'] }],
        ['a next hop', { nextHopPeerIds: ['peer-c'] }],
        ['an overlay', { overlayId: 'overlay-1' }],
        ['a fan-out limit', { fanoutLimit: 2 }]
    ])(
        'refuses a peer send over RTC that carries %s, which a unicast cannot honour',
        async (_name, extra) => {
            const fixture = createBrowserMessageSenderFixture();
            const admitted = captureCarrierAdmissions(fixture);

            const sending = fixture.sender.sendTyped({
                ...INTENT,
                roomId: 'room',
                peerId: DIRECTOR,
                ...extra
            }, COMMAND_CHANNEL);

            await expect(sending).rejects.toSatisfy(isRallarValidationError);
            await expect(sending).rejects.toMatchObject({
                issues: expect.arrayContaining([
                    expect.objectContaining({ path: '$.peerId', code: 'unsupported' })
                ])
            });
            expect(admitted).toEqual([]);
        }
    );

    // Characterization: pins the refusal the WS peer send already pins, so no peer send over RTC carries a track.
    it.each(['rtc', 'rtc-with-ws-fallback'] as const)(
        'refuses a peer send over %s that carries ordering, which a unicast cannot honour',
        async (strategy) => {
            const fixture = createBrowserMessageSenderFixture();
            const admitted = captureCarrierAdmissions(fixture);

            const sending = fixture.sender.sendTyped({
                ...INTENT,
                roomId: 'room',
                peerId: DIRECTOR,
                strategy,
                orderingKey: 'k',
                seq: 1
            }, COMMAND_CHANNEL);

            await expect(sending).rejects.toMatchObject({
                issues: expect.arrayContaining([{
                    path: '$.peerId',
                    code: 'unsupported',
                    message: 'A peer-addressed send carries no exclusions and no ordering.'
                }])
            });
            expect(admitted).toEqual([]);
        }
    );

    it.each(['rtc', 'rtc-with-ws-fallback'] as const)(
        'refuses a peer send over %s whose scope is not its room, with no leg on either carrier',
        async (strategy) => {
            const fixture = createBrowserMessageSenderFixture();
            const admitted = captureCarrierAdmissions(fixture);

            await expect(
                fixture.sender.sendTyped({
                    ...INTENT,
                    roomId: 'room',
                    peerId: DIRECTOR,
                    scope: 'world',
                    ack: 'receiver',
                    strategy
                }, COMMAND_CHANNEL)
            )
                .rejects.toMatchObject({
                    issues: [{
                        path: '$.scope',
                        code: 'unsupported',
                        message: 'A peer-addressed RTC send names its room: its scope is room.'
                    }]
                });
            expect(admitted).toEqual([]);
        }
    );
});

describe('a typed send addressed to the server, which is no RTC peer (T5, C9)', () => {
    it.each(['ws', 'rtc-with-ws-fallback'] as const)(
        'sends it over WS alone on %s and ends on the server\'s own receipt',
        async (strategy) => {
            const fixture = createPeerFallbackFixture(ADMITTED);
            const handle = await fixture.send(strategy, SERVER);

            expect(readCarriers(fixture)).toEqual(['ws']);
            expect(fixture.admissions[0]!.message.targets).toEqual({ mode: 'unicast', toPeerId: SERVER, groupRef: ROOM_REF });
            expect(fixture.admissions[0]!.message.delivery).toMatchObject({ reliability: 'at-least-once', ack: 'receiver' });
            expect(handle.lifecycle().evidence.attempts.map(({ carrier }) => carrier)).not.toContain('rtc');

            fixture.settle(toReceipt(handle.msgId, 'ws', SERVER));

            expect(handle.lifecycle().state).toBe('acknowledged');
            expect(handle.lifecycle().evidence.carrierFallback).toBeUndefined();
            expect(fixture.handedOver).toEqual([]);
            expect(readCarriers(fixture)).toEqual(['ws']);
        }
    );

    // T5: under the fallback strategy a send to the server takes the checks `ws` applies, in its room as outside it.
    it.each(
        (['ws', 'rtc-with-ws-fallback'] as const).flatMap((strategy) =>
            [
                [strategy, 'a next hop', { nextHopPeerIds: ['peer-c'] }],
                [strategy, 'an overlay', { overlayId: 'overlay-1' }],
                [strategy, 'a fan-out limit', { fanoutLimit: 2 }],
                [strategy, 'a principal scope', { scope: 'principal', principalId: 'principal-1' }]
            ] as const
        )
    )(
        'gives a send to the server in its room on %s that carries %s the answer ws gives',
        async (strategy, _name, extra) => {
            const fixture = createPeerFallbackFixture(ADMITTED);
            const handle = await fixture.send(strategy, SERVER, { roomRef: ROOM_REF, ...extra });

            expect(readCarriers(fixture)).toEqual(['ws']);
            expect(fixture.admissions[0]!.message.targets).toEqual({ mode: 'unicast', toPeerId: SERVER, groupRef: ROOM_REF });
        }
    );

    // T5, ruled 2026-12-09: the fallback strategy skips the RTC peer path's room and scope checks for the server.
    it.each(
        [
            ['ws', 'a page in no room', NO_ROOM, NO_ROOM_AUDIENCE],
            ['rtc-with-ws-fallback', 'a page in no room', NO_ROOM, NO_ROOM_AUDIENCE],
            ['ws', 'a world send', IN_ROOM, WORLD_AUDIENCE],
            ['rtc-with-ws-fallback', 'a world send', IN_ROOM, WORLD_AUDIENCE]
        ] as const
    )(
        'sends it over WS on %s from %s, with no room on the unicast, and ends on the server\'s own receipt',
        async (strategy, _case, page, audience) => {
            const fixture = createPeerFallbackFixture(ADMITTED, page);
            const handle = await fixture.send(strategy, SERVER, audience);

            expect(readCarriers(fixture)).toEqual(['ws']);
            expect(fixture.admissions[0]!.message.targets).toEqual({ mode: 'unicast', toPeerId: SERVER });

            fixture.settle(toReceipt(handle.msgId, 'ws', SERVER));

            expect(handle.lifecycle().state).toBe('acknowledged');
            expect(handle.lifecycle().evidence.carrierFallback).toBeUndefined();
            expect(readCarriers(fixture)).toEqual(['ws']);
        }
    );

    it('still refuses a send to another peer from a page in no room, as RTC refuses it, with no leg on either carrier', async () => {
        const fixture = createPeerFallbackFixture(ADMITTED, NO_ROOM);

        await expect(fixture.send('rtc-with-ws-fallback', DIRECTOR, {}))
            .rejects.toMatchObject({
                issues: expect.arrayContaining([
                    { path: '$.roomId', code: 'missing-room', message: 'Cannot send RTC message: no current room.' }
                ])
            });
        expect(readCarriers(fixture)).toEqual([]);
    });
});

describe('what the handle of a peer send over RTC reads (Q11, D56)', () => {
    it('ends acknowledged on RTC when the addressee is directly ready and ACKs', async () => {
        const fixture = createPeerFallbackFixture(ADMITTED);
        const handle = await fixture.send('rtc-with-ws-fallback');

        fixture.settle(toReceipt(handle.msgId, 'rtc'));

        expect(handle.lifecycle().state).toBe('acknowledged');
        expect(handle.lifecycle().evidence.carrierFallback).toBeUndefined();
        expect(handle.lifecycle().evidence.failure).toBeUndefined();
        expect(readCarriers(fixture)).toEqual(['rtc']);
    });

    it('falls back at admission when the addressee is missing from a non-empty ready set, the WS leg keeping its room', async () => {
        const fixture = createPeerFallbackFixture(NO_ROUTE);
        const handle = await fixture.send('rtc-with-ws-fallback');
        await waitForCarriers(fixture, ['rtc', 'ws']);

        const [rtcLeg, wsLeg] = fixture.admissions;
        // The WS leg is the envelope the RTC admission returned: its msgId, its deadline, its room and its context.
        expect(wsLeg!.message).toEqual(rtcLeg!.message);
        expect(wsLeg!.message.targets).toEqual(DIRECTOR_UNICAST);
        expect(wsLeg!.message.route.contextId).toBe('room');
        expect(fixture.handedOver).toEqual([]);
        expect(handle.lifecycle().evidence.attempts).toMatchObject([{
            carrier: 'rtc',
            outcome: 'unroutable'
        }]);

        fixture.settle(toReceipt(handle.msgId, 'ws'));

        expect(handle.lifecycle().state).toBe('acknowledged');
    });

    it('hands the leg to WS after the not-ready bound when the addressee is connected but not the overlay next hop', async () => {
        const fixture = createPeerFallbackFixture(ADMITTED);
        const handle = await fixture.send('rtc-with-ws-fallback');

        for (let attempt = 1; attempt < AL_FALLBACK_NOT_READY_ATTEMPTS; attempt += 1) {
            fixture.settle(toNotReady(handle.msgId, `send-${attempt}`));
        }
        expect(fixture.handedOver).toEqual([]);
        fixture.settle(toNotReady(handle.msgId, 'send-last'));
        await waitForCarriers(fixture, ['rtc', 'ws']);

        expect(fixture.handedOver).toEqual([handle.msgId]);
        expect(fixture.admissions[1]!.message).toEqual(fixture.admissions[0]!.message);
        expect(handle.lifecycle().evidence.carrierFallback).toMatchObject({
            from: 'rtc',
            to: 'ws',
            reason: 'not-ready'
        });

        fixture.settle(toReceipt(handle.msgId, 'ws'));

        expect(handle.lifecycle().state).toBe('acknowledged');
    });

    it('hands a receipt that ran out on RTC to WS inside the deadline, and ends on the WS receipt', async () => {
        const fixture = createPeerFallbackFixture(ADMITTED);
        const handle = await fixture.send('rtc-with-ws-fallback');

        fixture.settle(toExhausted(handle.msgId));
        await waitForCarriers(fixture, ['rtc', 'ws']);

        expect(handle.lifecycle().state).not.toBe('failed');
        expect(handle.lifecycle().evidence.carrierFallback).toMatchObject({
            from: 'rtc',
            to: 'ws',
            reason: 'receipt-exhausted'
        });
        fixture.settle(toReceipt(handle.msgId, 'ws'));
        expect(handle.lifecycle().state).toBe('acknowledged');
        expect(handle.lifecycle().evidence.failure).toBeUndefined();
    });

    describe('on the rtc strategy alone, which never falls back', () => {
        it('ends failed when the addressee has no route', async () => {
            const fixture = createPeerFallbackFixture(NO_ROUTE);
            const handle = await fixture.send('rtc');

            const { lifecycle } = await handle.wait();
            expect(lifecycle.state).toBe('failed');
            expect(lifecycle.evidence.failure).toEqual({ kind: 'unroutable', reason: 'no-route' });
            expect(readCarriers(fixture)).toEqual(['rtc']);
        });

        it('ends failed when the RTC receipt runs out: the receipt end is the message end', async () => {
            const fixture = createPeerFallbackFixture(ADMITTED);
            const handle = await fixture.send('rtc');

            fixture.settle(toExhausted(handle.msgId));
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(handle.lifecycle().state).toBe('failed');
            expect(handle.lifecycle().evidence.failure).toMatchObject({
                kind: 'receipt-exhausted',
                cause: 'budget'
            });
            expect(fixture.handedOver).toEqual([]);
            expect(readCarriers(fixture)).toEqual(['rtc']);
        });

        it('keeps the message on RTC through any run of not-ready attempts', async () => {
            const fixture = createPeerFallbackFixture(ADMITTED);
            const handle = await fixture.send('rtc');

            for (let attempt = 0; attempt <= AL_FALLBACK_NOT_READY_ATTEMPTS; attempt += 1) {
                fixture.settle(toNotReady(handle.msgId, `send-${attempt}`));
            }
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(fixture.handedOver).toEqual([]);
            expect(readCarriers(fixture)).toEqual(['rtc']);
            expect(handle.lifecycle().state).not.toBe('failed');
        });

        it('ends expired at its deadline when every attempt settled not-ready, with no WS leg', async () => {
            vi.useFakeTimers({ toFake: ['Date'] });
            onTestFinished(() => {
                vi.useRealTimers();
            });
            const fixture = createPeerFallbackFixture(ADMITTED);
            const handle = await fixture.send('rtc');
            const deadlineMs = fixture.admissions[0].message.id.ts + RTC_DEADLINE_AFTER_SEND_MS;

            for (let attempt = 0; attempt <= AL_FALLBACK_NOT_READY_ATTEMPTS; attempt += 1) {
                fixture.settle(toNotReady(handle.msgId, `send-${attempt}`));
            }
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(handle.lifecycle().expiresAtMs).toBe(deadlineMs);
            vi.setSystemTime(deadlineMs - 1);
            expect(['expired', 'failed']).not.toContain(handle.lifecycle().state);
            vi.setSystemTime(deadlineMs);
            expect(handle.lifecycle()).toMatchObject({ state: 'expired', evidence: { failure: { kind: 'expired' } } });
            expect(fixture.handedOver).toEqual([]);
            expect(readCarriers(fixture)).toEqual(['rtc']);
        });
    });
});

interface PeerAdmission {
    readonly carrier: ALDeliveryCarrier;
    readonly message: ALMessage;
}

interface CarrierDoubles {
    readonly context: ApiMiddleware;
    readonly admissions: readonly PeerAdmission[];
    readonly handedOver: readonly string[];
}

interface PeerFallbackFixture {
    readonly admissions: readonly PeerAdmission[];
    readonly handedOver: readonly string[];
    settle(settlement: ALDeliverySettlement): void;
    /**
     * A typed command to `peerId`, the director unless named, in `audience`, its room unless named; resolves once the
     * send is admitted.
     */
    send(
        strategy: 'ws' | 'rtc' | 'rtc-with-ws-fallback',
        peerId?: string,
        audience?: PeerSendAudience
    ): Promise<RallarMessageHandle>;
}

interface PeerSendAudience {
    readonly roomRef?: GroupRef;
    readonly scope?: 'world' | 'principal';
    readonly principalId?: string;
    readonly topicId?: string;
    readonly nextHopPeerIds?: readonly string[];
    readonly overlayId?: string;
    readonly fanoutLimit?: number;
}

/** The room the page has as its default and current room, if any. */
interface PeerSendPage {
    readonly ambientRoom: GroupRef | undefined;
}

/** The production sender, dispatch, registry and fallback controller over the carrier doubles, on `page`. */
function createPeerFallbackFixture(
    rtcVerdict: ALDeliveryAdmissionVerdict,
    { ambientRoom }: PeerSendPage = IN_ROOM
): PeerFallbackFixture {
    const { context, admissions, handedOver } = createCarrierDoubles(rtcVerdict);
    const deliveries = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        retainTerminalMs: 60_000,
        maxEntries: 512,
        cancel: () => {}
    });
    const feed = new BrowserDeliverySettlements();
    const sessionDeliveries = new BrowserSessionDeliveries(deliveries, {
        deliverySettlements: feed,
        readMiddleware: () => context,
        readRtcCaptureReceipt: () => undefined
    }, () => context.session);
    sessionDeliveries.beginSession(context.session);
    const epoch = feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const sender = new BrowserRallarMessageSender({
        edgeOrderStreams: new EdgeOrderSendStreams({
            newStreamId: () => crypto.randomUUID(),
            maxStreams: 256,
            acknowledgedSettleMs: 500
        }),
        sessionDeliveries,
        creation: {
            createUnicast: newALUnicastMessage,
            createMulticast: newALMulticastMessage,
            createBroadcast: newALBroadcastMessage,
            createPrincipalBroadcast: newALPrincipalBroadcastMessage,
            newResourceId: crypto.randomUUID.bind(crypto)
        },
        deliveries,
        dispatch: new BrowserRallarMessageDispatch({
            deliveries,
            sessionDeliveries,
            publicationStages: new BrowserPublicationStages(),
            readRoomSessions: () => [],
            readPublicationPermissions: () => undefined
        }),
        inputValidator: new BrowserMessageInputValidator({ readMaxPayloadBytes: () => 64 * 1024 }),
        connect: async () => context,
        requireSession: () => context.session,
        resolveDefaultRoom: () => ambientRoom,
        resolveCurrentRoomRef: () => ambientRoom,
        toRoomId: (room) => typeof room === 'string' ? room : room?.groupId,
        resolveRoomRef: (room) => room === undefined ? undefined : ROOM_REF,
        resolveRoomSendFence: (_room, explicit) => ({ minSnapshotVersion: explicit, rosterVersion: undefined })
    });
    return {
        admissions,
        handedOver,
        settle: (settlement) => epoch.settlements[settlement.carrier](settlement),
        send: async (strategy, peerId = DIRECTOR, audience = { roomRef: ROOM_REF }) => {
            const handle = await sender.sendTyped({
                ...INTENT,
                ...audience,
                peerId,
                strategy
            }, COMMAND_CHANNEL);
            await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
            return handle;
        }
    };
}

/** RTC answers with `rtcVerdict` and returns the envelope with the deadline it selected; WS admits what it is handed. */
function createCarrierDoubles(rtcVerdict: ALDeliveryAdmissionVerdict): CarrierDoubles {
    const admissions: PeerAdmission[] = [];
    const handedOver: string[] = [];
    const admit = async (
        carrier: ALDeliveryCarrier,
        message: ALMessage
    ): Promise<ALOutboundEnqueueResult> => {
        const admitted = carrier === 'rtc'
            ? {
                ...message,
                constraints: { ...message.constraints, expiresAtMs: message.id.ts + RTC_DEADLINE_AFTER_SEND_MS }
            }
            : message;
        admissions.push({ carrier, message: admitted });
        return {
            verdict: carrier === 'rtc' ? rtcVerdict : ADMITTED,
            message: admitted,
            entries: [],
            trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(admitted)
        };
    };
    const context = createDefaultApiMiddlewareTestDouble({
        middleware: {
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: (message) => admit('rtc', message),
                handOverOutbox: async (msgId) => {
                    handedOver.push(msgId);
                }
            },
            webSocketQueueBox: { enqueueOutboxIfAbsent: (message) => admit('ws', message) }
        }
    });
    return { context, admissions, handedOver };
}

function readCarriers(fixture: PeerFallbackFixture): readonly ALDeliveryCarrier[] {
    return fixture.admissions.map((admission) => admission.carrier);
}

/** The WS admission settles in a later microtask than its carrier call; one task turn lands it. */
async function waitForCarriers(
    fixture: PeerFallbackFixture,
    carriers: readonly ALDeliveryCarrier[]
): Promise<void> {
    await vi.waitFor(() => expect(readCarriers(fixture)).toEqual(carriers));
    await new Promise((resolve) => setTimeout(resolve, 0));
}

function toNotReady(msgId: string, attemptId: string): ALDeliverySettlement {
    return {
        kind: 'attempt-settled',
        msgId,
        carrier: 'rtc',
        atMs: Date.now(),
        attemptId,
        outcome: 'not-ready',
        submissionAttempted: false,
        detail: 'RTC relay edge is not permitted by current server room topology',
        willRetry: true,
        traceId: 'trace-browser-rtc-peer-send'
    };
}

function toExhausted(msgId: string): ALDeliverySettlement {
    return {
        kind: 'receipt-exhausted',
        msgId,
        carrier: 'rtc',
        atMs: Date.now(),
        mode: 'receiver',
        confirmedPeerIds: [],
        refusedPeerIds: [],
        unconfirmedPeerIds: [DIRECTOR],
        outsideAudiencePeerIds: [],
        detail: 'The receipt ran out of retries after 3 of 3.',
        cause: 'budget',
        traceId: 'trace-browser-rtc-peer-send'
    };
}

function toReceipt(msgId: string, carrier: ALDeliveryCarrier, recipient = DIRECTOR): ALDeliverySettlement {
    return {
        kind: 'acknowledgement',
        msgId,
        carrier,
        atMs: Date.now(),
        mode: 'receiver',
        confirmedHopPeerIds: [],
        unconfirmedHopPeerIds: [],
        expectedRecipientPeerIds: [recipient],
        confirmedRecipientPeerIds: [recipient],
        unconfirmedRecipientPeerIds: [],
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: [],
        complete: true,
        traceId: 'trace-browser-rtc-peer-send'
    };
}

/** Every message either carrier of the fixture is handed, in order: a refused send must leave it empty. */
function captureCarrierAdmissions(
    fixture: ReturnType<typeof createBrowserMessageSenderFixture>
): readonly PeerAdmission[] {
    const admitted: PeerAdmission[] = [];
    const capture = (carrier: ALDeliveryCarrier) => async (message: ALMessage): Promise<ALOutboundEnqueueResult> => {
        admitted.push({ carrier, message });
        return {
            verdict: ADMITTED,
            message,
            entries: [],
            trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
        };
    };
    fixture.middleware.middleware.rtcRxStreamer.enqueueOutboxIfAbsent = capture('rtc');
    fixture.middleware.middleware.webSocketQueueBox.enqueueOutboxIfAbsent = capture('ws');
    return admitted;
}
