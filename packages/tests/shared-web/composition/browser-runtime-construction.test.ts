import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import * as authApi from '@shared-web/browser/auth/session-http-api.ts';
import {
    createBrowserRuntimeFoundation,
    createDefaultBrowserRuntimeFoundation
} from '@shared-web/browser/composition/browser-runtime-composition.ts';
import type { ALQosInputProvider } from '@shared/al-contracts/al-policy.ts';
import {
    AL_PUBLICATION_STAGE_LIMITS,
    type ALPublicationStageLimits
} from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import type { ALDeliverySettlementSink } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { resolveALDeliveryReceiptAlgo } from '@shared/alm/delivery/resolve-al-delivery-receipt-algo.ts';
import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    type ALOrderedTrackRateLimits
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    AL_VOLATILE_SESSION_LIMITS,
    type ALVolatileSessionLimits
} from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';

import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import { createPagePublicationKeyStore, InMemoryDurablePublicationKeyStore } from '../../shared/signature/publication-key-store-fixtures.ts';
import { createDefaultBrowserServerClockFixture } from '../connection/browser-server-clock-fixture.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { endPageTabSession } from '../session/end-page-tab-session.ts';

const rtcCaptureReceipt = await vi.hoisted(async () => (await import('../rtc/browser-rtc-capture-fixture.ts')).createBrowserRtcCaptureReceiptFixture());

type MiddlewareModule = typeof import('@shared-web/browser/connection/initialise-browser-middleware.ts');
type AuthModule = typeof import('@shared/api/auth.ts');

const runtime = await vi.hoisted(async () => {
    const { createDefaultApiMiddlewareTestDouble } = await import(
        '../api-middleware-test-double.ts'
    );
    const middleware = createDefaultApiMiddlewareTestDouble();

    return {
        middleware,
        initialiseMiddleware: vi.fn<MiddlewareModule['initialiseMiddleware']>(),
        readSession: vi.fn<AuthModule['readSession']>()
    };
});

const { createInitialiseMiddlewareDouble } = await vi.hoisted(async () => await import('../connection/create-initialise-middleware-double.ts'));
vi.mock(
    import('@shared-web/browser/connection/initialise-browser-middleware.ts'),
    async (importOriginal): Promise<MiddlewareModule> => ({
        ...await importOriginal(),
        initialiseMiddleware: createInitialiseMiddlewareDouble(runtime.initialiseMiddleware)
    })
);

vi.mock(import('@shared/api/auth.ts'), async (importOriginal): Promise<AuthModule> => ({
    ...await importOriginal(),
    clearSession: vi.fn(),
    isLoggedIn: () => true,
    readSession: runtime.readSession,
    writeSession: vi.fn()
}));

installFakeBroadcastChannelPerTest();

