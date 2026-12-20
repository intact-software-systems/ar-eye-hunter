import { Temporal } from '@js-temporal/polyfill';
import {
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import type { ALOrderingObserver } from '@shared/alm/inbound/admission/resolve-al-ordering-observer-role.ts';
import { createALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { decodeALInboundWorkEntry, type ALPersistedInboundEffect } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import { NonRetryableException } from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { waitForSettledALInboundWork } from '../wait-for-al-inbound-work.ts';

interface ReadMessageWorkInput {
    readonly namespace: string;
    readonly backend: InMemoryAdmissionBackend;
    readonly trackKey: string;
    readonly msgId: string;
    readonly seq: number;
}

interface OrderedRestartFixture {
    readonly runtime: ALInboundMessageRuntime;
    readonly engine: InboxOutboxEngine;
}

const SCOPED_WS_SOURCE = {
    kind: 'ws-client' as const,
    peerId: 'sender',
    authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
};

it('terminalizes a malformed reservation without starving independent timeout recovery', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const engine = new InboxOutboxEngine();
    onTestFinished(() => engine.stop());
    const resources = createDefaultALInboundRuntimeResources({
        selfPeerId: 'receiver',
        queueEngine: engine,
        toInboxEntry: (incoming) => QueueBoxUtilities.toResourceEntryFromMsg(incoming, 'inbox', Temporal.Now.instant())
    });
    let available = false;
    const delivered: string[] = [];
    const runtime = new ALInboundMessageRuntime({
        onOrderingSkip: () => {},
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        readUpstreamPeerId: () => undefined,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        isRoutedPeerReady: () => false,
        isLayoutChildPeer: () => false,
        receiptProofs: { kind: 'carrier-authenticated' },
        orderingObserver: 'addressed',
        carrier: 'ws',
        ...resources,
        planIncomingMessage: (incoming, _source, observations) =>
            planALMessageHandling(incoming, { ...observations, selfPeerId: 'receiver', fromPeerId: 'sender' }),
        canDispatchMessage: () => available,
        dispatchInboxEntry: async (entry) => {
            delivered.push(decodePersistedALMessage(entry.resource).id.msgId);
        },
        sendControlMessages: async () => {},
        diagnostics: undefined
    });
    onTestFinished(() => runtime.dispose());
    for (const sequence of [1, 2]) {
        await runtime.admitIncomingMessage({ ...createOrderedMessage(sequence), ordering: undefined }, SCOPED_WS_SOURCE);
    }
    const queue = resources.workQueue;
    const keys = await queue.getAllKeys();
    const first = (await queue.getItem(keys[0]))!;
    const claimed = await queue.reserveEntries({
        typeIds: new Set([first.typeId]),
        statusIds: new Set([EntityStatus.NEW]),
        reservationInput: { maxToReserve: 2, maxAttempts: 20 }
    });
    const [broken, sibling] = [...claimed.values()];
    expect(
        await queue.replaceIfObserved(broken, {
            ...broken,
            dequeueAudit: { ...broken.dequeueAudit, startTs: undefined }
        })
    ).not.toBeNull();
    available = true;
    vi.setSystemTime(Number(sibling.dequeueAudit.startTs!.epochMilliseconds) + 10_001);

    await expect.poll(async () => {
        await engine.runOnce();
        return [await queue.getItem(broken.key), await queue.getItem(sibling.key)];
    }, { timeout: 1_000 }).toMatchObject([
        { status: EntityStatus.NON_RETRYABLE, dequeueAudit: { attempts: 1 } },
        { status: EntityStatus.COMPLETED, dequeueAudit: { attempts: 2 } }
    ]);
    expect(delivered).toEqual(['message-2']);
});

it('retries durable local delivery after restart with a single admission work owner', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
        vi.useRealTimers();
    });
    const engine = new InboxOutboxEngine();
    onTestFinished(() => engine.stop());
    const resources = createDefaultALInboundRuntimeResources({
        selfPeerId: 'receiver',
        queueEngine: engine,
        toInboxEntry: (incoming) => QueueBoxUtilities.toResourceEntryFromMsg(incoming, 'inbox', Temporal.Now.instant())
    });
    const attempts: string[] = [];
    const createRuntime = () =>
        new ALInboundMessageRuntime({
            onOrderingSkip: () => {},
            appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
            readUpstreamPeerId: () => undefined,
            readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
            isRoutedPeerReady: () => false,
            isLayoutChildPeer: () => false,
            receiptProofs: { kind: 'carrier-authenticated' },
            orderingObserver: 'addressed',
            carrier: 'rtc',
            ...resources,

            planIncomingMessage: (incoming, source, observations) =>
                planALMessageHandling(incoming, {
                    ...observations,
                    selfPeerId: 'receiver',
                    fromPeerId: source.kind === 'trusted-server' ? incoming.id.senderId : source.peerId
                }),
            dispatchInboxEntry: async (entry) => {
                attempts.push(decodePersistedALMessage(entry.resource).id.msgId);
                if (attempts.length === 1) {
                    throw new Error('Application temporarily unavailable');
                }
            },
            sendControlMessages: async () => {},
            diagnostics: undefined
        });
    const first = createRuntime();
    onTestFinished(() => first.dispose());
    const incoming: ALMessage = { ...createOrderedMessage(1), ordering: undefined, qos: { durability: { algo: 'local-inbox' } } };

    await first.admitIncomingMessage(incoming, { kind: 'rtc-peer', peerId: 'sender' });

    await expect.poll(() => attempts).toEqual([incoming.id.msgId]);
    const keys = await resources.workQueue.getAllKeys();
    expect(keys).toHaveLength(1);
    const owner = (await resources.workQueue.getItem(keys[0]))!;
    expect(owner).toMatchObject({ status: EntityStatus.RETRY, dequeueAudit: { attempts: 1 } });
    await first.dispose();

    vi.setSystemTime(owner.dequeueAudit.nextTs!.epochMilliseconds);
    const restarted = createRuntime();
    onTestFinished(() => restarted.dispose());
    await restarted.ready();
    await expect.poll(async () => {
        await engine.runOnce();
        return resources.workQueue.getItem(owner.key);
    }).toMatchObject({ status: EntityStatus.COMPLETED, resource: owner.resource, dequeueAudit: { attempts: 2 } });
    expect(attempts).toEqual([incoming.id.msgId, incoming.id.msgId]);
});

