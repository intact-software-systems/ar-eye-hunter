import { registerBrowserDeliveryLifecycle } from '@shared-web/browser/composition/browser-lifecycle-composition.ts';
import { createRallarLifecycleCoordinator } from '@shared-web/browser/session/rallar-lifecycle-coordinator.ts';
import { describe, expect, it } from 'vitest';

import { createMessageDelivery } from '../messages/test-message-delivery.ts';

describe('registerBrowserDeliveryLifecycle', () => {
    it('ends every open handle as unobservable when another page of the session replaced the connect', async () => {
        const { handle, registry } = createMessageDelivery('ws', undefined, 'receiver');
        const lifecycle = createRallarLifecycleCoordinator();
        registerBrowserDeliveryLifecycle({ lifecycle, deliveries: registry });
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
        registerBrowserDeliveryLifecycle({ lifecycle, deliveries: registry });

        lifecycle.disconnected(end);

        expect(handle.lifecycle().state).toBe('submitted');
        registry.releaseAll();
    });
});
