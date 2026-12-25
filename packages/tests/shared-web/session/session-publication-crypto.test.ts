import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { RallarSessionController } from '@shared-web/browser/session/rallar-session-controller.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { toGroupPresencePublicationKey } from '@shared/api/group-presence/to-group-presence-publication-key.ts';
import type { PublicationKeyStore } from '@shared/signature/publication-key-store.ts';

import { BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import { KEYLESS_PUBLICATION_VERIFIER } from '../../shared/multicast/rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from '../../shared/multicast/rtc-topic-subscription-reader-fixtures.ts';
import { createPagePublicationKeyStore, InMemoryDurablePublicationKeyStore } from '../../shared/signature/publication-key-store-fixtures.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { readAuthSessionContractMocks, resetAuthSessionContractMocks } from './browser-auth-session-contract-fixture.ts';

const mocks = readAuthSessionContractMocks();
installFakeBroadcastChannelPerTest();

beforeEach(async () => {
    await resetAuthSessionContractMocks();
    configureApiClient({ apiBaseUrl: 'https://api.example.test' });
});

describe('the publication key of the session a page is signed into', () => {
    it('gives two pages of one session the one stored public key', async () => {
        const durable = new InMemoryDurablePublicationKeyStore();
        const firstPage = await createSessionController(durable);
        const secondPage = await createSessionController(durable);

        const firstKey = await firstPage.readPublicationKey();

        expect(firstKey).not.toBeNull();
        expect(await secondPage.readPublicationKey()).toStrictEqual(firstKey);
        expect([...durable.pairs.keys()]).toStrictEqual([mocks.ctx.session.sessionId]);
    });

    it('reads the key again when the page signs into another session', async () => {
        const durable = new InMemoryDurablePublicationKeyStore();
        const page = await createSessionController(durable);
        const firstSessionKey = await page.readPublicationKey();

        mocks.readSession.mockReturnValue({ ...mocks.ctx.session, sessionId: 'session-2' });
        const secondSessionKey = await page.readPublicationKey();

        expect(secondSessionKey?.keyId).not.toBe(firstSessionKey?.keyId);
        expect(secondSessionKey?.keyId).toBe(durable.pairs.get('session-2')?.keyId);
        mocks.readSession.mockReturnValue(mocks.ctx.session);
        expect(await page.readPublicationKey()).toStrictEqual(firstSessionKey);
    });

    it('hands each connect the key of the session it connects', async () => {
        const durable = new InMemoryDurablePublicationKeyStore();
        const page = await createSessionController(durable);
        onTestFinished(() => page.disconnect());

        await page.connect();

        const options = mocks.initialiseMiddleware.mock.calls[0]?.[2];
        expect(options?.publicationCrypto).toBeDefined();
        expect(toGroupPresencePublicationKey(await options!.publicationCrypto)).toStrictEqual(
            await page.readPublicationKey()
        );
        expect([...durable.pairs.keys()]).toStrictEqual([mocks.ctx.session.sessionId]);
    });

    it('stops sharing the session\'s pair when the page logs out of it', async () => {
        const store = createPagePublicationKeyStore();
        const stop = vi.spyOn(store, 'stop');
        const page = await createSessionController(new InMemoryDurablePublicationKeyStore(), store);
        await page.readPublicationKey();

        await page.auth.logout();

        expect(stop).toHaveBeenCalledWith(mocks.ctx.session.sessionId);
    });
});

/** A page's session controller over its own runtime foundation and key store, on the browser's one storage. */
async function createSessionController(
    durable: InMemoryDurablePublicationKeyStore,
    publicationKeyStore: PublicationKeyStore = createPagePublicationKeyStore({ durable })
): Promise<RallarSessionController> {
    const { createBrowserRuntimeFoundation } = await import('@shared-web/browser/composition/browser-runtime-composition.ts');
    const { browserDeliveryComposition } = await import('@shared-web/browser/composition/browser-delivery-composition.ts');
    const { BrowserSessionDeliveries } = await import('@shared-web/browser/messages/browser-session-deliveries.ts');
    const { createRallarSessionController } = await import('@shared-web/browser/session/rallar-session-controller.ts');
    const { createDefaultBrowserSessionQosInputs } = await import('@shared-web/browser/composition/browser-session-composition.ts');
    const foundation = createBrowserRuntimeFoundation({ subtle: globalThis.crypto.subtle, publicationKeyStore });
    return createRallarSessionController({
        ...createDefaultBrowserSessionQosInputs(),
        sessionDeliveries: new BrowserSessionDeliveries(
            browserDeliveryComposition.deliveries,
            foundation.transportRuntime,
            mocks.readSession
        ),
        onResyncRequired: () => {},
        onOrderingSkip: () => {},
        appHandOvers: new BrowserMessageHandOvers(),
        subtle: foundation.subtle,
        publicationKeyStore: foundation.publicationKeyStore,
        publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
        topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
        connectionRuntime: foundation.connectionRuntime,
        transportRuntime: foundation.transportRuntime,
        authRuntime: foundation.authRuntime,
        stateRuntime: foundation.runtime,
        lifecycle: foundation.lifecycle,
        emitState: () => {},
        closeDataScopes: async () => {},
        tabSession: foundation.tabSession
    });
}