it.each(['completed', 'retry', 'non-retryable'] as const)(
    'recovers an uncertain %s finalization through reservation timeout',
    async (outcome) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        onTestFinished(() => {
            vi.restoreAllMocks();
            vi.useRealTimers();
        });
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const engine = new InboxOutboxEngine();
        onTestFinished(() => engine.stop());
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            queueEngine: engine,
            toInboxEntry: (incoming) => QueueBoxUtilities.toResourceEntryFromMsg(incoming, 'inbox', Temporal.Now.instant())
        });
        vi.spyOn(resources.workQueue, 'releaseEntries').mockRejectedValueOnce(
            new Error('Queue finalization temporarily unavailable')
        );
        const deliveries: string[] = [];
        const createRuntime = () =>
            new ALInboundMessageRuntime({
                onOrderingSkip: () => {},
                appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
                readUpstreamPeerId: () => undefined,
                readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
                isRoutedPeerReady: () => false,
                isLayoutChildPeer: () => false,
                receiptProofs: { kind: 'carrier-authenticated' },
                orderingObserver: 'addressed',
                carrier: 'ws',
                ...resources,
                planIncomingMessage: (incoming, _source, observations) =>
                    planALMessageHandling(incoming, { ...observations, selfPeerId: 'receiver', fromPeerId: 'sender' }),
                dispatchInboxEntry: async (entry) => {
                    deliveries.push(decodePersistedALMessage(entry.resource).id.msgId);
                    if (outcome === 'non-retryable') {
                        throw new NonRetryableException('Application rejects this message');
                    }
                    if (outcome === 'retry' && deliveries.length === 1) {
                        throw new Error('Application temporarily unavailable');
                    }
                },
                sendControlMessages: async () => {},
                diagnostics: undefined
            });
        const initial = createRuntime();
        onTestFinished(() => initial.dispose());
        await initial.admitIncomingMessage({ ...createOrderedMessage(1), ordering: undefined }, SCOPED_WS_SOURCE);
        await expect.poll(() => deliveries).toEqual(['message-1']);
        const keys = await resources.workQueue.getAllKeys();
        expect(keys).toHaveLength(1);
        const owner = (await resources.workQueue.getItem(keys[0]))!;
        expect(owner).toMatchObject({ status: EntityStatus.RESERVED, dequeueAudit: { attempts: 1 } });
        await initial.dispose();

        vi.setSystemTime(Number(owner.dequeueAudit.startTs!.epochMilliseconds) + 10_001);
        const resumed = createRuntime();
        onTestFinished(() => resumed.dispose());
        await resumed.ready();
        await expect.poll(async () => {
            await engine.runOnce();
            return resources.workQueue.getItem(owner.key);
        }).toMatchObject({
            status: outcome === 'non-retryable' ? EntityStatus.NON_RETRYABLE : EntityStatus.COMPLETED,
            resource: owner.resource,
            dequeueAudit: { attempts: 2, nextTs: undefined }
        });
        expect(deliveries).toEqual(['message-1', 'message-1']);
    }
);

