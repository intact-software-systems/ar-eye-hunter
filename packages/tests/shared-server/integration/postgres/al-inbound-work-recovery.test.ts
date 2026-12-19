import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';

import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { computeALInboundAdmission } from '@shared/alm/inbound/admission/compute-al-inbound-admission.ts';
import { createALInboundAdmissionStore, type ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { ALInboundMessageRuntime, type ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { computeALInboundPlanningObservations } from '@shared/alm/inbound/al-inbound-planner-snapshot.ts';
import { AL_INBOUND_WORK_LEASE_MS, toALInboundWorkKey, toALInboundWorkType } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import { readALInboundEffectFacts } from '@shared/alm/inbound/prepare-al-inbound-commit-bundle.ts';
import { EntityStatus, NOT_COMPLETED_RETRYABLE_STATUSES } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { createRuntimeStatePostgresSql, requirePostgresDatabaseUrl } from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
const SCOPED_WS_SOURCE = {
    kind: 'ws-client' as const,
    peerId: 'sender',
    authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
};

describe('Postgres inbound ordered work recovery', () => {
    postgresIt('retains ordered completion across runtime restart and work-row cleanup', async () => {
        const [firstStores, secondStores] = await createStores();
        const firstStore = firstStores.admissionStore;
        const secondStore = secondStores.admissionStore;
        const received: string[] = [];
        const first = createRuntime(firstStores, received);
        const secondMessage = createMessage('second', 2);
        const trackKey = toALOrderingTrackKey(secondMessage)!;
        await first.admitIncomingMessage(secondMessage, SCOPED_WS_SOURCE);

        // A gap retains no deliverable work, so the settled queue is read beside the fence that holds it.
        await waitForSettledInboundWork(firstStores);
        await expect.poll(() => firstStore.readBufferedRelease({ trackKey, seq: 2, nowMs: Date.now() }))
            .toBeDefined();
        expect(received).toEqual([]);
        await first.dispose();

        const second = createRuntime(secondStores, received);
        const firstMessage = createMessage('first', 1);
        await second.admitIncomingMessage(firstMessage, SCOPED_WS_SOURCE);
        await expect.poll(() => received).toEqual(['first', 'second']);
        await expect.poll(() => firstStore.readOrderedDelivery(trackKey, 3, 'addressed'))
            .toEqual({ completedThrough: 2, predecessor: undefined });
        await second.dispose();

        const completed = await firstStores.workQueue.readWorkPage({
            typeId: toALInboundWorkType(firstStore.namespace, 'ws'),
            status: EntityStatus.COMPLETED,
            maxToRead: 16,
            order: 'key',
            cursor: null
        });
        expect(completed.entries.length).toBeGreaterThan(0);
        for (const entry of completed.entries) {
            await firstStores.workQueue.removeItem(entry.key);
        }
        const restarted = createRuntime(firstStores, received);
        await restarted.admitIncomingMessage(createMessage('third', 3), SCOPED_WS_SOURCE);
        await expect.poll(() => received).toEqual(['first', 'second', 'third']);
        await expect.poll(() => secondStore.readOrderedDelivery(trackKey, 4, 'addressed'))
            .toEqual({ completedThrough: 3, predecessor: undefined });
        await restarted.admitIncomingMessage(secondMessage, SCOPED_WS_SOURCE);

        // The redelivered duplicate must not dispatch again: settle every retained row before reading.
        await waitForSettledInboundWork(firstStores);
        expect(received).toEqual(['first', 'second', 'third']);
    });

    postgresIt('rejects stale delivery progress after another connection completes the predecessor', async () => {
        const [firstStores, secondStores] = await createStores();
        const first = firstStores.admissionStore;
        const second = secondStores.admissionStore;
        const message = createMessage('first', 1);
        await admit(first, message);
        const trackKey = toALOrderingTrackKey(message)!;
        const observed = await second.readBufferedRelease({ trackKey, seq: 1, nowMs: Date.now() });
        if (!observed) {
            throw new Error('Expected the admitted ordering fence');
        }
        const completion = {
            trackKey,
            seq: 1,
            readyThrough: observed.observations.deliveryProgress!.value!.completedThrough,
            observedSlot: observed.snapshot,
            observedProgress: observed.observations.deliveryProgress!.value!,
            undeliveredOwner: null,
            dropped: null
        };
        expect(await first.commitDeliveryCompletion(completion)).toBe('committed');
        expect(await second.commitDeliveryCompletion(completion)).toBe('conflict');
        expect(await second.readOrderedDelivery(trackKey, 2, 'addressed'))
            .toEqual({ completedThrough: 1, predecessor: undefined });
    });

    // The completion is guarded on its position and its slot, so an expiry the next admission extended neither conflicts
    // it nor is lost to it.
    postgresIt('preserves an extended deadline when another connection completes from a stale read', async () => {
        const [firstStores, secondStores] = await createStores();
        const first = firstStores.admissionStore;
        const second = secondStores.admissionStore;
        const message = createMessage('first', 1);
        await admit(first, message);
        const trackKey = toALOrderingTrackKey(message)!;
        const observed = (await second.readBufferedRelease({ trackKey, seq: 1, nowMs: Date.now() }))!;
        const original = observed.observations.deliveryProgress!.value!;
        const deadline = original.expireAtTimestamp + 60_000;
        await admit(first, { ...createMessage('second', 2), constraints: { expiresAtMs: deadline } });

        const refreshed = (await second.readBufferedRelease({ trackKey, seq: 1, nowMs: Date.now() }))!;
        expect(refreshed.observations).toEqual({
            ...observed.observations,
            // A session keeps the progress as long as the delivery row it orders, one claim's lease past the deadline.
            deliveryProgress: {
                trackKey,
                value: { completedThrough: 0, expireAtTimestamp: deadline + AL_INBOUND_WORK_LEASE_MS }
            }
        });
        expect(
            await second.commitDeliveryCompletion({
                trackKey,
                seq: 1,
                readyThrough: original.completedThrough,
                observedSlot: observed.snapshot,
                observedProgress: original,
                undeliveredOwner: null,
                dropped: null
            })
        ).toBe('committed');
        expect(await first.readBufferedRelease({ trackKey, seq: 1, nowMs: Date.now() })).toBeUndefined();
        const remaining = (await first.readBufferedRelease({ trackKey, seq: 2, nowMs: Date.now() }))!;
        expect(remaining.observations.deliveryProgress?.value).toEqual({
            completedThrough: 1,
            expireAtTimestamp: deadline + AL_INBOUND_WORK_LEASE_MS
        });
    });

    // A session cannot tell why a delivery ended for good, so it tells the copy in its place and goes on.
    postgresIt('terminalizes a malformed predecessor, tells it unfinished and delivers the message after it and unrelated work', async () => {
        const [firstStores, secondStores] = await createStores();
        const first = firstStores.admissionStore;
        const second = secondStores.admissionStore;
        await admit(first, createMessage('malformed', 1));
        const page = await firstStores.workQueue.readWorkPage({
            typeId: toALInboundWorkType(first.namespace, 'ws'),
            status: EntityStatus.NEW,
            maxToRead: 16,
            order: 'key',
            cursor: null
        });
        const predecessor = page.entries[0];
        if (!predecessor) {
            throw new Error('Expected durable work for the first message');
        }
        expect(await firstStores.workQueue.replaceIfObserved(predecessor, { ...predecessor, resource: '{invalid-json' }))
            .not.toBeNull();
        const received: string[] = [];
        const controls: ALMessage[] = [];
        const skips: string[] = [];
        const runtime = createRuntime(secondStores, received, controls, skips);
        await runtime.ready();
        expect(await firstStores.workQueue.getItem(predecessor.key)).toMatchObject({
            status: EntityStatus.NON_RETRYABLE,
            dequeueAudit: { attempts: 1, nextTs: undefined }
        });
        const blocked = createMessage('blocked', 2);
        await runtime.admitIncomingMessage(blocked, SCOPED_WS_SOURCE);
        await runtime.admitIncomingMessage(createMessage('independent'), SCOPED_WS_SOURCE);
        await expect.poll(() => received.toSorted()).toEqual(['blocked', 'independent']);
        expect(skips).toEqual(['delivery-unfinished 1-1']);
        expect(controls.flatMap((message) => {
            const parsed = parseALControlMessage(message);
            return parsed?.type === 'nack' && parsed.payload.reason === 'resync-required' ? [parsed.payload.msgId] : [];
        })).toEqual([]);
    });
});

/**
 * Delivery no longer runs inside admission: wait until every retained row reaches a terminal status.
 * Scoped to this namespace because a Postgres queue reports keys for the whole shared table.
 */
async function waitForSettledInboundWork(stores: ALInboundRuntimeStores): Promise<void> {
    const typeId = toALInboundWorkType(stores.admissionStore.namespace, 'ws');
    await expect.poll(async () => {
        for (const status of NOT_COMPLETED_RETRYABLE_STATUSES) {
            const page = await stores.workQueue.readWorkPage({ typeId, status, maxToRead: 1, order: 'key', cursor: null });
            if (page.entries.length > 0) {
                return false;
            }
        }
        return true;
    }).toBe(true);
}

async function createStores(): Promise<readonly [ALInboundRuntimeStores, ALInboundRuntimeStores]> {
    const namespace = `inbound-work-recovery-${crypto.randomUUID()}`;
    const queueContext = toALInboundWorkKey(namespace, '').contextId;
    const first = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
    onTestFinished(async () => {
        try {
            await first`delete from resource_inbox where fk_ext_bank_id = ${queueContext}`;
            await first`delete from runtime_state_store where store_namespace = ${namespace}`;
        }
        finally {
            await first.end();
        }
    });
    const second = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
    onTestFinished(() => second.end());
    const configuration = {
        namespace,
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention()
    };
    const firstBackend = new PSqlAdmissionWorkBackend({ sql: first, namespace, nowMs: Date.now });
    const secondBackend = new PSqlAdmissionWorkBackend({ sql: second, namespace, nowMs: Date.now });
    return [
        {
            admissionStore: createALInboundAdmissionStore({
                nowMs: Date.now,
                ...configuration,
                backend: firstBackend,
                maxOrderingTracks: undefined,
                maxDeliveredMarkers: undefined
            }),
            workQueue: firstBackend.workQueue
        },
        {
            admissionStore: createALInboundAdmissionStore({
                nowMs: Date.now,
                ...configuration,
                backend: secondBackend,
                maxOrderingTracks: undefined,
                maxDeliveredMarkers: undefined
            }),
            workQueue: secondBackend.workQueue
        }
    ];
}

function createRuntime(stores: ALInboundRuntimeStores, received: string[], controls: ALMessage[] = [], skips: string[] = []) {
    const runtime = new ALInboundMessageRuntime({
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        ...createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            stores,
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        }),
        readUpstreamPeerId: () => undefined,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        isRoutedPeerReady: () => false,
        isLayoutChildPeer: () => false,
        receiptProofs: { kind: 'carrier-authenticated' },
        orderingObserver: 'addressed',
        carrier: 'ws',
        planIncomingMessage: (message, source, observations) =>
            planALMessageHandling(message, {
                selfPeerId: 'receiver',
                fromPeerId: source.kind === 'trusted-server' ? undefined : source.peerId,
                ...observations
            }),
        dispatchInboxEntry: async (entry) => {
            received.push(decodePersistedALMessage(entry.resource).route.resourceId);
        },
        sendControlMessages: async (messages) => {
            controls.push(...messages);
        },
        onOrderingSkip: (skip) => {
            skips.push(`${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`);
        },
        diagnostics: undefined
    });
    onTestFinished(() => runtime.dispose());
    return runtime;
}

