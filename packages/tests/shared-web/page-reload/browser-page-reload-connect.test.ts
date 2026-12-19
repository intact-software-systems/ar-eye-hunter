import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { createDefaultBrowserRuntimeFoundation } from '@shared-web/browser/composition/browser-runtime-composition.ts';
import { createDefaultBrowserSessionQosInputs } from '@shared-web/browser/composition/browser-session-composition.ts';
import { browserTransportRuntime } from '@shared-web/browser/connection/browser-transport-runtime.ts';
import * as connectionHttp from '@shared-web/browser/connection/connection-http-api.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import type { RallarPageReloadSignal } from '@shared-web/browser/page-reload/rallar-page-reload-facade.ts';
import * as websocketFactory from '@shared-web/browser/websocket/create-browser-web-socket-queue-box.ts';
import type { AuthSession, PlatformBuild } from '@shared/api/api-config.ts';

import '../../setup-browser-indexeddb.ts';
import { NO_DECLARATIONS } from '../../shared/api/ws-topic-policy/ws-topic-policy-messages.ts';
import { KEYLESS_PUBLICATION_VERIFIER } from '../../shared/multicast/rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from '../../shared/multicast/rtc-topic-subscription-reader-fixtures.ts';
import { UNAVAILABLE_PUBLICATION_CRYPTO } from '../../shared/signature/publication-crypto-fixtures.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';

type AuthModule = typeof import('@shared/api/auth.ts');

const { PAGE } = vi.hoisted(() => {
    const page = { id: 'a'.repeat(40), committedAtEpochMs: 1_000 };
    // The define each app's Vite build bakes in, read once when the page's runtime is composed.
    Object.assign(globalThis, { __RALLAR_PAGE_BUILD__: page });
    return { PAGE: page };
});
const SERVER: PlatformBuild = { id: 'b'.repeat(40), committedAtEpochMs: 2_000 };
const SESSION: AuthSession = {
    clientId: 'client-1',
    sessionId: 'session-1',
    username: 'user',
    accessToken: 'test',
    expiresAtEpochMs: Date.now() + 60_000
};

vi.mock(import('@shared/api/auth.ts'), async (importOriginal): Promise<AuthModule> => ({
    ...await importOriginal(),
    readSession: () => SESSION
}));

installFakeBroadcastChannelPerTest();

describe('the page reload signal of a connect', () => {
    it('reaches the composed facade when the connect\'s server clock states a newer server build', async () => {
        const finished = new Error('The connect read its server clock');
        vi.stubGlobal('fetch', async () => Response.json({ serverPeerId: 'server', serverNowEpochMs: Date.now(), build: SERVER }));
        vi.spyOn(connectionHttp, 'readApiConfig').mockResolvedValue({
            serverPeerId: 'server',
            apiBaseUrl: 'http://test',
            wsBaseUrl: 'ws://test',
            endpoints: { createWs: '/ws' },
            rtcReplacedLayoutOverlapMs: 15_000,
            wsTopicPolicy: NO_DECLARATIONS
        });
        vi.spyOn(websocketFactory, 'createBrowserWebSocketQueueBox').mockRejectedValue(finished);
        onTestFinished(() => {
            browserTransportRuntime.shutdown('test-finished');
            vi.restoreAllMocks();
            vi.unstubAllGlobals();
        });
        const { pageReload } = createDefaultBrowserRuntimeFoundation();
        const heard: RallarPageReloadSignal[] = [];
        pageReload.onSignal((signal) => {
            heard.push(signal);
        });

        await expect(browserTransportRuntime.init({
            rtcCaptureConfiguration: { mode: 'off', origin: 'product-default' },
            ...createDefaultBrowserSessionQosInputs(),
            deliverySettlements: { ws: () => {}, rtc: () => {}, holds: () => false },
            diagnosticsPorts: toRallarDiagnosticsPorts(undefined),
            onResyncRequired: () => {},
            publicationCrypto: Promise.resolve(UNAVAILABLE_PUBLICATION_CRYPTO),
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS
        })).rejects.toBe(finished);

        const signal = { reason: 'server-build-newer', pageBuild: PAGE, serverBuild: SERVER };
        expect(heard).toEqual([signal]);
        expect(pageReload.state()).toEqual({ stale: signal });
        // The facade is the public port only: a connect, not an app, tells the page the server's build.
        expect('recordServerBuild' in pageReload).toBe(false);
    });
});