it.each([
    { toPeerId: 'receiver', readDelayMs: 999, delivered: ['local:message-1'] },
    { toPeerId: 'receiver', readDelayMs: 1_000, delivered: [] },
    { toPeerId: 'receiver', readDelayMs: 1_001, delivered: [] },
    { toPeerId: 'next-hop', readDelayMs: 999, delivered: ['forward:message-1'] },
    { toPeerId: 'next-hop', readDelayMs: 1_000, delivered: [] },
    { toPeerId: 'next-hop', readDelayMs: 1_001, delivered: [] }
])('enforces the message deadline for $toPeerId after $readDelayMs ms inside the claim window', async ({ toPeerId, readDelayMs, delivered }) => {
    let nowMs = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
    onTestFinished(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });
    const admittedAt = nowMs;
    const engine = new InboxOutboxEngine();
    const resources = createDefaultALInboundRuntimeResources({
        selfPeerId: 'receiver',
        queueEngine: engine,
        toInboxEntry: (incoming) => QueueBoxUtilities.toResourceEntryFromMsg(incoming, 'inbox', Temporal.Now.instant())
    });
    const reserve = resources.workQueue.reserveEntries.bind(resources.workQueue);
    vi.spyOn(resources.workQueue, 'reserveEntries').mockImplementation(async (request) => {
        const claimed = await reserve(request);
        if (claimed.size > 0) {
            // The eligibility read cleared this row before the claim; of everything it decided, only
            // the message's deadline is decided again, against the clock this moves.
            nowMs = admittedAt + readDelayMs;
        }
        return claimed;
    });
    const deliveries: string[] = [];
    const runtime = new ALInboundMessageRuntime({
        onOrderingSkip: () => {},
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        readUpstreamPeerId: () => undefined,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        isRoutedPeerReady: () => false,
        isLayoutChildPeer: () => false,
        receiptProofs: { kind: 'carrier-authenticated' },
        orderingObserver: 'addressed',
        carrier: 'ws',
        ...resources,
        planIncomingMessage: (incoming, _source, observations) =>
            planALMessageHandling(incoming, { ...observations, selfPeerId: 'receiver', fromPeerId: 'sender' }),
        dispatchInboxEntry: async (entry) => {
            deliveries.push(`local:${decodePersistedALMessage(entry.resource).id.msgId}`);
        },
        forwardMessage: async ({ msg }) => {
            deliveries.push(`forward:${msg.id.msgId}`);
        },
        sendControlMessages: async () => {},
        diagnostics: undefined
    });
    onTestFinished(() => runtime.dispose());
    const incoming: ALMessage = {
        ...createOrderedMessage(1),
        ordering: undefined,
        targets: { mode: 'unicast', toPeerId },
        constraints: { expiresAtMs: admittedAt + 1_000 }
    };

    await runtime.admitIncomingMessage(incoming, SCOPED_WS_SOURCE);

    await waitForSettledALInboundWork(resources.workQueue);
    expect(deliveries).toEqual(delivered);
    expect(incoming.constraints?.expiresAtMs).toBe(admittedAt + 1_000);
});

