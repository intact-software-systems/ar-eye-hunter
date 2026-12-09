import { registerBrowserDeliveryLifecycle } from '@shared-web/browser/composition/browser-lifecycle-composition.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { createRallarLifecycleCoordinator } from '@shared-web/browser/session/rallar-lifecycle-coordinator.ts';
import { describe, expect, it } from 'vitest';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

import { createMessageDelivery } from '../messages/test-message-delivery.ts';

/** A page that resumes no send. */
const NO_RESUMED_SENDS = { watchResumedSends: () => undefined };

describe('registerBrowserDeliveryLifecycle', () => {
    it('watches the sends a reload resumed in each connect it attaches', () => {
        const { registry } = createMessageDelivery('ws', undefined, 'receiver');
        const lifecycle = createRallarLifecycleCoordinator();
        const watched: ApiMiddleware[] = [];
        registerBrowserDeliveryLifecycle({
            lifecycle,
            deliveries: registry,
            resumedSends: { watchResumedSends: (context) => watched.push(context) }
        });
        const context = createDefaultApiMiddlewareTestDouble();

        lifecycle.attach(context);

        expect(watched).toEqual([context]);
        registry.releaseAll();
    });

    it('ends every open handle as unobservable when another page of the session replaced the connect', async () => {
        const { handle, registry } = createMessageDelivery('ws', undefined, 'receiver');
        const lifecycle = createRallarLifecycleCoordinator();
        registerBrowserDeliveryLifecycle({ lifecycle, deliveries: registry, resumedSends: NO_RESUMED_SENDS });
        const pending = handle.wait();

        lifecycle.disconnected({ kind: 'connection-replaced' });

        expect(handle.lifecycle().state).toBe('unobservable');
        expect((await pending).lifecycle.state).toBe('unobservable');
    });

    it.each([
        { end: { kind: 'disconnect' } as const },
        { end: { kind: 'server-clock-ended', reason: 'The server clock observation expired.' } as const }
    ])('leaves an open handle as it is when the connect ended as $end.kind', ({ end }) => {
        const { handle, registry } = createMessageDelivery('ws', undefined, 'receiver');
        const lifecycle = createRallarLifecycleCoordinator();
        registerBrowserDeliveryLifecycle({ lifecycle, deliveries: registry, resumedSends: NO_RESUMED_SENDS });

        lifecycle.disconnected(end);

        expect(handle.lifecycle().state).toBe('submitted');
        registry.releaseAll();
    });
});
