import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { BROWSER_AL_RUNTIME_STORE_NAME, toBrowserALRuntimeDbName } from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import { createDefaultBrowserRuntimeFoundation } from '@shared-web/browser/composition/browser-runtime-composition.ts';
import { createDefaultBrowserSessionQosInputs } from '@shared-web/browser/composition/browser-session-composition.ts';
import { browserTransportRuntime } from '@shared-web/browser/connection/browser-transport-runtime.ts';
import * as connectionHttp from '@shared-web/browser/connection/connection-http-api.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import { BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import type { RallarPageReloadSignal } from '@shared-web/browser/page-reload/rallar-page-reload-facade.ts';
import * as websocketFactory from '@shared-web/browser/websocket/create-browser-web-socket-queue-box.ts';
import { AL_ADMISSION_SCHEMA_ID, openIndexedDbAdmissionDatabase } from '@shared/alm/open-indexed-db-admission-database.ts';
import type { ALStorageEvent, ALStorageEventSink } from '@shared/alm/storage/al-storage-event.ts';
import type { AuthSession, PlatformBuild } from '@shared/api/api-config.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import '../../setup-browser-indexeddb.ts';
import { NO_DECLARATIONS } from '../../shared/api/ws-topic-policy/ws-topic-policy-messages.ts';
import { KEYLESS_PUBLICATION_VERIFIER } from '../../shared/multicast/rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from '../../shared/multicast/rtc-topic-subscription-reader-fixtures.ts';
import { UNAVAILABLE_PUBLICATION_CRYPTO } from '../../shared/signature/publication-crypto-fixtures.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { openAdmissionDatabaseInAnotherDocument } from '../al-runtime/open-admission-database-in-another-document.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';

type AuthModule = typeof import('@shared/api/auth.ts');

const PAGE: PlatformBuild = vi.hoisted(() => ({ id: 'a'.repeat(40), committedAtEpochMs: 1_000 }));
const SERVER: PlatformBuild = { id: 'b'.repeat(40), committedAtEpochMs: 2_000 };
const SESSION: AuthSession = {
    clientId: 'client-1',
    sessionId: 'session-1',
    username: 'user',
    accessToken: 'test',
    expiresAtEpochMs: Date.now() + 60_000
};

// The build the page's HTML states; importing the runtime composes it and reads the build.
vi.mock(import('@shared-web/browser/page-reload/page-build.ts'), async (importOriginal) => ({
    ...await importOriginal(),
    getPageBuild: () => PAGE
}));

vi.mock(import('@shared/api/auth.ts'), async (importOriginal): Promise<AuthModule> => ({
    ...await importOriginal(),
    readSession: () => SESSION
}));

installFakeBroadcastChannelPerTest();

beforeEach(() => {
    // The tab's sessionStorage, which the page reload state needs to remember a signal before it states one.
    const items = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value)
    });
});

describe('the page reload signal of a connect', () => {
    it('reaches the composed facade when the connect\'s server clock states a newer server build', async () => {
        const finished = new Error('The connect read its server clock');
        stubServer(SERVER);
        vi.spyOn(websocketFactory, 'createBrowserWebSocketQueueBox').mockRejectedValue(finished);
        const { pageReload } = createDefaultBrowserRuntimeFoundation();
        const heard: RallarPageReloadSignal[] = [];
        pageReload.onSignal((signal) => {
            heard.push(signal);
        });

        await expect(initConnect()).rejects.toBe(finished);

        const signal = { reason: 'server-build-newer', pageBuild: PAGE, serverBuild: SERVER };
        expect(heard).toEqual([signal]);
        expect(pageReload.state()).toEqual({ stale: signal });
        // The facade is the public port only: a connect, not an app, tells the page the server's build.
        expect('recordServerBuild' in pageReload).toBe(false);
    });

    it('reaches the composed facade when a store of the connect meets the storage another build reclaimed under the page, though the app\'s port throws', async () => {
        const finished = new Error('The connect\'s stores stated their storage');
        const dbName = toBrowserALRuntimeDbName(defaultStateScope());
        // This page opened its ALM database before; a page of another build reclaims it since.
        const input = { dbName, storeName: BROWSER_AL_RUNTIME_STORE_NAME, schemaId: AL_ADMISSION_SCHEMA_ID, onStorageReset: () => {} };
        (await openIndexedDbAdmissionDatabase(input)).close();
        (await openAdmissionDatabaseInAnotherDocument({ ...input, schemaId: 'rallar-alm-newer-build' })).close();
        stubServer(PAGE);
        vi.stubGlobal('WebSocket', TestWebSocket);
        const { pageReload } = createDefaultBrowserRuntimeFoundation();
        const heard: RallarPageReloadSignal[] = [];
        pageReload.onSignal((signal) => {
            heard.push(signal);
        });
        const createQueueBox = websocketFactory.createBrowserWebSocketQueueBox;
        vi.spyOn(websocketFactory, 'createBrowserWebSocketQueueBox').mockImplementation(async (queueBoxInput) => {
            // The connect's own WS client with its stores, over a socket the test opens; the connect ends once heard.
            const connecting = createQueueBox({ ...queueBoxInput, socket: new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort()) });
            await vi.waitFor(() => TestWebSocket.instances.at(-1)!.open());
            await (await connecting).close();
            throw finished;
        });

        const appStorage: ALStorageEvent[] = [];
        // The app's own port throws on the failure: the page's reload state has read it first.
        await expect(initConnect((event) => {
            appStorage.push(event);
            if (event.kind === 'health' && event.lastFailure?.cause === 'superseded') {
                throw new Error('The app\'s storage port failed');
            }
        })).rejects.toBe(finished);

        const signal = { reason: 'storage-reclaimed', pageBuild: PAGE };
        await vi.waitFor(() => expect(heard).toEqual([signal]));
        expect(pageReload.state()).toEqual({ stale: signal });
        // The app's own port still hears the failure, unchanged.
        expect(appStorage).toContainEqual(
            expect.objectContaining({ kind: 'health', status: 'failing', lastFailure: expect.objectContaining({ cause: 'superseded' }) })
        );
    });
});

function stubServer(build: PlatformBuild): void {
    vi.stubGlobal('fetch', async () => Response.json({ serverPeerId: 'server', serverNowEpochMs: Date.now(), build }));
    vi.spyOn(connectionHttp, 'readApiConfig').mockResolvedValue({
        serverPeerId: 'server',
        apiBaseUrl: 'http://test',
        wsBaseUrl: 'ws://test',
        endpoints: { createWs: '/ws' },
        rtcReplacedLayoutOverlapMs: 15_000,
        wsTopicPolicy: NO_DECLARATIONS
    });
    onTestFinished(() => {
        browserTransportRuntime.shutdown('test-finished');
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });
}

async function initConnect(storage?: ALStorageEventSink) {
    return await browserTransportRuntime.init({
        rtcCaptureConfiguration: { mode: 'off', origin: 'product-default' },
        ...createDefaultBrowserSessionQosInputs(),
        deliverySettlements: { ws: () => {}, rtc: () => {}, holds: () => false },
        diagnosticsPorts: toRallarDiagnosticsPorts({ storage }),
        onResyncRequired: () => {},
        onOrderingSkip: () => {},
        appHandOvers: new BrowserMessageHandOvers(),
        publicationCrypto: Promise.resolve(UNAVAILABLE_PUBLICATION_CRYPTO),
        publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
        topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS
    });
}
