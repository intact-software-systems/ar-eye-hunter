import { Temporal } from '@js-temporal/polyfill';
import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import {
    planALMessageHandling,
    type ALMessageHandlingPlan,
    type ALMessagePlanningObservations
} from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundAdmissionStore
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { toALInboundMessageReference } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { toALInboundPendingControlId } from '@shared/alm/inbound/al-inbound-pending-admission.ts';
import {
    computeALInboundWorkEntry,
    toALInboundWorkKey
} from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { ALInboundAcknowledgementEvidence } from '@shared/alm/inbound/control/al-inbound-acknowledgement-evidence.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import {
    EntityStatus,
    type Key,
    type ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { toTestALAckPayload } from '../../al-control-test-payloads.ts';
import {
    createInboundTestMessage,
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    restoreInboundWritesOnRetention,
    setNextInboundAdmissionParked
} from './inbound-runtime-test-fixture.ts';
import { ALWorkBatchTestObserver } from './work/al-work-batch-test-observer.ts';

describe('inbound durable effect worker lifecycle', () => {
    beforeEach(() =>
        onTestFinished(() => {
            vi.restoreAllMocks();
            vi.useRealTimers();
        })
    );

    it('retries persisted effects after a transient claim failure', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        const message = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: 'message', contextId: 'room' },
            toPeerId: 'receiver',
            typeId: 'chat',
            resource: { text: 'hello' }
        });
        await resources.admissionStore.commitBundle({
            admissionExpiresAtMs: null,
            senderId: message.id.senderId,
            observations: (await readAdmission(resources.admissionStore, message)).observations,
            mutations: [
                toMessageOwnerMutation(message, Number.MAX_SAFE_INTEGER),
                toCanonicalMessageMutation(message, Number.MAX_SAFE_INTEGER)
            ],
            durableEffects: [computeALInboundWorkEntry({
                signsForRecipient: false,
                carrier: 'ws',
                namespace: resources.admissionStore.namespace,
                observedAtMs: Date.now(),
                effectId: 'persisted-dispatch',
                expireAtTimestamp: Date.now() + 60_000,
                payload: { kind: 'dispatch-local', message: toALInboundMessageReference(message) }
            })]
        });
        const reserveEntries = resources.workQueue.reserveEntries.bind(resources.workQueue);
        let shouldFailClaim = true;
        vi.spyOn(resources.workQueue, 'reserveEntries').mockImplementation(async (input) => {
            if (shouldFailClaim) {
                shouldFailClaim = false;
                throw new Error('Admission backend temporarily unavailable');
            }
            return await reserveEntries(input);
        });
        const deliveredMessageIds: string[] = [];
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

            planIncomingMessage,
            dispatchInboxEntry: async (entry) => {
                deliveredMessageIds.push(decodePersistedALMessage(entry.resource).id.msgId);
            },
            sendControlMessages: async () => {},
            diagnostics: undefined
        });
        try {
            await runtime.ready();

            expect(deliveredMessageIds).toEqual([]);

            await expect.poll(() => deliveredMessageIds).toEqual([message.id.msgId]);
        }
        finally {
            await runtime.dispose();
        }
    });

    it('surfaces authoritative storage corruption that cannot be attributed to one queued message', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        vi.spyOn(resources.workQueue, 'readWorkPage').mockRejectedValue(
            new ALAdmissionCorruptionError('queuebox:page', new TypeError('invalid stored queue metadata'))
        );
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

            planIncomingMessage,
            dispatchInboxEntry: async () => {},
            sendControlMessages: async () => {},
            diagnostics: undefined
        });
        try {
            await expect(runtime.ready()).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        }
        finally {
            await runtime.dispose();
        }
    });

    it('marks corruption discovered during message delivery as NON_RETRYABLE', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        const message = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: { topicId: 'chat', resourceId: 'corrupt-delivery', contextId: 'room' },
                toPeerId: 'receiver',
                typeId: 'chat',
                resource: { text: 'hello' }
            }
        );
        await resources.admissionStore.commitBundle({
            admissionExpiresAtMs: null,
            senderId: message.id.senderId,
            observations: (await readAdmission(resources.admissionStore, message)).observations,
            mutations: [
                toMessageOwnerMutation(message, Number.MAX_SAFE_INTEGER),
                toCanonicalMessageMutation(message, Number.MAX_SAFE_INTEGER)
            ],
            durableEffects: [computeALInboundWorkEntry({
                signsForRecipient: false,
                carrier: 'ws',
                namespace: resources.admissionStore.namespace,
                observedAtMs: Date.now(),
                effectId: 'corrupt-delivery',
                expireAtTimestamp: Date.now() + 60_000,
                payload: { kind: 'dispatch-local', message: toALInboundMessageReference(message) }
            })]
        });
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

            planIncomingMessage,
            dispatchInboxEntry: async () => {
                throw new ALAdmissionCorruptionError(
                    'inbound:effect:corrupt-delivery',
                    new TypeError('invalid durable delivery')
                );
            },
            sendControlMessages: async () => {},
            diagnostics: undefined
        });
        try {
            await runtime.ready();
            const stored = await resources.workQueue.getItem(
                toALInboundWorkKey(resources.admissionStore.namespace, 'corrupt-delivery')
            );
            expect(stored).toMatchObject({ status: EntityStatus.NON_RETRYABLE, dequeueAudit: { attempts: 1, nextTs: undefined } });
        }
        finally {
            await runtime.dispose();
        }
    });

    // Retry exhaustion is terminal for the work owner whether or not the row still decodes.
    it.each([true, false])('finalizes exhausted work as NON_RETRYABLE when malformed is %s', async (malformed) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        const nowMs = Date.now();
        const work = computeALInboundWorkEntry({
            signsForRecipient: false,
            carrier: 'ws',
            namespace: resources.admissionStore.namespace,
            observedAtMs: nowMs - 20_000,
            expireAtTimestamp: nowMs + 120_000,
            effectId: 'exhausted-message',
            payload: { kind: 'release-buffered', trackKey: 'stream', seq: 1 }
        });
        await resources.workQueue.enqueue({
            ...work.entry,
            resource: malformed ? '{invalid-json' : work.entry.resource,
            status: EntityStatus.RESERVED,
            dequeueAudit: {
                attempts: 20,
                startTs: Temporal.Instant.fromEpochMilliseconds(nowMs - 10_001)
            }
        });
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

            planIncomingMessage,
            dispatchInboxEntry: async (entry) => {
                delivered.push(entry.key.resourceId);
            },
            sendControlMessages: async (messages) => {
                delivered.push(...messages.map((message) => message.id.msgId));
            },
            diagnostics: undefined
        });
        onTestFinished(() => runtime.dispose());
        await runtime.ready();
        expect(await resources.workQueue.getItem(work.entry.key)).toMatchObject({
            status: EntityStatus.NON_RETRYABLE,
            dequeueAudit: { attempts: 21, nextTs: undefined }
        });
        vi.setSystemTime(nowMs + 60_000);
        for (let cycle = 0; cycle < 6; cycle += 1) {
            await resources.queueEngine.runOnce();
        }
        expect(await resources.workQueue.getItem(work.entry.key)).toMatchObject({
            status: EntityStatus.NON_RETRYABLE,
            dequeueAudit: { attempts: 21, nextTs: undefined }
        });
        expect(delivered).toEqual([]);
    });

    it('rejects work missing its ingress source without blocking a valid sibling', async () => {
        const engine = new InboxOutboxEngine();
        onTestFinished(() => engine.stop());
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            queueEngine: engine,
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        const missingSource = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: 'missing-source', contextId: 'room' },
            toPeerId: 'receiver',
            typeId: 'chat',
            resource: {}
        });
        const work = computeALInboundWorkEntry({
            signsForRecipient: false,
            carrier: 'ws',
            namespace: resources.admissionStore.namespace,
            observedAtMs: Date.now(),
            expireAtTimestamp: Date.now() + 60_000,
            effectId: 'missing-source',
            payload: { kind: 'dispatch-local', message: toALInboundMessageReference(missingSource) }
        });
        // A surviving queue entry with lost provenance cannot regain authority by retrying.
        await resources.workQueue.enqueueIfAbsent(work.entry);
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

            planIncomingMessage,
            dispatchInboxEntry: async (entry) => {
                delivered.push(entry.key.resourceId);
            },
            sendControlMessages: async () => {},
            diagnostics: undefined
        });
        onTestFinished(() => runtime.dispose());
        const valid = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: 'valid-source', contextId: 'room' },
            toPeerId: 'receiver',
            typeId: 'chat',
            resource: {}
        });
        await runtime.admitIncomingMessage(valid, INBOUND_TEST_SOURCE);
        await expect.poll(async () => {
            await engine.runOnce();
            return resources.workQueue.getItem(work.entry.key);
        }).toMatchObject({ status: EntityStatus.NON_RETRYABLE, dequeueAudit: { attempts: 1, nextTs: undefined } });
        await expect.poll(async () => {
            await engine.runOnce();
            return delivered;
        }).toEqual(['valid-source']);
    });

    it.each(['corrupt', 'missing'] as const)('marks work referring to a %s buffered message as NON_RETRYABLE', async (failure) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        const message = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: 'buffered', contextId: 'room' },
            toPeerId: 'receiver',
            typeId: 'chat',
            resource: {}
        });
        await resources.admissionStore.commitBundle({
            admissionExpiresAtMs: null,
            senderId: 'sender',
            observations: (await readAdmission(resources.admissionStore, message)).observations,
            mutations: [],
            durableEffects: [computeALInboundWorkEntry({
                signsForRecipient: false,
                carrier: 'ws',
                namespace: resources.admissionStore.namespace,
                observedAtMs: Date.now(),
                effectId: `${failure}-buffered-release`,
                expireAtTimestamp: Date.now() + 60_000,
                payload: {
                    kind: 'release-buffered',
                    trackKey: 'chat:sender',
                    seq: 1
                }
            })]
        });
        if (failure === 'corrupt') {
            vi.spyOn(resources.admissionStore, 'readBufferedRelease').mockRejectedValue(
                new ALAdmissionCorruptionError(
                    'inbound:buffered:chat:sender:1',
                    new TypeError('invalid buffered message')
                )
            );
        }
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

            planIncomingMessage,
            dispatchInboxEntry: async () => {},
            sendControlMessages: async () => {},
            diagnostics: undefined
        });
        try {
            await runtime.ready();
            const stored = await resources.workQueue.getItem(
                toALInboundWorkKey(resources.admissionStore.namespace, `${failure}-buffered-release`)
            );
            expect(stored).toMatchObject({ status: EntityStatus.NON_RETRYABLE, dequeueAudit: { attempts: 1, nextTs: undefined } });
        }
        finally {
            await runtime.dispose();
        }
    });

    it('completes a replayed buffered release when retained progress proves delivery', async () => {
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        const store = resources.admissionStore;
        const delivered: string[] = [];
        const dependencies = {
            appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
            onOrderingSkip: () => {},
            readUpstreamPeerId: () => undefined,
            readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
            isRoutedPeerReady: () => false,
            isLayoutChildPeer: () => false,
            ...resources,
            carrier: 'ws' as const,
            orderingObserver: 'addressed' as const,
            receiptProofs: { kind: 'carrier-authenticated' as const },
            planIncomingMessage,
            dispatchInboxEntry: async (entry: ResourceEntry) => {
                delivered.push(decodePersistedALMessage(entry.resource).id.msgId);
            },
            sendControlMessages: async () => {},
            diagnostics: undefined
        };
        const runtime = new ALInboundMessageRuntime(dependencies);
        onTestFinished(() => runtime.dispose());
        const message = {
            ...newALUnicastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: { topicId: 'chat', resourceId: 'completed', contextId: 'room' },
                toPeerId: 'receiver',
                typeId: 'chat',
                resource: {}
            }),
            ordering: { orderingKey: 'stream', seq: 1 }
        };
        const trackKey = toALOrderingTrackKey(message)!;
        await runtime.admitIncomingMessage(message, INBOUND_TEST_SOURCE);
        await expect.poll(async () => (await store.readOrderedDelivery(trackKey, 2, 'addressed')).completedThrough).toBe(1);
        await runtime.dispose();
        expect(await store.readBufferedRelease({ trackKey, seq: 1, nowMs: Date.now() })).toBeUndefined();

        const work = computeALInboundWorkEntry({
            signsForRecipient: false,
            carrier: 'ws',
            namespace: store.namespace,
            observedAtMs: Date.now(),
            expireAtTimestamp: Date.now() + 60_000,
            effectId: 'replayed-release',
            payload: { kind: 'release-buffered', trackKey, seq: 1 }
        });
        await store.commitBundle({
            admissionExpiresAtMs: null,
            senderId: message.id.senderId,
            observations: (await readAdmission(store, message)).observations,
            mutations: [],
            durableEffects: [work]
        });
        const restarted = new ALInboundMessageRuntime({
            ...dependencies,
            ...createDefaultALInboundRuntimeResources({
                selfPeerId: 'receiver',
                toInboxEntry: (incoming) => QueueBoxUtilities.toResourceEntryFromMsg(incoming, 'inbox', Temporal.Now.instant()),
                stores: { admissionStore: store, workQueue: resources.workQueue }
            }),
            diagnostics: undefined
        });
        onTestFinished(() => restarted.dispose());
        await restarted.ready();
        await expect.poll(async () => (await resources.workQueue.getItem(work.entry.key))?.status).toBe(EntityStatus.COMPLETED);
        expect(delivered).toEqual([message.id.msgId]);
    });

    it('converges after a crash between the progress commit and the claim release', async () => {
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        const message = {
            ...newALUnicastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: { topicId: 'chat', resourceId: 'crash', contextId: 'room' },
                toPeerId: 'receiver',
                typeId: 'chat',
                resource: {}
            }),
            ordering: { orderingKey: 'stream', seq: 1 }
        };
        // The delivery commits its progress, then the process dies before the claim is released:
        // redelivery must converge on the retained progress instead of dispatching twice.
        const releaseEntries = resources.workQueue.releaseEntries.bind(resources.workQueue);
        let crashedKey: Key | undefined;
        vi.spyOn(resources.workQueue, 'releaseEntries').mockImplementation(async (releases) => {
            if (
                crashedKey === undefined &&
                releases.some((release) => release.disposition.status === EntityStatus.COMPLETED)
            ) {
                crashedKey = releases[0]!.entry.key;
                return await releaseEntries(
                    releases.map((release) => ({
                        entry: release.entry,
                        disposition: { status: EntityStatus.RETRY, delayMs: 1 }
                    }))
                );
            }
            return await releaseEntries(releases);
        });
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
            planIncomingMessage,
            dispatchInboxEntry: async (entry) => {
                delivered.push(decodePersistedALMessage(entry.resource).id.msgId);
            },
            sendControlMessages: async () => {},
            diagnostics: undefined
        });
        onTestFinished(() => runtime.dispose());

        await runtime.admitIncomingMessage(message, INBOUND_TEST_SOURCE);

        await expect.poll(() => crashedKey).toBeDefined();
        await expect.poll(async () => (await resources.workQueue.getItem(crashedKey!))?.status)
            .toBe(EntityStatus.COMPLETED);
        expect(delivered).toEqual([message.id.msgId]);
        expect((await resources.admissionStore.readOrderedDelivery(toALOrderingTrackKey(message)!, 2, 'addressed')).completedThrough)
            .toBe(1);
    });

    it('returns from admission without waiting for the delivery it committed', async () => {
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        const dispatchStarted = Promise.withResolvers<void>();
        const releaseDispatch = Promise.withResolvers<void>();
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
            planIncomingMessage,
            dispatchInboxEntry: async () => {
                dispatchStarted.resolve();
                await releaseDispatch.promise;
            },
            sendControlMessages: async () => {},
            diagnostics: undefined
        });
        onTestFinished(() => {
            releaseDispatch.resolve();
            return runtime.dispose();
        });
        const message = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: 'unawaited', contextId: 'room' },
            toPeerId: 'receiver',
            typeId: 'chat',
            resource: {}
        });

        const acceptance = await runtime.admitIncomingMessage(message, INBOUND_TEST_SOURCE);

        expect(acceptance.right).toEqual({ kind: 'admitted' });
        await dispatchStarted.promise;
        releaseDispatch.resolve();
    });

    it('returns from control admission without waiting for the delivery it committed', async () => {
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        const sendStarted = Promise.withResolvers<void>();
        const releaseSend = Promise.withResolvers<void>();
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
            planIncomingMessage,
            dispatchInboxEntry: async () => {},
            sendControlMessages: async () => {
                sendStarted.resolve();
                await releaseSend.promise;
            },
            diagnostics: undefined
        });
        onTestFinished(() => {
            releaseSend.resolve();
            return runtime.dispose();
        });
        await runtime.ready();

        // Retained control work gives the batch a delivery to hold, so the admission below must outlive it.
        const forwarded = computeALInboundWorkEntry({
            signsForRecipient: false,
            carrier: 'ws',
            namespace: resources.admissionStore.namespace,
            effectId: 'forwarded-control',
            observedAtMs: Date.now(),
            expireAtTimestamp: Date.now() + 60_000,
            payload: {
                kind: 'send-control',
                msg: newALAckControlMessage(
                    { v: 4, msgId: 'forwarded-ack', ts: 1, senderId: 'receiver', traceId: 'trace-al-inbound-effect-worker-lifecycle' },
                    toTestALAckPayload({
                        ackedMsgId: 'tracked-message',
                        originPeerId: 'sender',
                        logicalRecipientPeerId: 'receiver',
                        fromPeerId: 'receiver',
                        toPeerId: 'sender',
                        status: 'accepted',
                        observedAtEpochMs: 1,
                        carrier: 'ws'
                    })
                )
            }
        });
        await resources.workQueue.enqueueIfAbsent(forwarded.entry);
        const tracked = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: { topicId: 'chat', resourceId: 'tracked', contextId: 'room' },
                toPeerId: 'receiver',
                typeId: 'chat',
                resource: {}
            }
        );
        await seedTrackedAcknowledgement(resources.admissionStore, tracked);
        const ack = newALAckControlMessage(
            { v: 4, msgId: 'inbound-ack', ts: 1, senderId: 'sender', traceId: 'trace-al-inbound-effect-worker-lifecycle' },
            toTestALAckPayload({
                ackedMsgId: tracked.id.msgId,
                originPeerId: tracked.id.senderId,
                logicalRecipientPeerId: 'sender',
                fromPeerId: 'sender',
                toPeerId: 'receiver',
                status: 'accepted',
                observedAtEpochMs: 1,
                carrier: 'ws'
            })
        );

        const acceptance = await runtime.admitIncomingMessage(ack, INBOUND_TEST_SOURCE);

        expect(acceptance.right).toEqual({ kind: 'control', handled: true });
        await sendStarted.promise;
        releaseSend.resolve();
    });

    it('announces the upward ACK an acknowledgement writes even when it completes nothing', async () => {
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            queueEngine: new InboxOutboxEngine(),
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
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
            ...resources,
            planIncomingMessage,
            dispatchInboxEntry: async () => {},
            sendControlMessages: async (messages) => {
                controls.push(...messages);
            },
            diagnostics: undefined
        });
        onTestFinished(() => runtime.dispose());
        await runtime.ready();

        // The same retained row the committing admission above claims, behind the page the bootstrap
        // batch already read. No engine round is ever driven here, so only a commit's own
        // announcement can bring the batch that would claim it.
        const forwarded = computeALInboundWorkEntry({
            signsForRecipient: false,
            carrier: 'ws',
            namespace: resources.admissionStore.namespace,
            effectId: 'unannounced-control',
            observedAtMs: Date.now(),
            expireAtTimestamp: Date.now() + 60_000,
            payload: {
                kind: 'send-control',
                msg: newALAckControlMessage(
                    {
                        v: 4,
                        msgId: 'unannounced-ack',
                        ts: 1,
                        senderId: 'receiver',
                        traceId: 'trace-al-inbound-effect-worker-lifecycle'
                    },
                    toTestALAckPayload({
                        ackedMsgId: 'tracked-message',
                        originPeerId: 'sender',
                        logicalRecipientPeerId: 'receiver',
                        fromPeerId: 'receiver',
                        toPeerId: 'sender',
                        status: 'accepted',
                        observedAtEpochMs: 1,
                        carrier: 'ws'
                    })
                )
            }
        });
        await resources.workQueue.enqueueIfAbsent(forwarded.entry);
        const tracked = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: { topicId: 'chat', resourceId: 'partially-acknowledged', contextId: 'room' },
                toPeerId: 'receiver',
                typeId: 'chat',
                resource: {}
            }
        );
        // Two peers owe this obligation, so one peer's acknowledgement completes none of it; the relay still
        // forwards the recipient's own ACK upward at once, and that row is work the commit announces.
        await seedTrackedAcknowledgement(resources.admissionStore, tracked, ['sender', 'second-peer']);
        const ack = newALAckControlMessage(
            { v: 4, msgId: 'partial-ack', ts: 1, senderId: 'sender', traceId: 'trace-al-inbound-effect-worker-lifecycle' },
            toTestALAckPayload({
                ackedMsgId: tracked.id.msgId,
                originPeerId: tracked.id.senderId,
                logicalRecipientPeerId: 'sender',
                fromPeerId: 'sender',
                toPeerId: 'receiver',
                status: 'accepted',
                observedAtEpochMs: 1,
                carrier: 'ws'
            })
        );

        const acceptance = await runtime.admitIncomingMessage(ack, INBOUND_TEST_SOURCE);
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(acceptance.right).toEqual({ kind: 'control', handled: true });
        await expect.poll(() =>
            controls.map((control) => {
                const parsed = parseALControlMessage(control);
                return parsed?.type === 'ack' ? [parsed.payload.logicalRecipientPeerId, parsed.payload.status] : [];
            }).toSorted()
        ).toEqual([['receiver', 'accepted'], ['sender', 'accepted']]);
    });

    it('leaves retained work unclaimed when the conflicted admission it retained had already expired', async () => {
        let nowMs = Date.now();
        vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            queueEngine: new InboxOutboxEngine(),
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        const batches = new ALWorkBatchTestObserver();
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
            ...resources,
            planIncomingMessage,
            dispatchInboxEntry: async () => {},
            sendControlMessages: async (messages) => {
                controls.push(...messages);
            },
            diagnostics: Object.assign(() => {}, {
                acknowledgementCapture: { evidence: ALInboundAcknowledgementEvidence, batchObservations: batches.batchObservations }
            })
        });
        onTestFinished(() => runtime.dispose());
        await runtime.ready();
        await batches.waitForPublishedBatches();

        // The retained row of the pin above, behind the page the bootstrap batch already read. No
        // engine round is ever driven here, so only an announcement can bring the batch that claims it.
        const forwarded = computeALInboundWorkEntry({
            signsForRecipient: false,
            carrier: 'ws',
            namespace: resources.admissionStore.namespace,
            effectId: 'expired-retention-control',
            observedAtMs: nowMs,
            expireAtTimestamp: nowMs + 600_000,
            payload: {
                kind: 'send-control',
                msg: newALAckControlMessage(
                    {
                        v: 4,
                        msgId: 'expired-retention-ack',
                        ts: 1,
                        senderId: 'receiver',
                        traceId: 'trace-al-inbound-effect-worker-lifecycle'
                    },
                    toTestALAckPayload({
                        ackedMsgId: 'tracked-message',
                        originPeerId: 'sender',
                        logicalRecipientPeerId: 'receiver',
                        fromPeerId: 'receiver',
                        toPeerId: 'sender',
                        status: 'accepted',
                        observedAtEpochMs: 1,
                        carrier: 'ws'
                    })
                )
            }
        });
        await resources.workQueue.enqueueIfAbsent(forwarded.entry);
        const message = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: { topicId: 'chat', resourceId: 'expired-retention', contextId: 'room' },
                toPeerId: 'receiver',
                typeId: 'chat',
                resource: {},
                options: { ttlMs: 1_000 }
            }
        );
        // The losing attempt writes nothing, and the message outlives its own deadline before the
        // retention that would have kept it: `retainPending` rejects it and retains no row at all.
        vi.spyOn(resources.admissionStore, 'commitBundle').mockImplementationOnce(async () => {
            nowMs += 2_000;
            return 'conflict';
        });

        const acceptance = await runtime.admitIncomingMessage(message, INBOUND_TEST_SOURCE);
        await batches.waitForPublishedBatches();

        expect(acceptance.right).toEqual({ kind: 'not-admitted', reason: 'expired' });
        expect(controls).toEqual([]);
        expect((await resources.workQueue.getItem(forwarded.entry.key))?.status).toBe(EntityStatus.NEW);
    });

    it('dispatches a replayed admission in the batch its own commit schedules', async () => {
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            stores: createInboundTestStores({
                namespace: 'replayed-dispatch',
                storage: 'memory',
                observer: createPassThroughIndexedDbOperationObserver()
            }),
            effectWorkerId: 'al-inbound:replayed-dispatch'
        });
        await fixture.runtime.ready();
        // Every attempt's write of the arrival is lost, so the dispatch is the retained admission's replay's.
        restoreInboundWritesOnRetention(fixture.stores, setNextInboundAdmissionParked(fixture.stores.admissionStore));

        const acceptance = await fixture.runtime.admitIncomingMessage(
            createInboundTestMessage({ msgId: 'replayed-dispatch' }),
            INBOUND_TEST_SOURCE
        );

        expect(acceptance.right).toEqual({ kind: 'pending-admission' });
        // The replay runs inside a claim of the page that batch already read, so the dispatch it
        // commits is behind that page. The engine is never started and no round is ever executed
        // here: a batch this commit schedules is the only thing that can have claimed the dispatch.
        await expect.poll(() => fixture.delivered).toEqual(['dispatched']);
    });

    it('sends the control a replayed admission commits in the batch its own commit schedules', async () => {
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            queueEngine: new InboxOutboxEngine(),
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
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
            ...resources,
            planIncomingMessage,
            dispatchInboxEntry: async () => {},
            sendControlMessages: async (messages) => {
                controls.push(...messages);
            },
            diagnostics: undefined
        });
        onTestFinished(() => runtime.dispose());
        const tracked = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: { topicId: 'chat', resourceId: 'retained-control', contextId: 'room' },
                toPeerId: 'receiver',
                typeId: 'chat',
                resource: {}
            }
        );
        await seedTrackedAcknowledgement(resources.admissionStore, tracked);
        await resources.workQueue.enqueueIfAbsent(
            toRetainedControlAdmission(resources.admissionStore.namespace, tracked, Date.now())
        );

        await runtime.ready();

        // The replay runs inside a claim of the page that batch already read, so the acknowledgement
        // it commits is behind that page. The engine is never started and no round is ever executed
        // here: a batch this commit schedules is the only thing that can have claimed the send.
        await expect.poll(() => controls.map((control) => control.payload.typeId)).toHaveLength(1);
    });

    it('marks a buffered release without its canonical message NON_RETRYABLE instead of completing the work', async () => {
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        const store = resources.admissionStore;
        const buffered = {
            ...newALUnicastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: { topicId: 'chat', resourceId: 'second', contextId: 'room' },
                toPeerId: 'receiver',
                typeId: 'chat',
                resource: {}
            }),
            ordering: { orderingKey: 'stream', seq: 2 }
        };
        const read = await readAdmission(store, buffered);
        const trackKey = toALOrderingTrackKey(buffered)!;
        const work = computeALInboundWorkEntry({
            signsForRecipient: false,
            carrier: 'ws',
            namespace: store.namespace,
            observedAtMs: Date.now(),
            effectId: 'release-without-canonical-message',
            expireAtTimestamp: Date.now() + 60_000,
            payload: { kind: 'release-buffered', trackKey, seq: 2 }
        });
        // The ordering slot names a canonical message row that admission never wrote.
        await store.commitBundle({
            admissionExpiresAtMs: null,
            senderId: buffered.id.senderId,
            observations: read.observations,
            mutations: [{
                kind: 'set-buffered',
                snapshot: {
                    trackKey,
                    seq: 2,
                    msg: buffered,
                    plan: read.prePlan,
                    carrier: 'ws',
                    copyCarriers: [{ carrier: 'ws', ackToPeerId: buffered.id.senderId }],
                    completesThrough: 2
                },
                expireAtTimestamp: Date.now() + 60_000
            }],
            durableEffects: [work]
        });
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

            planIncomingMessage,
            dispatchInboxEntry: async (entry) => {
                delivered.push(decodePersistedALMessage(entry.resource).route.resourceId);
            },
            sendControlMessages: async () => {},
            diagnostics: undefined
        });
        onTestFinished(() => runtime.dispose());
        await runtime.ready();

        await expect.poll(async () => (await resources.workQueue.getItem(work.entry.key))?.status)
            .toBe(EntityStatus.NON_RETRYABLE);
        expect(delivered).toEqual([]);
    });

    it('wakes work admitted while a prior reservation is being finalized', async () => {
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        const finalizationStarted = Promise.withResolvers<void>();
        const releaseFinalization = Promise.withResolvers<void>();
        const releaseEntries = resources.workQueue.releaseEntries.bind(resources.workQueue);
        let paused = false;
        vi.spyOn(resources.workQueue, 'releaseEntries').mockImplementation(async (...args) => {
            const result = await releaseEntries(...args);
            if (!paused) {
                paused = true;
                finalizationStarted.resolve();
                await releaseFinalization.promise;
            }
            return result;
        });
        const deliveredMessageIds: string[] = [];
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

            planIncomingMessage,
            dispatchInboxEntry: async (entry) => {
                deliveredMessageIds.push(decodePersistedALMessage(entry.resource).id.msgId);
            },
            sendControlMessages: async () => {},
            diagnostics: undefined
        });
        const first = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: 'first', contextId: 'room' },
            toPeerId: 'receiver',
            typeId: 'chat',
            resource: {}
        });
        const second = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: 'second', contextId: 'room' },
            toPeerId: 'receiver',
            typeId: 'chat',
            resource: {}
        });
        try {
            const firstAdmission = runtime.admitIncomingMessage(first, INBOUND_TEST_SOURCE);
            await finalizationStarted.promise;
            const secondAdmission = await runtime.admitIncomingMessage(second, INBOUND_TEST_SOURCE);
            expect(secondAdmission.right).toEqual({ kind: 'admitted' });
            releaseFinalization.resolve();
            await firstAdmission;

            await expect.poll(() => deliveredMessageIds).toEqual([first.id.msgId, second.id.msgId]);
        }
        finally {
            releaseFinalization.resolve();
            await runtime.dispose();
        }
    });

    it('keeps one page read in flight when admission overlaps work advertisement', async () => {
        const engine = new InboxOutboxEngine();
        onTestFinished(() => engine.stop());
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            queueEngine: engine,
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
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

            planIncomingMessage,
            dispatchInboxEntry: async (entry) => {
                delivered.push(decodePersistedALMessage(entry.resource).id.msgId);
            },
            sendControlMessages: async () => {},
            diagnostics: undefined
        });
        const resumeRead = Promise.withResolvers<void>();
        onTestFinished(() => {
            resumeRead.resolve();
            return runtime.dispose();
        });
        await runtime.ready();
        const readStarted = Promise.withResolvers<void>();
        const admissionWoke = Promise.withResolvers<void>();
        const readPage = resources.workQueue.readWorkPage.bind(resources.workQueue);
        let activeReads = 0;
        let maximumReads = 0;
        let pauseNextRead = true;
        vi.spyOn(resources.workQueue, 'readWorkPage').mockImplementation(async (request) => {
            activeReads += 1;
            maximumReads = Math.max(maximumReads, activeReads);
            try {
                const page = await readPage(request);
                if (pauseNextRead) {
                    pauseNextRead = false;
                    readStarted.resolve();
                    await resumeRead.promise;
                }
                return page;
            }
            finally {
                activeReads -= 1;
            }
        });
        const wake = engine.wake.bind(engine);
        vi.spyOn(engine, 'wake').mockImplementation(() => {
            wake();
            admissionWoke.resolve();
        });
        const advertised = engine.runOnce();
        void advertised.catch(() => {});
        onTestFinished(async () => {
            const stopped = runtime.dispose();
            resumeRead.resolve();
            const outcomes = await Promise.allSettled([advertised, stopped]);
            for (const outcome of outcomes) {
                if (outcome.status === 'rejected') {
                    throw outcome.reason;
                }
            }
        });
        await readStarted.promise;
        const message = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: 'overlapping-read', contextId: 'room' },
            toPeerId: 'receiver',
            typeId: 'chat',
            resource: {}
        });
        const admission = runtime.admitIncomingMessage(message, INBOUND_TEST_SOURCE);
        void admission.catch(() => {});
        onTestFinished(async () => {
            const stopped = runtime.dispose();
            resumeRead.resolve();
            const outcomes = await Promise.allSettled([admission, stopped]);
            for (const outcome of outcomes) {
                if (outcome.status === 'rejected') {
                    throw outcome.reason;
                }
            }
        });
        await admissionWoke.promise;
        resumeRead.resolve();
        await Promise.all([advertised, admission]);
        await expect.poll(async () => {
            await engine.runOnce();
            return delivered;
        }).toEqual([message.id.msgId]);
        expect(maximumReads).toBe(1);

        // An external writer does not call this runtime's admission wakeup.
        for (let cycle = 0; cycle < 6; cycle += 1) {
            await engine.runOnce();
        }
        const external = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: 'external-work', contextId: 'room' },
            toPeerId: 'receiver',
            typeId: 'chat',
            resource: {}
        });
        const expireAtTimestamp = Math.max(
            Date.now() + 60_000,
            QueueBoxUtilities.toResourceEntryFromMsg(external, 'inbox', Temporal.Now.instant()).audit.expiryTs.epochMilliseconds
        );
        const store = resources.admissionStore;
        await store.commitBundle({
            admissionExpiresAtMs: null,
            senderId: external.id.senderId,
            observations: (await readAdmission(store, external)).observations,
            mutations: [
                toMessageOwnerMutation(external, expireAtTimestamp),
                toCanonicalMessageMutation(external, expireAtTimestamp)
            ],
            durableEffects: [computeALInboundWorkEntry({
                signsForRecipient: false,
                carrier: 'ws',
                namespace: store.namespace,
                effectId: 'externally-admitted-work',
                observedAtMs: Date.now(),
                expireAtTimestamp,
                payload: { kind: 'dispatch-local', message: toALInboundMessageReference(external) }
            })]
        });
        await expect.poll(async () => {
            await engine.runOnce();
            return delivered;
        }).toEqual([message.id.msgId, external.id.msgId]);
        expect(maximumReads).toBe(1);
    });

    it('cancels a pending retry on disposal and never restarts delivery', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        let attempts = 0;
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

            planIncomingMessage,
            dispatchInboxEntry: async () => {
                attempts += 1;
                throw new Error('Delivery temporarily unavailable');
            },
            sendControlMessages: async () => {},
            diagnostics: undefined
        });
        const message = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: 'message', contextId: 'room' },
            toPeerId: 'receiver',
            typeId: 'chat',
            resource: { text: 'hello' }
        });
        try {
            await runtime.admitIncomingMessage(message, INBOUND_TEST_SOURCE);
            await expect.poll(() => attempts).toBe(1);

            await runtime.dispose();
            vi.setSystemTime(Date.now() + 30_000);
            await resources.queueEngine.runOnce();
            await runtime.ready();
            await runtime.admitIncomingMessage(message, INBOUND_TEST_SOURCE);

            expect(attempts).toBe(1);
        }
        finally {
            await runtime.dispose();
        }
    });

    it.each(['exhaustion-read', 'work-claim'] as const)('fences disposal during %s and recovers unfinished work after restart', async (stage) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const resources = createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        });
        const store = resources.admissionStore;
        const message = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: stage, contextId: 'room' },
            toPeerId: 'receiver',
            typeId: 'chat',
            resource: {},
            options: { ttlMs: 60_000 }
        });
        const work = computeALInboundWorkEntry({
            signsForRecipient: false,
            carrier: 'ws',
            namespace: store.namespace,
            effectId: 'paused-delivery',
            observedAtMs: Date.now(),
            expireAtTimestamp: Date.now() + 60_000,
            payload: { kind: 'dispatch-local', message: toALInboundMessageReference(message) }
        });
        await store.commitBundle({
            admissionExpiresAtMs: null,
            senderId: message.id.senderId,
            observations: (await readAdmission(store, message)).observations,
            mutations: [
                toMessageOwnerMutation(message, Date.now() + 60_000),
                toCanonicalMessageMutation(message, Date.now() + 60_000)
            ],
            durableEffects: [work]
        });
        const operationStarted = Promise.withResolvers<void>();
        const resumeOperation = Promise.withResolvers<void>();
        if (stage === 'exhaustion-read') {
            const reserve = resources.workQueue.reserveRetryExhaustionFinalizations.bind(resources.workQueue);
            vi.spyOn(resources.workQueue, 'reserveRetryExhaustionFinalizations').mockImplementationOnce(async (...args) => {
                const result = await reserve(...args);
                operationStarted.resolve();
                await resumeOperation.promise;
                return result;
            });
        }
        else {
            const reserve = resources.workQueue.reserveEntries.bind(resources.workQueue);
            vi.spyOn(resources.workQueue, 'reserveEntries').mockImplementationOnce(async (request) => {
                const result = await reserve(request);
                operationStarted.resolve();
                await resumeOperation.promise;
                return result;
            });
        }
        const deliveredMessageIds: string[] = [];
        const dependencies = {
            appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
            onOrderingSkip: () => {},
            readUpstreamPeerId: () => undefined,
            readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
            isRoutedPeerReady: () => false,
            isLayoutChildPeer: () => false,
            ...resources,
            carrier: 'ws' as const,
            orderingObserver: 'addressed' as const,
            receiptProofs: { kind: 'carrier-authenticated' as const },
            planIncomingMessage,
            dispatchInboxEntry: async (entry: ResourceEntry) => {
                deliveredMessageIds.push(decodePersistedALMessage(entry.resource).id.msgId);
            },
            sendControlMessages: async () => {},
            diagnostics: undefined
        };
        const runtime = new ALInboundMessageRuntime(dependencies);
        onTestFinished(() => {
            resumeOperation.resolve();
            return runtime.dispose();
        });
        const ready = runtime.ready();
        void ready.catch(() => {});
        onTestFinished(async () => {
            const stopped = runtime.dispose();
            resumeOperation.resolve();
            const outcomes = await Promise.allSettled([ready, stopped]);
            for (const outcome of outcomes) {
                if (outcome.status === 'rejected') {
                    throw outcome.reason;
                }
            }
        });
        await operationStarted.promise;
        const disposing = runtime.dispose();
        void disposing.catch(() => {});
        onTestFinished(async () => {
            resumeOperation.resolve();
            await disposing;
        });
        resumeOperation.resolve();
        await ready;
        await disposing;
        await resources.queueEngine.runOnce();
        expect(deliveredMessageIds).toEqual([]);
        expect(await resources.workQueue.getItem(work.entry.key)).toMatchObject({
            status: stage === 'exhaustion-read' ? EntityStatus.NEW : EntityStatus.RETRY,
            dequeueAudit: { attempts: 0 }
        });

        // Disposal releases unstarted work immediately; restart need not wait for lease expiry.
        const restarted = new ALInboundMessageRuntime({
            ...dependencies,
            ...createDefaultALInboundRuntimeResources({
                selfPeerId: 'receiver',
                toInboxEntry: (incoming) => QueueBoxUtilities.toResourceEntryFromMsg(incoming, 'inbox', Temporal.Now.instant()),
                stores: { admissionStore: store, workQueue: resources.workQueue }
            }),
            diagnostics: undefined
        });
        onTestFinished(() => restarted.dispose());
        await restarted.ready();
        await expect.poll(() => deliveredMessageIds).toEqual([message.id.msgId]);
    });
});

