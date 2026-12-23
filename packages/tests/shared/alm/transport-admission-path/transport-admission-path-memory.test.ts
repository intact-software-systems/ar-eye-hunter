import { it } from 'vitest';

import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';

import {
    describeTransportAdmissionPathContract,
    type TransportAdmissionPathContract
} from './transport-admission-path-contract.ts';

/** The memory pair a single WS server runs the same stores on: two backends over one shared state. */
async function withMemorySubject(
    namespace: string,
    run: (subject: TransportAdmissionPathContract.Subject) => Promise<void>
): Promise<void> {
    const state = createInMemoryALAdmissionState();
    await run({
        namespace,
        first: new InMemoryAdmissionBackend(state, Date.now),
        second: new InMemoryAdmissionBackend(state, Date.now),
        expireAtMs: Date.now() + 60_000
    });
}

describeTransportAdmissionPathContract({
    backendName: 'the memory backend',
    test: it,
    withSubject: {
        'alm-inbound-admission': (run) => withMemorySubject('contract:inbound:admission', run),
        'alm-outbound-admission': (run) => withMemorySubject('contract:outbound:admission', run),
        'alm-receipt-record': (run) => withMemorySubject('contract:receipt:record', run)
    }
});
