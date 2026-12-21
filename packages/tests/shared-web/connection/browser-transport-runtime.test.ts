import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { createDefaultBrowserSessionQosInputs } from '@shared-web/browser/composition/browser-session-composition.ts';
import {
    BrowserTransportRuntime,
    type BrowserTransportInitOptions
} from '@shared-web/browser/connection/browser-transport-runtime.ts';
import type { BrowserConnectedMiddleware } from '@shared-web/browser/connection/initialise-browser-middleware.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';

import { BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import { readSession } from '@shared/api/auth.ts';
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
        const transport = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: mocks.readSession
        });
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

describe('the session a transport connects and refreshes ICE as (D1135)', () => {
    it('is the tab\'s own, read through its input, so a stopped tab connects as no other tab\'s session', async () => {
        mocks.readSession.mockReturnValue(createDefaultApiMiddlewareTestDouble().session);
        const transport = new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: () => undefined
        });
        onTestFinished(() => transport.shutdown());

        await expect(transport.init(toInitOptions())).rejects.toThrow('Cannot init middleware: no auth session.');
        await expect(transport.refreshIceConfig()).rejects.toThrow('Cannot refresh ICE configuration: no auth session.');
        expect(mocks.initialiseMiddleware).not.toHaveBeenCalled();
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