function planIncomingMessage(
    message: ALMessage,
    source: ALInboundMessageRuntime.Source,
    observations: ALMessagePlanningObservations
): ALMessageHandlingPlan {
    return planALMessageHandling(message, {
        ...observations,
        selfPeerId: 'receiver',
        fromPeerId: source.kind === 'trusted-server' ? undefined : source.peerId,
        connectedPeerIds: ['sender'],
        groupMemberPeerIds: ['sender', 'receiver'],
        overlayNeighborPeerIds: []
    });
}

function toMessageOwnerMutation(message: ALMessage, expireAtTimestamp: number): ALInboundAdmissionMutation {
    return {
        kind: 'set-msg-owner',
        value: {
            msgId: message.id.msgId,
            senderId: message.id.senderId,
            source: {
                ...INBOUND_TEST_SOURCE,
                kind: 'ws-client',
                peerId: message.id.senderId,
                authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' }
            },
            supersedenceKey: null,
            deliveredLocally: true
        },
        expireAtTimestamp
    };
}

function toCanonicalMessageMutation(message: ALMessage, expireAtTimestamp: number): ALInboundAdmissionMutation {
    return {
        kind: 'set-inbound-message',
        value: { msgId: message.id.msgId, senderId: message.id.senderId, msg: message, retainUntilMs: expireAtTimestamp },
        expireAtTimestamp
    };
}

