import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { configureBrowserALRuntimeStores } from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import { createDefaultBrowserSessionQosInputs } from '@shared-web/browser/composition/browser-session-composition.ts';
import {
    BrowserTransportRuntime,
    type BrowserTransportInitOptions
} from '@shared-web/browser/connection/browser-transport-runtime.ts';
import {
    createBrowserTransportInput,
    type BrowserConnectedMiddleware,
    type BrowserTransportDependencies
} from '@shared-web/browser/connection/initialise-browser-middleware.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    type ALOrderedTrackRateLimits
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';

import { BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import { NO_DECLARATIONS } from '../../shared/api/ws-topic-policy/ws-topic-policy-messages.ts';
import { KEYLESS_PUBLICATION_VERIFIER } from '../../shared/multicast/rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from '../../shared/multicast/rtc-topic-subscription-reader-fixtures.ts';
import { UNAVAILABLE_PUBLICATION_CRYPTO } from '../../shared/signature/publication-crypto-fixtures.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { QUIET_PAGE_RELOAD } from '../page-reload/page-reload-fixtures.ts';
import { createDefaultBrowserServerClockFixture } from './browser-server-clock-fixture.ts';

const rtcCaptureReceipt = await vi.hoisted(async () => (await import('../rtc/browser-rtc-capture-fixture.ts')).createBrowserRtcCaptureReceiptFixture());

type MiddlewareModule = typeof import('@shared-web/browser/connection/initialise-browser-middleware.ts');
type AuthModule = typeof import('@shared/api/auth.ts');

const mocks = vi.hoisted(() => ({
    initialiseMiddleware: vi.fn<MiddlewareModule['initialiseMiddleware']>(),
    readSession: vi.fn<AuthModule['readSession']>()
}));

const { createInitialiseMiddlewareDouble } = await vi.hoisted(async () => await import('./create-initialise-middleware-double.ts'));
vi.mock(
    import('@shared-web/browser/connection/initialise-browser-middleware.ts'),
    async (importOriginal): Promise<Partial<MiddlewareModule>> => ({
        ...await importOriginal(),
        initialiseMiddleware: createInitialiseMiddlewareDouble(mocks.initialiseMiddleware)
    })
);

vi.mock(import('@shared/api/auth.ts'), (): Partial<AuthModule> => ({
    readSession: mocks.readSession
}));

const TRANSPORT_DEPENDENCIES: BrowserTransportDependencies = {
    rttCreationNowEpochMs: Date.now,
    nowEpochMs: Date.now,
    workNowEpochMs: Date.now,
    publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
    publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
    wsTopicPolicy: NO_DECLARATIONS
};

describe('the topic policy the page read at its last connect', () => {
    it('is kept through a disconnect and a logout, and replaced at the next connect', async () => {
        const declared: RallarServerWsTopicPolicy = {
            ...NO_DECLARATIONS,
            topics: [{ topicId: 'room.feed', participation: 'granted', fanout: 'outbox', maxPayloadBytes: 1_024 }]
        };
        const first = createDefaultApiMiddlewareTestDouble();
        const second = createDefaultApiMiddlewareTestDouble({ middleware: { wsTopicPolicy: declared } });
        mocks.initialiseMiddleware
            .mockImplementationOnce(async () => toConnectedMiddleware(first))
            .mockImplementationOnce(async () => toConnectedMiddleware(second));
        const transport = new BrowserTransportRuntime({ openSessionChannelPort: () => undefined, pageReload: QUIET_PAGE_RELOAD });
        onTestFinished(() => transport.shutdown());
        expect(transport.readWsTopicPolicy()).toBeUndefined();

        mocks.readSession.mockReturnValue(first.session);
        await transport.init(toInitOptions());
        transport.shutdown();
        mocks.readSession.mockReturnValue(undefined);

        expect(transport.readMiddleware()).toBeUndefined();
        expect(transport.readWsTopicPolicy()).toEqual(NO_DECLARATIONS);

        mocks.readSession.mockReturnValue(second.session);
        await transport.init(toInitOptions());

        expect(transport.readWsTopicPolicy()).toEqual(declared);
    });
});

describe('the ordered room tracks a page holds across its connects', () => {
    const NOW_MS = 1_700_000_000_000;
    const ONE_ROOM_TRACK: ALOrderedTrackRateLimits = { ...AL_ORDERED_TRACK_RATE_LIMITS, roomTracks: 1 };

    /** Each connect builds its ledger as the real connect does, from the options the page hands it. */
    function connectWithRealLedger(): void {
        mocks.initialiseMiddleware.mockImplementation(async (session, _rtcSignalingTopicId, options) => {
            configureBrowserALRuntimeStores(session.sessionId, { scope: defaultStateScope(), diagnosticsPorts: options.diagnosticsPorts });
            const { orderedTrackRate } = createBrowserTransportInput(session, options, TRANSPORT_DEPENDENCIES);
            return toConnectedMiddleware(createDefaultApiMiddlewareTestDouble({ session, middleware: { orderedTrackRate } }));
        });
        mocks.readSession.mockReturnValue(createDefaultApiMiddlewareTestDouble().session);
    }

    /** Offers a room send on its own track, as the facade does before any carrier, and ends the offer. */
    function offerRoomTrack(transport: BrowserTransportRuntime, orderingKey: string) {
        const ledger = transport.requireMiddleware().middleware.orderedTrackRate;
        const msgId = `send-${orderingKey}`;
        const refusal = ledger.beginOffer({
            msgId,
            trackKey: `rate:${orderingKey}`,
            nowMs: NOW_MS,
            roomTrack: { trackKey: `${orderingKey}:a:0`, expiresAtMs: undefined }
        });
        ledger.endOffer(msgId);
        return refusal;
    }

    it('keeps the held count through a reconnect, so a track past the bound across two connects is refused', async () => {
        connectWithRealLedger();
        const transport = new BrowserTransportRuntime({ openSessionChannelPort: () => undefined, pageReload: QUIET_PAGE_RELOAD });
        onTestFinished(() => transport.shutdown());
        await transport.init(toInitOptions());
        expect(offerRoomTrack(transport, 'chat')).toBeUndefined();
        transport.shutdown();

        await transport.init({ ...toInitOptions(), readOrderedTrackRateLimits: () => ONE_ROOM_TRACK });

        const ledger = transport.requireMiddleware().middleware.orderedTrackRate;
        expect(ledger.readReport(NOW_MS)).toEqual({ ...ONE_ROOM_TRACK, roomTracksHeld: 1 });
        expect(offerRoomTrack(transport, 'moves')).toMatchObject({ limit: 'room-tracks', heldTracks: 1 });
    });

    it('starts a fresh page at none held', async () => {
        connectWithRealLedger();
        const earlier = new BrowserTransportRuntime({ openSessionChannelPort: () => undefined, pageReload: QUIET_PAGE_RELOAD });
        onTestFinished(() => earlier.shutdown());
        await earlier.init(toInitOptions());
        expect(offerRoomTrack(earlier, 'chat')).toBeUndefined();
        earlier.shutdown();

        const fresh = new BrowserTransportRuntime({ openSessionChannelPort: () => undefined, pageReload: QUIET_PAGE_RELOAD });
        onTestFinished(() => fresh.shutdown());
        await fresh.init(toInitOptions());

        expect(fresh.requireMiddleware().middleware.orderedTrackRate.readReport(NOW_MS).roomTracksHeld).toBe(0);
    });
});

function toConnectedMiddleware(middleware: ApiMiddleware): BrowserConnectedMiddleware {
    return {
        middleware: middleware.middleware,
        rtcCaptureReceipt,
        checkpoints: [],
        serverClock: createDefaultBrowserServerClockFixture()
    };
}

function toInitOptions(): BrowserTransportInitOptions {
    return {
        rtcCaptureConfiguration: { mode: 'off', origin: 'product-default' },
        ...createDefaultBrowserSessionQosInputs(),
        deliverySettlements: { ws: () => {}, rtc: () => {}, holds: () => false },
        diagnosticsPorts: toRallarDiagnosticsPorts(undefined),
        onResyncRequired: () => {},
        onOrderingSkip: () => {},
        appHandOvers: new BrowserMessageHandOvers(),
        publicationCrypto: Promise.resolve(UNAVAILABLE_PUBLICATION_CRYPTO),
        publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
        topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS
    };
}
