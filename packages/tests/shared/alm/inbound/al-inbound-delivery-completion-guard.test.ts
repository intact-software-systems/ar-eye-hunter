import 'fake-indexeddb/auto';

import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import { createInboundTestBackendStores, type InboundTestStorage } from '../inbound-runtime-test-fixture.ts';
import { describeALInboundDeliveryCompletionGuardContract } from './al-inbound-delivery-completion-guard-contract.ts';

for (const storage of ['memory', 'indexeddb'] satisfies readonly InboundTestStorage[]) {
    describeALInboundDeliveryCompletionGuardContract({
        label: storage,
        createStores: async (caseNamespace) => {
            const namespace = `delivery-completion-guard-${caseNamespace}`;
            const stores = createInboundTestBackendStores({
                namespace,
                storage,
                observer: createPassThroughIndexedDbOperationObserver()
            });
            return { ...stores, namespace };
        }
    });
}