/** A retained `admit-control` row for the acknowledgement that completes a tracked message's pending ack. */
function toRetainedControlAdmission(namespace: string, tracked: ALMessage, observedAtMs: number): ResourceEntry {
    const expiresAtMs = observedAtMs + 60_000;
    const ack = newALAckControlMessage(
        { v: 4, msgId: 'retained-control-ack', ts: 1, senderId: 'sender', traceId: 'trace-al-inbound-effect-worker-lifecycle' },
        toTestALAckPayload({
            ackedMsgId: tracked.id.msgId,
            originPeerId: tracked.id.senderId,
            logicalRecipientPeerId: 'sender',
            fromPeerId: 'sender',
            toPeerId: 'receiver',
            status: 'accepted',
            observedAtEpochMs: 1,
            carrier: 'ws'
        })
    );
    return computeALInboundWorkEntry({
        signsForRecipient: false,
        carrier: 'ws',
        namespace,
        effectId: toALInboundPendingControlId(ack),
        observedAtMs,
        expireAtTimestamp: expiresAtMs,
        payload: { kind: 'admit-control', msg: ack, carrier: 'ws', expiresAtMs }
    }).entry;
}

/** The provenance an inbound acknowledgement needs: this peer forwarded the message and owes an ack. */
async function seedTrackedAcknowledgement(
    store: ALInboundAdmissionStore,
    message: ALMessage,
    expectedFromPeerIds: readonly string[] = ['sender']
): Promise<void> {
    const expireAtTimestamp = Date.now() + 60_000;
    const source = {
        ...INBOUND_TEST_SOURCE,
        kind: 'ws-client' as const,
        peerId: message.id.senderId,
        authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' }
    };
    const read = await readAdmission(store, message);
    const committed = await store.commitBundle({
        admissionExpiresAtMs: null,
        senderId: message.id.senderId,
        observations: read.observations,
        mutations: [{
            kind: 'set-msg-owner',
            value: {
                msgId: message.id.msgId,
                senderId: message.id.senderId,
                source,
                supersedenceKey: null,
                deliveredLocally: true
            },
            expireAtTimestamp
        }, {
            kind: 'set-control-pending',
            msgId: message.id.msgId,
            senderId: message.id.senderId,
            value: {
                kind: 'pending',
                value: {
                    toPeerId: 'upstream',
                    status: 'subtree-complete',
                    localReady: true,
                    expectedFromPeerIds: [...expectedFromPeerIds],
                    ackedFromPeerIds: [],
                    outsideAudiencePeerIds: [],
                    expireAtTimestamp,
                    carrier: 'ws'
                }
            },
            expireAtTimestamp
        }, {
            kind: 'set-control-owners',
            msgId: message.id.msgId,
            value: { ambiguous: false, values: [{ peerId: 'sender', senderId: message.id.senderId }] },
            expireAtTimestamp
        }],
        durableEffects: []
    });
    expect(committed).toBe('committed');
}

async function readAdmission(store: ALInboundAdmissionStore, message: ALMessage) {
    const source = {
        ...INBOUND_TEST_SOURCE,
        kind: 'ws-client' as const,
        peerId: message.id.senderId,
        authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' }
    };
    const nowMs = Date.now();
    return await store.readIncomingMessage({
        selfPeerId: 'receiver',
        orderingObserver: 'addressed',
        msg: message,
        source,
        nowMs,
        prePlan: planIncomingMessage(message, source, { nowMs })
    });
}
