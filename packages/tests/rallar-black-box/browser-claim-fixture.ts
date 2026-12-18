import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { computeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { createALInboundWorkSelector } from '@shared/alm/inbound/read-al-inbound-work-selection.ts';
import { createALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { browserClaims } from '../../../apps/rallar-black-box/scripts/postgres-observation/browser-claim-observation.ts';

export async function runBrowserClaimFixture() {
    let now = 100;
    const nowMs = () => now;
    const { workQueue: queue, admissionStore } = createVolatileALInboundRuntimeStores({ nowMs }, undefined);
    if (!(queue instanceof InMemoryQueueBox)) {
        throw new Error('Volatile queue required');
    }
    const namespace = admissionStore.namespace;

    const delivered = dispatch(namespace, 'delivered');
    await browserClaims.prepare('dispatch:peer:delivered');
    await queue.enqueue(delivered);
    const port = createALWorkQueuePort({
        queue,
        workTypes: new Set([delivered.typeId]),
        nowMs,
        random: () => 0,
        leaseMs: 10000,
        leaseRecovery: { kind: 'every-batch' }
    });
    const selector = createALInboundWorkSelector({
        delivery: { readReadiness: async () => ({ ready: now >= 102, observed: undefined }) },
        admissionStore,
        orderingObserver: 'addressed',
        namespace,
        nowMs,
        lane: 'volatile',
        onRotationCompleted: () => {}
    });
    const walk = selector.readNextReadyAtMs(port, now);
    selector.requestHeadRead();
    await selector.selectReady(port, 1);
    await walk;
    if (browserClaims.beforePage(namespace, 'volatile')) {
        throw new Error('Settled selector delay was retained');
    }
    await selector.readNextReadyAtMs(port, now);
    now = 101;
    await selector.readNextReadyAtMs(port, now);
    now = 102;
    await selector.readNextReadyAtMs(port, now);
    now = 103;
    await selector.selectReady(port, 1);
    await removeUnclaimedRows(queue, namespace, (atMs) => {
        now = atMs;
    });
    await selector.readNextReadyAtMs(port, now);
    return queue.peekKeys().length;
}

async function removeUnclaimedRows(queue: InMemoryQueueBox, namespace: string, advance: (atMs: number) => void): Promise<void> {
    const removed = dispatch(namespace, 'removed');
    await queue.enqueue(removed);
    await queue.removeItem(removed.key);
    await queue.enqueue(dispatch(namespace, 'expired'));
    const explicit = dispatch(namespace, 'explicit');
    await queue.enqueue(explicit);
    advance(200);
    await queue.removeItem(explicit.key);
    queue.cleanup();
    const due = dispatch(namespace, 'due');
    await queue.enqueue(due);
    await queue.reserveEntries({ typeIds: new Set([due.typeId]), statusIds: new Set(['NEW', 'RETRY']), reservationInput: 1 });
    await queue.enqueue(dispatch(namespace, 'sweep'));
    await queue.deleteExpired();
    const lookup = dispatch(namespace, 'lookup');
    await queue.enqueue(lookup);
    await queue.getItem(lookup.key);
    advance(201);
    await queue.enqueue(dispatch(namespace, 'pending'));
}

function dispatch(namespace: string, msgId: string) {
    return computeALInboundWorkEntry({
        namespace,
        carrier: 'ws',
        effectId: 'dispatch:peer:' + msgId,
        payload: { kind: 'dispatch-local', message: { senderId: 'peer', msgId } },
        signsForRecipient: false,
        observedAtMs: 101,
        expireAtTimestamp: 200
    }).entry;
}