function createMessage(resourceId: string, sequence?: number): ALMessage {
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'sender',
        route: { topicId: 'chat', resourceId, contextId: 'receiver' },
        toPeerId: 'receiver',
        typeId: 'chat',
        resource: {},
        options: {
            ttlMs: 30_000,
            qos: { delivery: { algo: 'best-effort' }, ack: { algo: 'none' }, durability: { algo: 'volatile' } }
        }
    });
    return { ...message, ordering: sequence === undefined ? undefined : { orderingKey: 'stream', epoch: 0, seq: sequence } };
}

async function admit(store: ALInboundAdmissionStore, message: ALMessage): Promise<void> {
    const nowMs = Date.now();
    const source = SCOPED_WS_SOURCE;
    const prePlan = planALMessageHandling(message, { selfPeerId: 'receiver', fromPeerId: 'sender', nowMs });
    const read = await store.readIncomingMessage({ selfPeerId: 'receiver', orderingObserver: 'addressed', msg: message, source, nowMs, prePlan });
    const plan = planALMessageHandling(message, {
        selfPeerId: 'receiver',
        fromPeerId: 'sender',
        ...computeALInboundPlanningObservations(read)
    });
    const facts = readALInboundEffectFacts(nowMs, {
        selfPeerId: 'receiver',
        newControlId: crypto.randomUUID.bind(crypto),
        createInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
    }, () => AL_GAP_NACK_RELAY_HOP_LIMIT);
    expect(
        await store.commitBundle(
            computeALInboundAdmission({
                read,
                plan,
                facts,
                canForward: false,
                recordedParentPresent: true,
                gapRenewalStretch: 1,
                retriedCopyNextHopPeerIds: []
            })
        )
    ).toBe('committed');
}