it('retains predecessor completion through the longest admitted deadline across restart', async () => {
    let nowMs = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
    vi.spyOn(Temporal.Now, 'instant').mockImplementation(() => Temporal.Instant.fromEpochMilliseconds(nowMs));
    onTestFinished(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });
    const admittedAt = Date.now();
    const state = createInMemoryALAdmissionState();
    const backend = new InMemoryAdmissionBackend(state, Date.now);
    const store = createALInboundAdmissionStore({
        nowMs: Date.now,
        namespace: 'retained-ordering-completion',
        backend,
        orderingTrackTtlMs: 100,
        supersedenceTrackTtlMs: 100,
        retention: normalizeALRuntimeStoreRetention({ bufferedMessageTtlMs: 50, durableEffectTtlMs: 500 }),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    const engine = new InboxOutboxEngine();
    onTestFinished(() => engine.stop());
    const delivered: string[] = [];
    const createRuntime = () =>
        new ALInboundMessageRuntime({
            onOrderingSkip: () => {},
            appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
            readUpstreamPeerId: () => undefined,
            readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
            isRoutedPeerReady: () => false,
            isLayoutChildPeer: () => false,
            receiptProofs: { kind: 'carrier-authenticated' },
            orderingObserver: 'addressed',
            carrier: 'rtc',
            ...createDefaultALInboundRuntimeResources({
                selfPeerId: 'receiver',
                stores: { admissionStore: store, workQueue: state.workQueue },
                queueEngine: engine,
                toInboxEntry: (incoming) => QueueBoxUtilities.toResourceEntryFromMsg(incoming, 'inbox', Temporal.Now.instant())
            }),
            planIncomingMessage: (incoming, _source, observations) =>
                planALMessageHandling(incoming, { ...observations, selfPeerId: 'receiver', fromPeerId: 'sender' }),
            dispatchInboxEntry: async (entry) => {
                delivered.push(decodePersistedALMessage(entry.resource).id.msgId);
            },
            sendControlMessages: async () => {},
            diagnostics: undefined
        });
    const initial = createRuntime();
    onTestFinished(() => initial.dispose());
    await initial.admitIncomingMessage(createOrderedMessage(1), { kind: 'rtc-peer', peerId: 'sender' });
    await waitForSettledALInboundWork(state.workQueue);
    expect(delivered).toEqual(['message-1']);
    const paused = vi.spyOn(state.workQueue, 'reserveEntries').mockResolvedValue(new Map());
    await initial.admitIncomingMessage({ ...createOrderedMessage(2), constraints: { expiresAtMs: admittedAt + 10_000 } }, {
        kind: 'rtc-peer',
        peerId: 'sender'
    });
    await initial.admitIncomingMessage(createOrderedMessage(3), { kind: 'rtc-peer', peerId: 'sender' });
    await initial.dispose();
    paused.mockRestore();
    nowMs = admittedAt + 1_000;
    const resumed = createRuntime();
    onTestFinished(() => resumed.dispose());
    await resumed.ready();
    await expect.poll(async () => {
        await engine.runOnce();
        return delivered;
    }).toEqual(['message-1', 'message-2']);
    expect(await store.readOrderedDelivery(toALOrderingTrackKey(createOrderedMessage(2))!, 3, 'addressed')).toEqual({
        completedThrough: 2,
        predecessor: undefined
    });
    // A session keeps 2's rows a claim's lease, 10 s, past its 10 s deadline, whenever its claim was made.
    nowMs = admittedAt + 10_001;
    expect((await store.readOrderedDelivery(toALOrderingTrackKey(createOrderedMessage(2))!, 3, 'addressed')).completedThrough).toBe(2);
    nowMs = admittedAt + 20_001;
    expect((await store.readOrderedDelivery(toALOrderingTrackKey(createOrderedMessage(2))!, 3, 'addressed')).completedThrough).toBe(0);
});

it.each(['before-delivery', 'during-delivery'] as const)('does not reconstruct lost ordering evidence %s', async (loss) => {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
    const store = createALInboundAdmissionStore({
        nowMs: Date.now,
        namespace: `lost-progress-${loss}`,
        backend,
        orderingTrackTtlMs: 100,
        supersedenceTrackTtlMs: 100,
        retention: normalizeALRuntimeStoreRetention({ durableEffectTtlMs: 500 }),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    const engine = new InboxOutboxEngine();
    onTestFinished(() => engine.stop());
    const trackKey = toALOrderingTrackKey(createOrderedMessage(1))!;
    const progressKey = `${store.namespace}:delivered:${trackKey}`;
    let available = false;
    const delivered: string[] = [];
    const controls: ALMessage[] = [];
    const runtime = new ALInboundMessageRuntime({
        onOrderingSkip: () => {},
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        readUpstreamPeerId: () => undefined,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        isRoutedPeerReady: () => false,
        isLayoutChildPeer: () => false,
        receiptProofs: { kind: 'carrier-authenticated' },
        orderingObserver: 'addressed',
        carrier: 'ws',
        ...createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            stores: { admissionStore: store, workQueue: backend.workQueue },
            queueEngine: engine,
            toInboxEntry: (incoming) => QueueBoxUtilities.toResourceEntryFromMsg(incoming, 'inbox', Temporal.Now.instant())
        }),
        planIncomingMessage: (incoming, _source, observations) =>
            planALMessageHandling(incoming, { ...observations, selfPeerId: 'receiver', fromPeerId: 'sender' }),
        canDispatchMessage: () => available,
        dispatchInboxEntry: async (entry) => {
            delivered.push(decodePersistedALMessage(entry.resource).id.msgId);
            await backend.write(async (tx) => await tx.remove(progressKey));
        },
        sendControlMessages: async (messages) => {
            controls.push(...messages);
        },
        diagnostics: undefined
    });
    onTestFinished(() => runtime.dispose());
    for (const sequence of [1, 2]) {
        await runtime.admitIncomingMessage({ ...createOrderedMessage(sequence), constraints: { expiresAtMs: Date.now() + 10_000 } }, SCOPED_WS_SOURCE);
    }
    if (loss === 'before-delivery') {
        await backend.write(async (tx) => await tx.remove(progressKey));
    }
    available = true;

    await expect.poll(async () => {
        await engine.runOnce();
        return controls.map((control) => decodeALControlMessage(control).right);
    }).toContainEqual(expect.objectContaining({ type: 'nack', payload: expect.objectContaining({ reason: 'resync-required' }) }));
    expect(delivered).toEqual(loss === 'during-delivery' ? ['message-1'] : []);
    const remaining = await store.readBufferedRelease({ trackKey, seq: 2, nowMs: Date.now() });
    expect(remaining).toBeDefined();
    expect(remaining?.observations.deliveryProgress?.value).toBeUndefined();
});

it.each(['volatile', 'local-inbox'] as const)('keeps one buffered work owner across %s delivery retries', async (durability) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
    const store = createALInboundAdmissionStore({
        nowMs: Date.now,
        namespace: `buffered-owner-${durability}`,
        backend,
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention(),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    const delivered: string[] = [];
    const failedAttemptReleased = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const release = backend.workQueue.releaseEntries.bind(backend.workQueue);
    vi.spyOn(backend.workQueue, 'releaseEntries').mockImplementation(async (releases) => {
        const released = await release(releases);
        if (releases.some((entry) => entry.disposition.status === EntityStatus.RETRY)) {
            failedAttemptReleased.resolve();
            await resume.promise;
        }
        return released;
    });
    let available = false;
    const runtime = new ALInboundMessageRuntime({
        onOrderingSkip: () => {},
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        readUpstreamPeerId: () => undefined,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        isRoutedPeerReady: () => false,
        isLayoutChildPeer: () => false,
        receiptProofs: { kind: 'carrier-authenticated' },
        orderingObserver: 'addressed',
        carrier: 'rtc',
        ...createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            stores: { admissionStore: store, workQueue: backend.workQueue },
            toInboxEntry: (incoming) => QueueBoxUtilities.toResourceEntryFromMsg(incoming, 'inbox', Temporal.Now.instant())
        }),

        planIncomingMessage: (incoming, source, observations) =>
            planALMessageHandling(incoming, {
                ...observations,
                selfPeerId: 'receiver',
                fromPeerId: source.kind === 'trusted-server' ? incoming.id.senderId : source.peerId
            }),
        dispatchInboxEntry: async (entry) => {
            if (!available && entry.key.resourceId === 'message-2') {
                throw new Error('Application temporarily unavailable');
            }
            delivered.push(decodePersistedALMessage(entry.resource).id.msgId);
        },
        sendControlMessages: async () => {},
        diagnostics: undefined
    });
    onTestFinished(() => runtime.dispose());
    onTestFinished(() => resume.resolve());
    const second: ALMessage = { ...createOrderedMessage(2), qos: { durability: { algo: durability } } };
    await runtime.admitIncomingMessage(second, { kind: 'rtc-peer', peerId: 'sender' });
    const admittedFirst = runtime.admitIncomingMessage(createOrderedMessage(1), { kind: 'rtc-peer', peerId: 'sender' });
    const trackKey = toALOrderingTrackKey(second)!;
    await failedAttemptReleased.promise;
    const work = await readMessageWork({ namespace: store.namespace, backend, trackKey, msgId: second.id.msgId, seq: 2 });
    expect(work).toHaveLength(1);
    const owner = work[0].entry;
    expect(owner).toMatchObject({ status: EntityStatus.RETRY, dequeueAudit: { attempts: 1 } });
    expect(delivered).toEqual(['message-1']);

    available = true;
    vi.setSystemTime(Date.now() + 10_001);
    resume.resolve();
    await admittedFirst;
    await expect.poll(async () => {
        return (await backend.workQueue.getItem(owner.key))?.status;
    }).toBe(EntityStatus.COMPLETED);
    expect(await backend.workQueue.getItem(owner.key)).toMatchObject({
        resource: owner.resource,
        dequeueAudit: { attempts: 2 }
    });
    expect(delivered).toEqual(['message-1', 'message-2']);
    expect((await store.readOrderedDelivery(trackKey, 3, 'addressed')).completedThrough).toBe(2);
});