describe('browser runtime construction', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        configureTestCacheRepositories();
        runtime.initialiseMiddleware.mockImplementation(async () => ({
            middleware: runtime.middleware.middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        }));
        runtime.readSession.mockReturnValue(runtime.middleware.session);
    });

    afterEach(async () => {
        const { browserTransportRuntime } = await import('@shared-web/browser/connection/browser-transport-runtime.ts');
        browserTransportRuntime?.shutdown();
        await endPageTabSession();
    });

    it('keeps browser runtime state isolated per completed facade foundation', () => {
        const foundation = createDefaultBrowserRuntimeFoundation();

        expect(foundation.connectionRuntime.readMiddleware()).toBeUndefined();
    });

    it('composes the foundation from the platform inputs it is given, not from the page', () => {
        const publicationKeyStore = createPagePublicationKeyStore();

        const foundation = createBrowserRuntimeFoundation({ subtle: undefined, publicationKeyStore });

        expect(globalThis.crypto.subtle).toBeDefined();
        expect(foundation.subtle).toBeUndefined();
        expect(foundation.publicationKeyStore).toBe(publicationKeyStore);
    });

    it('gives the default foundation the page\'s WebCrypto', () => {
        expect(createDefaultBrowserRuntimeFoundation().subtle).toBe(globalThis.crypto.subtle);
    });

    it('connects the participant core with the foundation, key store and session QoS inputs it is given, reading no session while composing', async () => {
        const { createBrowserParticipantCore } = await import('@shared-web/browser/composition/create-browser-participant-core.ts');
        const { browserDeliveryComposition } = await import('@shared-web/browser/composition/browser-delivery-composition.ts');
        const durable = new InMemoryDurablePublicationKeyStore();
        const publicationKeyStore = createPagePublicationKeyStore({ durable });
        const foundation = createBrowserRuntimeFoundation({ subtle: globalThis.crypto.subtle, publicationKeyStore });
        const qosProvider: ALQosInputProvider = {};
        const volatileLimits: ALVolatileSessionLimits = { ...AL_VOLATILE_SESSION_LIMITS, maxAdmissions: 3 };
        const stageLimits: ALPublicationStageLimits = { ...AL_PUBLICATION_STAGE_LIMITS, maxStagedValues: 2 };
        const trackRateLimits: ALOrderedTrackRateLimits = { sendsPerSecond: 1, burst: 1 };
        let composed = false;
        const recorded: [ALQosInputProvider, ALVolatileSessionLimits, ALPublicationStageLimits, ALOrderedTrackRateLimits, string][] = [];
        runtime.readSession.mockImplementation(() => {
            if (!composed) {
                throw new Error('The session was read before the participant core was composed.');
            }
            return runtime.middleware.session;
        });
        runtime.initialiseMiddleware.mockImplementation(async (_session, _topic, options) => {
            const publicationCrypto = await options.publicationCrypto;
            recorded.push([
                options.qosProvider,
                options.readVolatileSessionLimits(),
                options.readPublicationStageLimits(),
                options.readOrderedTrackRateLimits(),
                publicationCrypto.kind === 'available' ? publicationCrypto.keyPair.keyId : publicationCrypto.kind
            ]);
            return { middleware: runtime.middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] };
        });

        const core = createBrowserParticipantCore({
            foundation,
            delivery: browserDeliveryComposition,
            qosProvider,
            readVolatileSessionLimits: () => volatileLimits,
            readPublicationStageLimits: () => stageLimits,
            readOrderedTrackRateLimits: () => trackRateLimits
        });
        composed = true;
        await core.session.session.connect();

        expect(foundation.connectionRuntime.readMiddleware()?.middleware).toBe(runtime.middleware.middleware);
        expect(recorded).toHaveLength(1);
        expect(recorded[0][0]).toBe(qosProvider);
        expect(recorded[0][1]).toBe(volatileLimits);
        expect(recorded[0][2]).toBe(stageLimits);
        expect(recorded[0][3]).toBe(trackRateLimits);
        expect(recorded[0][4]).toBe(durable.pairs.get(runtime.middleware.session.sessionId)?.keyId);
        const health = runtime.middleware.middleware.webSocketQueueBox.readHealth();
        expect(core.realtime.wsController.facade.status()).toMatchObject({
            connectState: foundation.connectionRuntime.readConnectState(),
            url: health.url,
            maxReconnectAttempts: health.maxReconnectAttempts
        });
        await core.session.session.disconnect();
    });

    it('hands the black-box session a volatile-limits read port that the connect sets before it initialises (C11)', async () => {
        const { createBlackBoxBrowserRallarRuntimeDependency } = await import(
            '@shared-test/black-box-runner/browser/rallar-browser-runtime/browser-rallar-runtime-composition.ts'
        );
        const { BlackBoxRallarVolatileLimits } = await import(
            '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-volatile-limits.ts'
        );
        const volatileLimits = new BlackBoxRallarVolatileLimits();
        const read: ALVolatileSessionLimits[] = [];
        const qosProviders: ALQosInputProvider[] = [];
        runtime.initialiseMiddleware.mockImplementation(async (_session, _topic, options) => {
            read.push(options.readVolatileSessionLimits());
            qosProviders.push(options.qosProvider);
            return { middleware: runtime.middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] };
        });
        const { BlackBoxRallarPublicationLimits } = await import(
            '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-publication-limits.ts'
        );
        const blackBox = createBlackBoxBrowserRallarRuntimeDependency({
            readVolatileSessionLimits: volatileLimits.get,
            readPublicationStageLimits: new BlackBoxRallarPublicationLimits().get,
            readOrderedTrackRateLimits: () => AL_ORDERED_TRACK_RATE_LIMITS
        });
        const config = { connection: 'sender', rallar: { apiBaseUrl: 'https://api.example.test' } };

        volatileLimits.set({
            ...config,
            rallar: { ...config.rallar, almVolatileLimits: { ...AL_VOLATILE_SESSION_LIMITS, maxAdmissions: 3, maxBytes: 4_096 } }
        });
        await blackBox.connect();
        await blackBox.disconnect();
        volatileLimits.set(config);
        await blackBox.connect();
        await blackBox.disconnect();

        expect(read).toEqual([
            { ...AL_VOLATILE_SESSION_LIMITS, maxAdmissions: 3, maxBytes: 4_096 },
            AL_VOLATILE_SESSION_LIMITS
        ]);
        expect(qosProviders).toEqual([{}, {}]);
    });

    it('hands the black-box session a publication-limits read port that the connect sets before it initialises', async () => {
        const { createBlackBoxBrowserRallarRuntimeDependency } = await import(
            '@shared-test/black-box-runner/browser/rallar-browser-runtime/browser-rallar-runtime-composition.ts'
        );
        const { BlackBoxRallarVolatileLimits } = await import(
            '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-volatile-limits.ts'
        );
        const { BlackBoxRallarPublicationLimits } = await import(
            '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-publication-limits.ts'
        );
        const publicationLimits = new BlackBoxRallarPublicationLimits();
        const read: ALPublicationStageLimits[] = [];
        runtime.initialiseMiddleware.mockImplementation(async (_session, _topic, options) => {
            read.push(options.readPublicationStageLimits());
            return { middleware: runtime.middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] };
        });
        const blackBox = createBlackBoxBrowserRallarRuntimeDependency({
            readVolatileSessionLimits: new BlackBoxRallarVolatileLimits().get,
            readPublicationStageLimits: publicationLimits.get,
            readOrderedTrackRateLimits: () => AL_ORDERED_TRACK_RATE_LIMITS
        });
        const config = { connection: 'sender', rallar: { apiBaseUrl: 'https://api.example.test' } };
        const lowered = { ...AL_PUBLICATION_STAGE_LIMITS, maxStagedValues: 2 };

        publicationLimits.set({ ...config, rallar: { ...config.rallar, almPublicationLimits: lowered } });
        await blackBox.connect();
        await blackBox.disconnect();
        publicationLimits.set(config);
        await blackBox.connect();
        await blackBox.disconnect();

        expect(read).toEqual([lowered, AL_PUBLICATION_STAGE_LIMITS]);
    });

    it('hands the black-box session an ordered-track-rate read port that the connect sets before it initialises', async () => {
        const { createBlackBoxBrowserRallarRuntimeDependency } = await import(
            '@shared-test/black-box-runner/browser/rallar-browser-runtime/browser-rallar-runtime-composition.ts'
        );
        const { BlackBoxRallarVolatileLimits } = await import(
            '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-volatile-limits.ts'
        );
        const { BlackBoxRallarPublicationLimits } = await import(
            '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-publication-limits.ts'
        );
        const { BlackBoxRallarOrderedTrackRate } = await import(
            '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-ordered-track-rate.ts'
        );
        const orderedTrackRate = new BlackBoxRallarOrderedTrackRate();
        const read: ALOrderedTrackRateLimits[] = [];
        runtime.initialiseMiddleware.mockImplementation(async (_session, _topic, options) => {
            read.push(options.readOrderedTrackRateLimits());
            return { middleware: runtime.middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] };
        });
        const blackBox = createBlackBoxBrowserRallarRuntimeDependency({
            readVolatileSessionLimits: new BlackBoxRallarVolatileLimits().get,
            readPublicationStageLimits: new BlackBoxRallarPublicationLimits().get,
            readOrderedTrackRateLimits: orderedTrackRate.get
        });
        const config = { connection: 'sender', rallar: { apiBaseUrl: 'https://api.example.test' } };
        const raised = { sendsPerSecond: 1_000, burst: 1_000 };

        orderedTrackRate.set({ ...config, rallar: { ...config.rallar, almOrderedTrackRate: raised } });
        await blackBox.connect();
        await blackBox.disconnect();
        orderedTrackRate.set(config);
        await blackBox.connect();
        await blackBox.disconnect();

        expect(read).toEqual([raised, AL_ORDERED_TRACK_RATE_LIMITS]);
    });

    it('hands the product session the shipped limits and no application QoS from its composition root', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/composition/create-rallar-facade.ts');
        const recorded: [ALVolatileSessionLimits, ALPublicationStageLimits, ALOrderedTrackRateLimits, ALQosInputProvider][] = [];
        runtime.initialiseMiddleware.mockImplementation(async (_session, _topic, options) => {
            recorded.push([
                options.readVolatileSessionLimits(),
                options.readPublicationStageLimits(),
                options.readOrderedTrackRateLimits(),
                options.qosProvider
            ]);
            return { middleware: runtime.middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] };
        });
        const facade = createRallarFacade();

        await facade.connect();
        await facade.disconnect();

        expect(recorded[0][0]).toBe(AL_VOLATILE_SESSION_LIMITS);
        expect(recorded[0][1]).toBe(AL_PUBLICATION_STAGE_LIMITS);
        expect(recorded[0][2]).toBe(AL_ORDERED_TRACK_RATE_LIMITS);
        expect(recorded[0][3]).toEqual({});
    });

    it('shares one bounded session observation owner across facades', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const sinks: ALDeliverySettlementSink[] = [];
        runtime.initialiseMiddleware.mockImplementation(async (_session, _topic, options) => {
            sinks.push(options.deliverySettlements.ws);
            return { middleware: runtime.middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] };
        });
        const first = createRallarFacade();
        const second = createRallarFacade();
        const firstHandle = await first.messages.ws.send({ scope: 'world', typeId: 'app.ready', payload: true, ack: 'receiver' });
        const secondHandle = await second.messages.ws.send({ scope: 'world', typeId: 'app.ready', payload: true, ack: 'receiver' });
        expect(runtime.initialiseMiddleware).toHaveBeenCalledTimes(1);
        sinks[0]({
            kind: 'acknowledgement',
            msgId: secondHandle.msgId,
            carrier: 'ws',
            atMs: Date.now(),
            mode: 'hop',
            confirmedHopPeerIds: ['second-hop'],
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: ['second-hop'],
            confirmedRecipientPeerIds: ['second-hop'],
            unconfirmedRecipientPeerIds: [],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            complete: true,
            traceId: 'trace-browser-runtime-construction'
        });
        expect(secondHandle.lifecycle().state).toBe('acknowledged');
        sinks[0]({
            kind: 'acknowledgement',
            msgId: firstHandle.msgId,
            carrier: 'ws',
            atMs: Date.now(),
            mode: 'hop',
            confirmedHopPeerIds: ['first-hop'],
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: ['first-hop'],
            confirmedRecipientPeerIds: ['first-hop'],
            unconfirmedRecipientPeerIds: [],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            complete: true,
            traceId: 'trace-browser-runtime-construction'
        });
        expect(firstHandle.lifecycle().state).toBe('acknowledged');
        await first.disconnect();
        await second.disconnect();
    });

    it('retains a disconnected facade waiter when a sibling completes its durable work', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const first = createRallarFacade();
        const second = createRallarFacade();
        const handle = await first.messages.ws.send({
            scope: 'world',
            typeId: 'app.ready',
            payload: true,
            ack: 'receiver'
        });
        await handle.wait({ until: ['queued'] });
        const completion = handle.wait({ until: ['acknowledged'] });
        await first.disconnect();
        runtime.initialiseMiddleware.mockImplementation(async (_session, _topic, options) => {
            options.deliverySettlements.ws({
                kind: 'acknowledgement',
                msgId: handle.msgId,
                carrier: 'ws',
                atMs: Date.now(),
                mode: 'hop',
                confirmedHopPeerIds: ['sibling-hop'],
                unconfirmedHopPeerIds: [],
                expectedRecipientPeerIds: ['sibling-hop'],
                confirmedRecipientPeerIds: ['sibling-hop'],
                unconfirmedRecipientPeerIds: [],
                refusedRecipientPeerIds: [],
                outsideAudienceRecipientPeerIds: [],
                complete: true,
                traceId: 'trace-browser-runtime-construction'
            });
            return { middleware: runtime.middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] };
        });
        await second.connect();
        expect(handle.lifecycle().state).toBe('acknowledged');
        expect((await completion).lifecycle.evidence.confirmedHopPeerIds).toEqual(['sibling-hop']);
        await first.connect();
        expect(handle.lifecycle().evidence.confirmedHopPeerIds).toEqual(['sibling-hop']);
        await first.disconnect();
        await second.disconnect();
    });

    it.each(['logout', 'replacement'] as const)(
        'invalidates a sibling queued handle immediately on session %s',
        async (termination) => {
            const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
            const first = createRallarFacade();
            const second = createRallarFacade();
            await first.connect();
            const handle = await second.messages.ws.send({
                scope: 'world',
                typeId: 'app.ready',
                payload: true,
                ack: 'receiver'
            });
            await handle.wait({ until: ['queued'] });
            const completion = handle.wait();
            if (termination === 'logout') {
                vi.spyOn(authApi, 'logoutFromApi').mockResolvedValue({ loggedOut: true });
                await first.auth.logout();
            }
            else {
                runtime.readSession.mockReturnValue({ ...runtime.middleware.session, sessionId: 'replacement-session' });
                await first.connect();
            }
            expect(handle.lifecycle().state).toBe('unobservable');
            expect((await completion).lifecycle.state).toBe('unobservable');
            await first.disconnect();
            await second.disconnect();
        }
    );

    it('opens carrier observation before reconnect initialization and fences detached sinks', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const facade = createRallarFacade();
        let oldSink: ALDeliverySettlementSink | undefined;
        runtime.initialiseMiddleware.mockImplementation(async (_session, _topic, options) => {
            oldSink = options.deliverySettlements.ws;
            return { middleware: runtime.middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] };
        });
        const handle = await facade.messages.ws.send({ scope: 'world', typeId: 'app.ready', payload: true, ack: 'receiver' });
        await handle.wait({ until: ['queued'] });
        await facade.disconnect();
        oldSink?.({
            kind: 'acknowledgement',
            msgId: handle.msgId,
            carrier: 'ws',
            atMs: Date.now(),
            mode: 'hop',
            confirmedHopPeerIds: ['stale'],
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: ['stale'],
            confirmedRecipientPeerIds: ['stale'],
            unconfirmedRecipientPeerIds: [],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            complete: true,
            traceId: 'trace-browser-runtime-construction'
        });
        expect(handle.lifecycle().state).toBe('queued');
        runtime.initialiseMiddleware.mockImplementation(async (_session, _topic, options) => {
            options.deliverySettlements.ws({
                kind: 'acknowledgement',
                msgId: handle.msgId,
                carrier: 'ws',
                atMs: Date.now(),
                mode: 'hop',
                confirmedHopPeerIds: ['current'],
                unconfirmedHopPeerIds: [],
                expectedRecipientPeerIds: ['current'],
                confirmedRecipientPeerIds: ['current'],
                unconfirmedRecipientPeerIds: [],
                refusedRecipientPeerIds: [],
                outsideAudienceRecipientPeerIds: [],
                complete: true,
                traceId: 'trace-browser-runtime-construction'
            });
            expect(handle.lifecycle().state).toBe('acknowledged');
            return { middleware: runtime.middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] };
        });
        await facade.connect();
        expect(handle.lifecycle().evidence.confirmedHopPeerIds).toEqual(['current']);
        await facade.disconnect();
    });

    it('fences another facade\'s pending admission while retaining its next-epoch observation', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const first = createRallarFacade();
        const second = createRallarFacade();
        await first.connect();
        const admission = Promise.withResolvers<ALOutboundEnqueueResult>();
        let result: ALOutboundEnqueueResult | undefined;
        const originalEnqueue = runtime.middleware.middleware.webSocketQueueBox.enqueueOutboxIfAbsent;
        runtime.middleware.middleware.webSocketQueueBox.enqueueOutboxIfAbsent = async (message) => {
            result = {
                verdict: { kind: 'admitted', durable: true, queuedAttempts: 1 },
                message,
                entries: [],
                trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
            };
            return admission.promise;
        };
        const handle = await second.messages.ws.send({ scope: 'world', typeId: 'app.ready', payload: true });
        await first.disconnect();
        if (!result) {
            throw new Error('Expected pending carrier admission');
        }
        admission.resolve(result);
        await admission.promise;
        await Promise.resolve();
        expect(handle.lifecycle().state).toBe('submitted');
        runtime.middleware.middleware.webSocketQueueBox.enqueueOutboxIfAbsent = originalEnqueue;
        runtime.initialiseMiddleware.mockImplementation(async (_session, _topic, options) => {
            options.deliverySettlements.ws({
                kind: 'acknowledgement',
                msgId: handle.msgId,
                carrier: 'ws',
                atMs: Date.now(),
                mode: 'hop',
                confirmedHopPeerIds: ['current'],
                unconfirmedHopPeerIds: [],
                expectedRecipientPeerIds: ['current'],
                confirmedRecipientPeerIds: ['current'],
                unconfirmedRecipientPeerIds: [],
                refusedRecipientPeerIds: [],
                outsideAudienceRecipientPeerIds: [],
                complete: true,
                traceId: 'trace-browser-runtime-construction'
            });
            return { middleware: runtime.middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] };
        });
        await first.connect();
        expect(handle.lifecycle().state).toBe('acknowledged');
        await first.disconnect();
        await second.disconnect();
    });

    it('fences failed initialization and registers again before retry initialization', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const facade = createRallarFacade();
        const handle = await facade.messages.ws.send({ scope: 'world', typeId: 'app.ready', payload: true, ack: 'receiver' });
        await handle.wait({ until: ['queued'] });
        await facade.disconnect();
        let failedSink: ALDeliverySettlementSink | undefined;
        runtime.initialiseMiddleware.mockImplementation(async (_session, _topic, options) => {
            failedSink = options.deliverySettlements.ws;
            throw new Error('connect failed');
        });
        await expect(facade.connect()).rejects.toThrow('connect failed');
        failedSink?.({
            kind: 'acknowledgement',
            msgId: handle.msgId,
            carrier: 'ws',
            atMs: Date.now(),
            mode: 'hop',
            confirmedHopPeerIds: ['failed'],
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: ['failed'],
            confirmedRecipientPeerIds: ['failed'],
            unconfirmedRecipientPeerIds: [],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            complete: true,
            traceId: 'trace-browser-runtime-construction'
        });
        expect(handle.lifecycle().state).toBe('queued');
        runtime.initialiseMiddleware.mockImplementation(async (_session, _topic, options) => {
            options.deliverySettlements.ws({
                kind: 'acknowledgement',
                msgId: handle.msgId,
                carrier: 'ws',
                atMs: Date.now(),
                mode: 'hop',
                confirmedHopPeerIds: ['retry'],
                unconfirmedHopPeerIds: [],
                expectedRecipientPeerIds: ['retry'],
                confirmedRecipientPeerIds: ['retry'],
                unconfirmedRecipientPeerIds: [],
                refusedRecipientPeerIds: [],
                outsideAudienceRecipientPeerIds: [],
                complete: true,
                traceId: 'trace-browser-runtime-construction'
            });
            return { middleware: runtime.middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] };
        });
        await facade.connect();
        expect(handle.lifecycle().evidence.confirmedHopPeerIds).toEqual(['retry']);
        await facade.disconnect();
    });

    it('releases observations when connect discovers a replacement auth session', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const facade = createRallarFacade();
        const handle = await facade.messages.ws.send({ scope: 'world', typeId: 'app.ready', payload: true, ack: 'receiver' });
        await handle.wait({ until: ['queued'] });
        runtime.readSession.mockReturnValue({ ...runtime.middleware.session, sessionId: 'replacement-session' });
        await facade.connect();
        expect(handle.lifecycle().state).toBe('unobservable');
        await facade.disconnect();
    });

    it('cancels both carrier owners and releases pending observations when the session ends', async () => {
        const cancellations: string[] = [];
        runtime.middleware.middleware.rtcRxStreamer.cancelOutbox = (msgId) => {
            cancellations.push(`rtc:${msgId}`);
            return 'cancelled';
        };
        runtime.middleware.middleware.webSocketQueueBox.cancelOutbox = (msgId) => {
            cancellations.push(`ws:${msgId}`);
            return 'cancelled';
        };
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const facade = createRallarFacade();
        const cancelled = await facade.messages.ws.send({ scope: 'world', typeId: 'app.ready', payload: true });
        cancelled.cancel();
        expect(cancelled.lifecycle().state).toBe('cancelled');
        expect(cancellations.sort()).toEqual([`rtc:${cancelled.msgId}`, `ws:${cancelled.msgId}`]);
        const pending = await facade.messages.ws.send({ scope: 'world', typeId: 'app.ready', payload: true });
        vi.spyOn(authApi, 'logoutFromApi').mockResolvedValue({ loggedOut: true });
        await facade.auth.logout();
        expect((await pending.wait()).lifecycle.state).toBe('unobservable');
    });

    it('completes facade creation before later setup and connect use the composed ports', async () => {
        let facadeConstructionCompleted = false;
        runtime.readSession.mockImplementation(() => {
            if (!facadeConstructionCompleted) {
                throw new Error('Session dependency was used before facade construction completed.');
            }
            return runtime.middleware.session;
        });
        runtime.initialiseMiddleware.mockImplementation(async () => {
            if (!facadeConstructionCompleted) {
                throw new Error('Transport dependency was used before facade construction completed.');
            }
            return { middleware: runtime.middleware.middleware, rtcCaptureReceipt, serverClock: createDefaultBrowserServerClockFixture(), checkpoints: [] };
        });
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const facade = createRallarFacade();
        facadeConstructionCompleted = true;

        await facade.setup({
            apiBaseUrl: 'https://api.example.test',
            applicationId: 'construction-test',
            start: {
                restoreSession: false,
                connect: false,
                refreshRooms: false,
                refreshPeople: false
            }
        });
        await facade.connect();

        expect(facade.status()).toBe('connected');
        expect(facade.isConnected()).toBe(true);
        await facade.disconnect();
    });
});