type PredecessorFailure = 'FAILED' | 'NON_RETRYABLE' | 'expired' | 'missing' | 'malformed';

interface PredecessorFailureFixture {
    readonly runtime: ALInboundMessageRuntime;
    readonly engine: InboxOutboxEngine;
    readonly delivered: readonly string[];
    readonly skips: readonly string[];
    /** Every NACK the receiver sent, as `msgId reason`. */
    readonly nacks: () => readonly string[];
}

/** A receiver whose message 1's delivery row ended as `failure` names, after which messages 2 and 3 arrive. */
async function createPredecessorFailure(
    failure: PredecessorFailure,
    orderingObserver: ALOrderingObserver
): Promise<PredecessorFailureFixture> {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
        vi.useRealTimers();
    });
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
    const store = createALInboundAdmissionStore({
        nowMs: Date.now,
        namespace: `predecessor-${failure}-${orderingObserver}`,
        backend,
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention(),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    const engine = new InboxOutboxEngine();
    onTestFinished(() => engine.stop());
    const controls: ALMessage[] = [];
    const delivered: string[] = [];
    const skips: string[] = [];
    let available = false;
    const runtime = new ALInboundMessageRuntime({
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        readUpstreamPeerId: () => undefined,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        isRoutedPeerReady: () => false,
        isLayoutChildPeer: () => false,
        receiptProofs: { kind: 'carrier-authenticated' },
        orderingObserver,
        carrier: 'rtc',
        ...createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            stores: { admissionStore: store, workQueue: backend.workQueue },
            queueEngine: engine,
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        }),

        planIncomingMessage: (message, source, observations) =>
            planALMessageHandling(message, {
                ...observations,
                selfPeerId: 'receiver',
                fromPeerId: source.kind === 'trusted-server' ? message.id.senderId : source.peerId
            }),
        dispatchInboxEntry: async (entry) => {
            if (!available) {
                return 'retry';
            }
            delivered.push(decodePersistedALMessage(entry.resource).id.msgId);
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
    await runtime.admitIncomingMessage(createOrderedMessage(1), { kind: 'rtc-peer', peerId: 'sender' });
    const keys = await backend.workQueue.getAllKeys();
    expect(keys).toHaveLength(1);
    const predecessor = (await backend.workQueue.getItem(keys[0]))!;
    if (failure === 'missing') {
        await backend.workQueue.removeItem(predecessor.key);
    }
    else {
        expect(
            await backend.workQueue.replaceIfObserved(predecessor, {
                ...predecessor,
                status: failure === 'FAILED' || failure === 'NON_RETRYABLE' ? failure : predecessor.status,
                resource: failure === 'malformed' ? '{invalid-json' : predecessor.resource,
                audit: failure === 'expired'
                    ? { ...predecessor.audit, expiryTs: Temporal.Instant.fromEpochMilliseconds(Date.now() - 1) }
                    : predecessor.audit,
                dequeueAudit: { ...predecessor.dequeueAudit, nextTs: undefined }
            })
        ).not.toBeNull();
    }
    vi.setSystemTime(Date.now() + 10_001);
    if (failure === 'malformed') {
        await expect.poll(async () => {
            await engine.runOnce();
            return (await backend.workQueue.getItem(predecessor.key))?.status;
        }).toBe(EntityStatus.NON_RETRYABLE);
    }
    available = true;
    await runtime.admitIncomingMessage(createOrderedMessage(2), { kind: 'rtc-peer', peerId: 'sender' });
    const independent = { ...createOrderedMessage(3), ordering: undefined };
    await runtime.admitIncomingMessage(independent, { kind: 'rtc-peer', peerId: 'sender' });
    const nacks = () =>
        controls.flatMap((control) => {
            const decoded = decodeALControlMessage(control).right;
            return decoded?.type === 'nack' ? [`${decoded.payload.msgId} ${decoded.payload.reason}`] : [];
        });
    return { runtime, engine, delivered, skips, nacks };
}

it.each(['FAILED', 'NON_RETRYABLE', 'expired', 'missing', 'malformed'] as const)(
    'at the WS server, requests resynchronization after a %s predecessor and still delivers independent work',
    async (failure) => {
        const { engine, delivered, nacks } = await createPredecessorFailure(failure, 'every-track');
        await expect.poll(async () => {
            await engine.runOnce();
            return nacks();
        }).toContain('message-2 resync-required');
        await expect.poll(async () => {
            await engine.runOnce();
            return [...delivered];
        }).toEqual(['message-3']);
    }
);

// A session cannot tell why a delivery ended for good, so it tells the copy in its place and goes on.
it.each(['FAILED', 'NON_RETRYABLE', 'malformed'] as const)(
    'at a session, tells a %s predecessor unfinished, then delivers the message after it and independent work',
    async (failure) => {
        const { engine, delivered, skips, nacks } = await createPredecessorFailure(failure, 'addressed');
        await expect.poll(async () => {
            await engine.runOnce();
            return [...delivered].toSorted();
        }).toEqual(['message-2', 'message-3']);
        expect(skips).toEqual(['delivery-unfinished 1-1']);
        expect(nacks()).toEqual([]);
    }
);

// A row gone while its slot lives is waited on: the session tells the copy once its slot ends.
it.each(['expired', 'missing'] as const)(
    'at a session, waits on a predecessor whose row is %s while its slot lives, and still delivers independent work',
    async (failure) => {
        const { engine, delivered, skips, nacks } = await createPredecessorFailure(failure, 'addressed');
        await expect.poll(async () => {
            await engine.runOnce();
            return [...delivered];
        }).toEqual(['message-3']);
        await engine.runOnce();
        expect(delivered).toEqual(['message-3']);
        expect(skips).toEqual([]);
        expect(nacks()).toEqual([]);
    }
);

it('keeps waiting ordered work unclaimed and drains all 256 messages after restart', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
        vi.useRealTimers();
    });
    const state = createInMemoryALAdmissionState();
    const backend = new InMemoryAdmissionBackend(state, Date.now);
    const store = createALInboundAdmissionStore({
        nowMs: Date.now,
        namespace: 'ordered-restart',
        backend,
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention(),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    const delivered: number[] = [];
    let unavailable = true;
    const createRuntime = (): OrderedRestartFixture => {
        const engine = new InboxOutboxEngine();
        onTestFinished(() => engine.stop());
        const runtime = new ALInboundMessageRuntime({
            onOrderingSkip: () => {},
            appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
            readUpstreamPeerId: () => undefined,
            readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
            isRoutedPeerReady: () => false,
            isLayoutChildPeer: () => false,
            receiptProofs: { kind: 'carrier-authenticated' },
            orderingObserver: 'addressed',
            carrier: 'rtc',
            ...createDefaultALInboundRuntimeResources({
                selfPeerId: 'receiver',
                stores: { admissionStore: store, workQueue: state.workQueue },
                queueEngine: engine,
                toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
            }),

            planIncomingMessage: (message, source, observations) =>
                planALMessageHandling(message, {
                    ...observations,
                    selfPeerId: 'receiver',
                    fromPeerId: source.kind === 'trusted-server' ? message.id.senderId : source.peerId
                }),
            dispatchInboxEntry: async (entry) => {
                if (unavailable) {
                    return 'retry';
                }
                delivered.push(decodePersistedALMessage(entry.resource).ordering!.seq!);
            },
            sendControlMessages: async () => {},
            diagnostics: undefined
        });
        onTestFinished(() => runtime.dispose());
        return { runtime, engine };
    };
    const first = createRuntime();
    for (let sequence = 2; sequence <= 256; sequence++) {
        expect((await first.runtime.admitIncomingMessage(createOrderedMessage(sequence), { kind: 'rtc-peer', peerId: 'sender' })).right?.kind)
            .toBe('admitted');
    }
    expect((await first.runtime.admitIncomingMessage(createOrderedMessage(1), { kind: 'rtc-peer', peerId: 'sender' })).right?.kind)
        .toBe('admitted');

    for (let cycle = 0; cycle < 30; cycle++) {
        await first.engine.runOnce();
    }
    expect(delivered).toEqual([]);
    const work = await backend.workQueue.getAllKeys();
    expect(work.length).toBeGreaterThanOrEqual(256);
    const waiting = [];
    for (const key of work) {
        const entry = await backend.workQueue.getItem(key);
        if (entry?.status === EntityStatus.NEW) {
            waiting.push(entry);
        }
    }
    expect(waiting.length).toBeGreaterThanOrEqual(255);
    expect(waiting.every((entry) => entry.dequeueAudit.attempts === 0)).toBe(true);
    await first.runtime.dispose();

    unavailable = false;
    vi.setSystemTime(Date.now() + 10_001);
    const restarted = createRuntime();
    await restarted.runtime.ready();
    await expect.poll(async () => {
        await restarted.engine.runOnce();
        return [...delivered];
    }, { timeout: 30_000, interval: 5 }).toEqual(Array.from({ length: 256 }, (_, index) => index + 1));
    await expect.poll(async () => {
        return (await store.readOrderedDelivery(toALOrderingTrackKey(createOrderedMessage(1))!, 257, 'addressed')).completedThrough;
    }).toBe(256);
    await restarted.runtime.dispose();
    backend.workQueue.cleanup();

    const afterCleanup = createRuntime();
    await afterCleanup.runtime.admitIncomingMessage(createOrderedMessage(257), { kind: 'rtc-peer', peerId: 'sender' });
    await expect.poll(() => delivered).toEqual(Array.from({ length: 257 }, (_, index) => index + 1));
}, 45_000);

async function readMessageWork(input: ReadMessageWorkInput): Promise<ALPersistedInboundEffect[]> {
    const work = [];
    for (const key of await input.backend.workQueue.getAllKeys()) {
        const entry = await input.backend.workQueue.getItem(key);
        if (entry === undefined) {
            continue;
        }
        const effect = decodeALInboundWorkEntry(entry, input.namespace);
        const payload = effect.payload;
        if (
            (payload.kind === 'release-buffered' && payload.trackKey === input.trackKey && payload.seq === input.seq) ||
            (payload.kind === 'dispatch-local' && payload.message.msgId === input.msgId)
        ) {
            work.push(effect);
        }
    }
    return work;
}

function createOrderedMessage(sequence: number): ALMessage {
    return {
        id: { v: 4, msgId: `message-${sequence}`, senderId: 'sender', ts: Date.now(), traceId: 'trace-al-inbound-queue-work' },
        route: { topicId: 'ordered-chat', resourceId: `message-${sequence}`, contextId: 'room' },
        targets: { mode: 'unicast', toPeerId: 'receiver' },
        ordering: { orderingKey: 'ordered-chat', seq: sequence },
        delivery: { reliability: 'best-effort', ack: 'none' },
        payload: { typeId: 'text', resource: '"hello"' }
    };
}
