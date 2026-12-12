import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend,
    type ALAdmissionMemoryState
} from '@shared/alm/al-admission-backend.ts';
import { decodeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import {
    ALAdmissionCorruptionError,
    ALInboundMessageRuntime,
    createALInboundAdmissionStore,
    createDefaultInMemoryALInboundRuntimeStores,
    newALAckControlMessage,
    newALMulticastMessage,
    normalizeALRuntimeStoreRetention,
    parseALControlMessage,
    planALMessageHandling,
    QueueBoxUtilities,
    type ALControlAcceptance,
    type ALInboundRuntimeStores,
    type ALMessage,
    type ALMessageHandlingPlan,
    type ResourceEntry
} from '@shared/mod.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import { loseInboundWritesFromNowOn, toInboundTestCompetingCommit } from './alm/inbound-runtime-test-fixture.ts';
import { readInboundTestAcknowledgements } from './alm/read-inbound-test-acknowledgements.ts';
import { waitForSettledALInboundWork } from './wait-for-al-inbound-work.ts';

import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { toTestALAckPayload } from '../al-control-test-payloads.ts';

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('ALInboundMessageRuntime', () => {
    it('buffers ordered gaps, emits negative controls, and releases buffered messages in order', async () => {
        const { runtime, dispatchedTexts, controlMessages, forwardedIds } = createInboundHarness();

        const seq2 = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-2',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'two'
                },
                options: {
                    seq: 2,
                    reliability: 'at-least-once',
                    ack: 'none',
                    qos: {
                        durability: {
                            algo: 'volatile'
                        }
                    }
                }
            }
        );
        const seq1 = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-1',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'one'
                },
                options: {
                    seq: 1,
                    reliability: 'at-least-once',
                    ack: 'none',
                    qos: {
                        durability: {
                            algo: 'volatile'
                        }
                    }
                }
            }
        );

        await runtime.admitIncomingMessage(seq2, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        await expect.poll(() => controlMessages.map((msg) => msg.payload.typeId)).toEqual(['al.control.nack.v5']);
        expect(dispatchedTexts).toEqual([]);

        await runtime.admitIncomingMessage(seq1, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        await expect.poll(() => dispatchedTexts).toEqual(['one', 'two']);
        expect(forwardedIds).toEqual([seq2.id.msgId, seq1.id.msgId]);
    });

    // The transport capability is reconciled at admission (not at the
    // forward executor): a disowned message records no forward effect and
    // its subtree ack collapses to an immediate delivered ack — never a
    // deferred ack that waits on a subtree that will not exist.
    it('acks delivered without forwarding when the transport disowns a message', async () => {
        const { runtime, controlMessages, forwardedIds, dispatchedTexts } = createInboundHarness(
            undefined,
            { canForwardMessage: () => false }
        );
        const msg = createOrderedMessage(1, 'kept-local', 'all-logical-recipients');

        await runtime.admitIncomingMessage(msg, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        await expect.poll(() => dispatchedTexts).toEqual(['kept-local']);
        await expect.poll(() => readAckPayloads(controlMessages)).toHaveLength(1);
        expect(forwardedIds).toEqual([]);
        const ackPayloads = readAckPayloads(controlMessages);
        expect(ackPayloads).toHaveLength(1);
        expect(ackPayloads[0]).toMatchObject({
            ackedMsgId: msg.id.msgId,
            toPeerId: 'peer-1',
            originPeerId: 'peer-1',
            logicalRecipientPeerId: 'self',
            status: 'delivered'
        });
    });

    // Pins an arrival that keeps writing past its bounded attempts, or drops the message once they are spent: the first
    // write loses to a real competing commit and the next two are lost too, so the third loss retains it.
    it('retains a write lost on each of its three attempts for fresh admission after runtime restart', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const admission = stores.admissionStore;
        const commitBundle = admission.commitBundle.bind(admission);
        const conflict = vi.spyOn(admission, 'commitBundle').mockImplementationOnce(async (bundle) => {
            expect(await commitBundle(toInboundTestCompetingCommit(bundle))).toBe('committed');
            return await commitBundle(bundle);
        });
        // Were the owner to write a fourth time, that write would be lost too; the count below pins that it does not.
        const restoreWrites = loseInboundWritesFromNowOn(admission);
        const first = createInboundHarness(stores);
        const enqueue = stores.workQueue.enqueueIfAbsent.bind(stores.workQueue);
        let disposal: Promise<void> | undefined;
        const retention = vi.spyOn(stores.workQueue, 'enqueueIfAbsent').mockImplementationOnce(async (entry) => {
            const stored = await enqueue(entry);
            disposal = first.runtime.dispose(); // Stop after durable retention, before its first claim.
            void disposal.catch(() => undefined);
            return stored;
        });
        const seq2 = { ...createOrderedMessage(2, 'two'), constraints: { expiresAtMs: Date.now() + 60_000 } };
        const source = { kind: 'ws-client' as const, peerId: 'peer-1', authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } };

        const queued = await first.runtime.admitIncomingMessage(seq2, source);
        expect(disposal).toBeDefined();
        await disposal;

        expect(queued.right).toEqual({ kind: 'pending-admission' });
        expect(conflict).toHaveBeenCalledTimes(3);
        expect(first.dispatchedTexts).toEqual([]);
        expect(first.forwardedIds).toEqual([]);
        expect(first.controlMessages).toEqual([]);
        const entry = await stores.workQueue.getItem(retention.mock.calls[0][0].key);
        expect(entry).toBeDefined();
        const pending = decodeALInboundWorkEntry(entry!, admission.namespace);
        expect(pending.entry.status).toBe(EntityStatus.NEW);
        expect(pending.payload).toEqual({ kind: 'admit-message', msg: decodePersistedALMessage(JSON.stringify(seq2)), source });
        expect(pending.expireAtTimestamp).toBe(seq2.constraints?.expiresAtMs);
        restoreWrites();
        retention.mockRestore();

        const restarted = createInboundHarness(stores);
        await restarted.runtime.ready();
        await expect.poll(() => restarted.forwardedIds).toEqual([seq2.id.msgId]);
        expect((await stores.workQueue.getItem(entry!.key))?.status).toBe(EntityStatus.COMPLETED);
        expect(restarted.dispatchedTexts).toEqual([]);
        expect(readAckPayloads(restarted.controlMessages)).toEqual([]);
        const seq1 = createOrderedMessage(1, 'one');
        const admitted = await restarted.runtime.admitIncomingMessage(seq1, source);

        expect(admitted.right).toEqual({ kind: 'admitted' });
        await expect.poll(() => restarted.dispatchedTexts).toEqual(['one', 'two']);
        expect(restarted.forwardedIds).toEqual([seq2.id.msgId, seq1.id.msgId]);
        const duplicate = await restarted.runtime.admitIncomingMessage(seq2, source);
        expect(duplicate.right).toEqual({ kind: 'duplicate', cause: 'dedup-row' });
        expect(restarted.dispatchedTexts).toEqual(['one', 'two']);
        expect(restarted.forwardedIds).toEqual([seq2.id.msgId, seq1.id.msgId]);
    });

    it('preserves persisted corruption discovered during normal inbound admission', async () => {
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const corruption = new ALAdmissionCorruptionError(
            'inbound:client:peer-1',
            new TypeError('invalid client admission state')
        );
        vi.spyOn(stores.admissionStore, 'readIncomingMessage').mockRejectedValue(corruption);
        const { runtime } = createInboundHarness(stores);

        await expect(runtime.admitIncomingMessage(
            createOrderedMessage(1, 'one'),
            { kind: 'ws-client', peerId: 'peer-1', authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } }
        ))
            .rejects.toBe(corruption);
    });

    it('delivers the same message id once for each sender when sender-scoped dedup is requested', async () => {
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const firstDeliveryStarted = Promise.withResolvers<void>();
        const releaseFirstDelivery = Promise.withResolvers<void>();
        const secondAdmissionCommitted = Promise.withResolvers<void>();
        const deliveredSenderIds: string[] = [];
        const commitBundle = stores.admissionStore.commitBundle.bind(stores.admissionStore);
        vi.spyOn(stores.admissionStore, 'commitBundle').mockImplementation(async (bundle) => {
            const status = await commitBundle(bundle);
            if (bundle.senderId === 'peer-2') {
                secondAdmissionCommitted.resolve();
            }
            return status;
        });
        const { runtime } = createInboundHarness(stores, {
            dispatchInboxEntry: async (entry) => {
                const message = decodePersistedALMessage(entry.resource);
                deliveredSenderIds.push(message.id.senderId);
                if (message.id.senderId === 'peer-1') {
                    firstDeliveryStarted.resolve();
                    await releaseFirstDelivery.promise;
                }
            }
        });
        const first = createSenderScopedDedupMessage('peer-1', 'first');
        const secondOriginal = createSenderScopedDedupMessage('peer-2', 'second');
        const second = {
            ...secondOriginal,
            id: {
                ...secondOriginal.id,
                msgId: first.id.msgId
            }
        };

        const firstAdmission = runtime.admitIncomingMessage(first, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });
        onTestFinished(async () => {
            releaseFirstDelivery.resolve();
            await firstAdmission;
        });
        await firstDeliveryStarted.promise;
        const secondAdmission = runtime.admitIncomingMessage(second, {
            kind: 'ws-client',
            peerId: 'peer-2',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });
        onTestFinished(async () => {
            releaseFirstDelivery.resolve();
            await secondAdmission;
        });
        await secondAdmissionCommitted.promise;
        releaseFirstDelivery.resolve();
        await Promise.all([firstAdmission, secondAdmission]);

        await expect.poll(() => deliveredSenderIds).toEqual(['peer-1', 'peer-2']);
    });

    // The next admission on the track extends the progress row's expiry; a completion fenced on that whole row
    // conflicted, and its work handed the delivered message to the application again.
    it('hands an ordered message to the application once when the next message of its track is admitted during its completion', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const first = createOrderedMessage(1, 'one');
        const trackKey = toALOrderingTrackKey(first)!;
        const completionRead = Promise.withResolvers<void>();
        const releaseCompletion = Promise.withResolvers<void>();
        const readBufferedRelease = stores.admissionStore.readBufferedRelease.bind(stores.admissionStore);
        vi.spyOn(stores.admissionStore, 'readBufferedRelease').mockImplementationOnce(async (input) => {
            const read = await readBufferedRelease(input);
            completionRead.resolve();
            await releaseCompletion.promise;
            return read;
        });
        onTestFinished(() => releaseCompletion.resolve());
        const { runtime, dispatchedTexts } = createInboundHarness(stores);
        const source: ALInboundMessageRuntime.Source = {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        };

        await runtime.admitIncomingMessage(first, source);
        await completionRead.promise;
        expect(dispatchedTexts).toEqual(['one']);
        vi.setSystemTime(Date.now() + 1_000);
        await runtime.admitIncomingMessage(createOrderedMessage(2, 'two'), source);
        releaseCompletion.resolve();

        await expect.poll(() => dispatchedTexts).toEqual(['one', 'two']);
        await waitForSettledALInboundWork(stores.workQueue);
        expect(dispatchedTexts).toEqual(['one', 'two']);
        expect((await stores.admissionStore.readOrderedDelivery(trackKey, 3)).completedThrough).toBe(2);
    });

    // A completion whose write lost its row versions answered `retry`, and its work handed the delivered message to
    // the application again; it now reads and decides again first.
    it('hands an ordered message to the application once when its completion\'s write loses to a concurrent write', async () => {
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const first = createOrderedMessage(1, 'one');
        const trackKey = toALOrderingTrackKey(first)!;
        vi.spyOn(stores.admissionStore, 'commitDeliveryCompletion').mockResolvedValueOnce('conflict');
        const { runtime, dispatchedTexts } = createInboundHarness(stores);

        await runtime.admitIncomingMessage(first, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        await expect.poll(async () => (await stores.admissionStore.readOrderedDelivery(trackKey, 2)).completedThrough)
            .toBe(1);
        await waitForSettledALInboundWork(stores.workQueue);
        expect(dispatchedTexts).toEqual(['one']);
    });

    it('retains a conflicted control admission as work the inbound worker completes', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const { backend, stores } = createInboundBackedStores(
            'al-inbound-runtime-test:conflicted-control',
            createInMemoryALAdmissionState()
        );
        const expireAtTimestamp = Date.now() + 300000;
        const original = createOrderedMessage(1, 'pending');
        const pendingMessage = { ...original, id: { ...original.id, msgId: 'missing-msg' } };
        const read = await stores.admissionStore.readIncomingMessage({
            selfPeerId: 'self',
            orderingObserver: 'addressed',
            msg: pendingMessage,
            source: { kind: 'ws-client', peerId: 'peer-1', authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } },
            nowMs: Date.now(),
            prePlan: planALMessageHandling(pendingMessage, { selfPeerId: 'self', nowMs: Date.now() })
        });
        await stores.admissionStore.commitBundle({
            admissionExpiresAtMs: null,
            senderId: 'peer-1',
            observations: read.observations,
            mutations: [{
                kind: 'set-msg-owner',
                value: {
                    msgId: 'missing-msg',
                    senderId: 'peer-1',
                    source: { kind: 'ws-client', peerId: 'peer-1', authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } },
                    supersedenceKey: null,
                    deliveredLocally: true
                },
                expireAtTimestamp
            }, {
                kind: 'set-control-pending',
                msgId: 'missing-msg',
                senderId: 'peer-1',
                expireAtTimestamp,
                value: {
                    kind: 'pending',
                    value: {
                        toPeerId: 'peer-1',
                        status: 'subtree-complete',
                        localReady: false,
                        expectedFromPeerIds: ['peer-2'],
                        ackedFromPeerIds: [],
                        outsideAudiencePeerIds: [],
                        carrier: 'ws'
                    }
                }
            }, {
                kind: 'set-control-owners',
                msgId: 'missing-msg',
                value: { ambiguous: false, values: [{ peerId: 'peer-2', senderId: 'peer-1' }] },
                expireAtTimestamp
            }],
            durableEffects: []
        });
        const commitBundle = stores.admissionStore.commitBundle.bind(stores.admissionStore);
        let attempts = 0;
        vi.spyOn(stores.admissionStore, 'commitBundle').mockImplementation(async (bundle) => {
            attempts += 1;
            return attempts === 1 ? 'conflict' : await commitBundle(bundle);
        });
        const { runtime, controlAcceptances } = createInboundHarness(stores);

        const control = newALAckControlMessage(
            { v: 4, msgId: 'control-missing-ack', ts: 1, senderId: 'peer-2', traceId: 'trace-al-inbound-message-runtime' },
            toTestALAckPayload({
                ackedMsgId: 'missing-msg',
                originPeerId: 'peer-1',
                logicalRecipientPeerId: 'peer-2',
                fromPeerId: 'peer-2',
                toPeerId: 'self',
                status: 'delivered',
                observedAtEpochMs: 1,
                carrier: 'ws'
            })
        );
        const pending = await runtime.admitIncomingMessage(control, {
            kind: 'ws-client',
            peerId: 'peer-2',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        // The conflicted attempt reports nothing to the local control listener; the worker owns the retry.
        expect(pending.right).toEqual({ kind: 'pending-admission' });
        expect(controlAcceptances).toEqual([]);
        await expect.poll(async () =>
            (await readInboundTestAcknowledgements({
                backend,
                namespace: stores.admissionStore.namespace,
                msgId: 'missing-msg',
                senderId: 'peer-1'
            })).acks.map((ack) => ack.fromPeerId)
        ).toEqual(['peer-2']);

        // The replayed admission owns the acceptance the conflicted attempt could not report.
        await expect.poll(() => controlAcceptances.map((acceptance) => acceptance.handled)).toEqual([true]);

        const redelivered = await runtime.admitIncomingMessage(control, {
            kind: 'ws-client',
            peerId: 'peer-2',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });
        expect(redelivered.right).toEqual({ kind: 'control', handled: false });
        expect(controlAcceptances.at(-1)).toEqual({ handled: false, completedPendingAcks: [] });
    });

    it('redelivers buffered work when a downstream ack changes its original pending receipt', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const baseAdmission = stores.admissionStore;
        const commitBundle = baseAdmission.commitBundle.bind(baseAdmission);
        const releaseCommitBlocked = Promise.withResolvers<void>();
        const releaseCommitReady = Promise.withResolvers<void>();
        const seq2 = createOrderedMessage(2, 'two', 'all-logical-recipients');
        const seq1 = createOrderedMessage(1, 'one');
        let didBlock = false;
        let releaseConflictObserved = false;

        vi.spyOn(baseAdmission, 'commitBundle').mockImplementation(async (bundle) => {
            const releasesSecondMessage = bundle.observations.buffered?.msg.id.msgId === seq2.id.msgId;
            if (!didBlock && releasesSecondMessage) {
                didBlock = true;
                releaseCommitReady.resolve();
                await releaseCommitBlocked.promise;
            }
            const result = await commitBundle(bundle);
            if (releasesSecondMessage && result === 'conflict') {
                releaseConflictObserved = true;
            }
            return result;
        });

        const { runtime, controlMessages, forwardedIds } = createInboundHarness(stores);

        await runtime.admitIncomingMessage(seq2, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });
        await expect.poll(() => forwardedIds).toEqual([seq2.id.msgId]);

        const pendingRelease = runtime.admitIncomingMessage(seq1, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });
        onTestFinished(async () => {
            releaseCommitBlocked.resolve();
            await pendingRelease;
        });
        await releaseCommitReady.promise;

        await runtime.admitIncomingMessage(
            newALAckControlMessage(
                { v: 4, msgId: 'control-release-ack', ts: 1, senderId: 'peer-2', traceId: 'trace-al-inbound-message-runtime' },
                toTestALAckPayload({
                    ackedMsgId: seq2.id.msgId,
                    originPeerId: 'peer-1',
                    logicalRecipientPeerId: 'peer-2',
                    fromPeerId: 'peer-2',
                    toPeerId: 'self',
                    status: 'delivered',
                    observedAtEpochMs: 1,
                    carrier: 'ws'
                })
            ),
            { kind: 'ws-client', peerId: 'peer-2', authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } }
        );

        releaseCommitBlocked.resolve();
        await pendingRelease;
        await expect.poll(() => releaseConflictObserved).toBe(true);
        vi.setSystemTime(Date.now() + 100);
        // The relay relays `peer-2`, confirms itself once its buffered copy is delivered, then ends its subtree.
        await expect.poll(() => readAckPayloads(controlMessages)).toHaveLength(3);

        const ackPayloads = readAckPayloads(controlMessages);

        expect(releaseConflictObserved).toBe(true);
        expect(ackPayloads.map((ack) => [ack.logicalRecipientPeerId, ack.status]).toSorted()).toEqual([
            ['peer-2', 'delivered'],
            ['self', 'accepted'],
            ['self', 'subtree-complete']
        ]);
        for (const ack of ackPayloads) {
            expect(ack).toMatchObject({ ackedMsgId: seq2.id.msgId, toPeerId: 'peer-1', originPeerId: 'peer-1' });
        }
        expect(forwardedIds).toEqual([seq2.id.msgId, seq1.id.msgId]);
    });
});

describe('ALInboundMessageRuntime logical acknowledgements', () => {
    it('waits for downstream acknowledgements before sending the deferred subtree ack upstream', async () => {
        const { runtime, controlMessages, forwardedIds, controlAcceptances } = createInboundHarness();

        const msg = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-ack',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'hello'
                },
                options: {
                    reliability: 'at-least-once',
                    ack: 'all-logical-recipients',
                    qos: {
                        durability: {
                            algo: 'volatile'
                        }
                    }
                }
            }
        );

        await runtime.admitIncomingMessage(msg, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        await expect.poll(() => forwardedIds).toEqual([msg.id.msgId]);
        // The relay delivered it, so it confirms itself at once; only its terminal ACK waits on its child.
        await expect.poll(() => readAckPayloads(controlMessages).map((ack) => [ack.logicalRecipientPeerId, ack.status]))
            .toEqual([['self', 'accepted']]);

        await runtime.admitIncomingMessage(
            newALAckControlMessage(
                { v: 4, msgId: 'control-subtree-ack', ts: 1, senderId: 'peer-2', traceId: 'trace-al-inbound-message-runtime' },
                toTestALAckPayload({
                    ackedMsgId: msg.id.msgId,
                    originPeerId: 'peer-1',
                    logicalRecipientPeerId: 'peer-2',
                    fromPeerId: 'peer-2',
                    toPeerId: 'self',
                    status: 'delivered',
                    observedAtEpochMs: 1,
                    carrier: 'ws'
                })
            ),
            { kind: 'ws-client', peerId: 'peer-2', authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } }
        );

        // One ACK relayed for the downstream recipient and the terminal ACK of the relay itself.
        await expect.poll(() => controlMessages).toHaveLength(3);
        expect(controlAcceptances).toHaveLength(1);

        const ackPayloads = readAckPayloads(controlMessages);
        // The child ACK is relayed as it arrives; the terminal ACK of the relay ends its subtree.
        expect(ackPayloads.map((ack) => [ack.logicalRecipientPeerId, ack.status]).toSorted()).toEqual([
            ['peer-2', 'delivered'],
            ['self', 'accepted'],
            ['self', 'subtree-complete']
        ]);
        for (const ack of ackPayloads) {
            expect(ack).toMatchObject({ ackedMsgId: msg.id.msgId, toPeerId: 'peer-1', originPeerId: 'peer-1' });
        }
    });

    it('sends an upstream receipt accepted while forwarding is still in progress', async () => {
        const forwardingStarted = Promise.withResolvers<void>();
        const releaseForwarding = Promise.withResolvers<void>();
        onTestFinished(() => releaseForwarding.resolve());
        const { runtime, controlMessages } = createInboundHarness(undefined, {
            forwardMessage: async () => {
                forwardingStarted.resolve();
                await releaseForwarding.promise;
            }
        });
        const msg = createOrderedMessage(1, 'one', 'all-logical-recipients');
        const admission = runtime.admitIncomingMessage(msg, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });
        await forwardingStarted.promise;
        const accepted = await runtime.admitIncomingMessage(
            newALAckControlMessage(
                { v: 4, msgId: 'control-drain-ack', ts: 1, senderId: 'peer-2', traceId: 'trace-al-inbound-message-runtime' },
                toTestALAckPayload({
                    ackedMsgId: msg.id.msgId,
                    originPeerId: 'peer-1',
                    logicalRecipientPeerId: 'peer-2',
                    fromPeerId: 'peer-2',
                    toPeerId: 'self',
                    status: 'delivered',
                    observedAtEpochMs: 1,
                    carrier: 'ws'
                })
            ),
            { kind: 'ws-client', peerId: 'peer-2', authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } }
        );
        expect(accepted.right).toEqual({ kind: 'control', handled: true });
        releaseForwarding.resolve();
        await admission;

        await expect.poll(() => readAckPayloads(controlMessages)).toHaveLength(3);
        expect(readAckPayloads(controlMessages)).toEqual(
            expect.arrayContaining(
                [['peer-2', 'delivered'], ['self', 'accepted'], ['self', 'subtree-complete']].map(([recipient, status]) =>
                    expect.objectContaining({
                        ackedMsgId: msg.id.msgId,
                        toPeerId: 'peer-1',
                        logicalRecipientPeerId: recipient,
                        status
                    })
                )
            )
        );
    });

    it('does not complete deferred subtree ack after the source message expires', async () => {
        let nowMs = Date.now();
        vi.spyOn(Date, 'now').mockImplementation(() => nowMs);

        const expiryStores = createDefaultInMemoryALInboundRuntimeStores();
        const { runtime, controlMessages, forwardedIds, controlAcceptances } = createInboundHarness(expiryStores);

        const msg = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-expiring-pending-ack',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'hello'
                },
                options: {
                    ttlMs: 10,
                    reliability: 'at-least-once',
                    ack: 'all-logical-recipients',
                    qos: {
                        durability: {
                            algo: 'volatile'
                        }
                    }
                }
            }
        );

        await runtime.admitIncomingMessage(msg, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        await expect.poll(() => forwardedIds).toEqual([msg.id.msgId]);
        await expect.poll(() => readAckPayloads(controlMessages).map((ack) => ack.status)).toEqual(['accepted']);

        nowMs += 100;
        await runtime.admitIncomingMessage(
            newALAckControlMessage(
                { v: 4, msgId: 'control-expired-ack', ts: 1, senderId: 'peer-2', traceId: 'trace-al-inbound-message-runtime' },
                toTestALAckPayload({
                    ackedMsgId: msg.id.msgId,
                    originPeerId: 'peer-1',
                    logicalRecipientPeerId: 'peer-2',
                    fromPeerId: 'peer-2',
                    toPeerId: 'self',
                    status: 'delivered',
                    observedAtEpochMs: 1,
                    carrier: 'ws'
                })
            ),
            { kind: 'ws-client', peerId: 'peer-2', authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } }
        );

        expect(controlAcceptances).toHaveLength(1);
        expect(controlAcceptances[0]?.completedPendingAcks).toEqual([]);
        expect(readAckPayloads(controlMessages).map((ack) => ack.status)).toEqual(['accepted']);
    });
});

describe('ALInboundMessageRuntime durable effects', () => {
    it('retries durable control effects after a transient send failure', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });

        // The gap's one report, its NACK (D1101), fails in the round of the batch and again when its claim then sends it
        // alone.
        let nackFailuresLeft = 2;
        const attemptedControls: string[][] = [];
        const sentControls: ALMessage[] = [];
        const { runtime } = createInboundHarness(
            createDefaultInMemoryALInboundRuntimeStores(),
            {
                sendControlMessages: async (msgs) => {
                    attemptedControls.push(msgs.map((msg) => msg.payload.typeId).sort());
                    if (nackFailuresLeft > 0 && msgs.some((msg) => parseALControlMessage(msg)?.type === 'nack')) {
                        nackFailuresLeft -= 1;
                        throw new Error('temporary nack failure');
                    }
                    sentControls.push(...msgs);
                }
            }
        );

        await runtime.admitIncomingMessage(
            createOrderedMessage(2, 'two'),
            { kind: 'ws-client', peerId: 'peer-1', authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } }
        );

        // The round failed, and so did the claim that answered for the NACK alone; the claim waits for its retry.
        await expect.poll(() => attemptedControls).toEqual([['al.control.nack.v5'], ['al.control.nack.v5']]);
        expect(sentControls).toEqual([]);

        vi.setSystemTime(Date.now() + 100);

        await expect.poll(() => sentControls.map((msg) => msg.payload.typeId)).toEqual(['al.control.nack.v5']);
    });

    it('settles each control of a round on its own: an overloaded copy\'s request goes out while its failed NACK waits for its retry', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });

        // The NACK fails in the round of the batch and again when its claim then sends it alone.
        let nackFailuresLeft = 2;
        const attemptedControls: string[][] = [];
        const sentControls: ALMessage[] = [];
        const { runtime } = createInboundHarness(
            createDefaultInMemoryALInboundRuntimeStores(),
            {
                overloaded: true,
                sendControlMessages: async (msgs) => {
                    attemptedControls.push(msgs.map((msg) => msg.payload.typeId).sort());
                    if (nackFailuresLeft > 0 && msgs.some((msg) => parseALControlMessage(msg)?.type === 'nack')) {
                        nackFailuresLeft -= 1;
                        throw new Error('temporary nack failure');
                    }
                    sentControls.push(...msgs);
                }
            }
        );

        await runtime.admitIncomingMessage(
            createOrderedMessage(2, 'two'),
            { kind: 'ws-client', peerId: 'peer-1', authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } }
        );

        // The round carried both and failed; each claim then answered for its own message alone, so the request went
        // out and only the claim of the NACK waits for its retry.
        await expect.poll(() => sentControls.map((msg) => msg.payload.typeId)).toEqual(['al.control.repair.v3']);
        expect(attemptedControls[0]).toEqual(['al.control.nack.v5', 'al.control.repair.v3']);
        expect(parseALControlMessage(sentControls[0]!)?.payload).toMatchObject({ reason: 'missing-seq' });

        vi.setSystemTime(Date.now() + 100);

        await expect.poll(() => sentControls.map((msg) => msg.payload.typeId)).toEqual([
            'al.control.repair.v3',
            'al.control.nack.v5'
        ]);
        expect(parseALControlMessage(sentControls[1]!)?.payload).toMatchObject({ reason: 'overloaded' });
    });

    it('retries durable local dispatch after a transient handler failure', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });

        const delivered: string[] = [];
        let attempts = 0;
        const msg = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-dispatch',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'hello'
                },
                options: {
                    qos: {
                        durability: {
                            algo: 'volatile'
                        }
                    }
                }
            }
        );
        const { runtime } = createInboundHarness(
            createDefaultInMemoryALInboundRuntimeStores(),
            {
                dispatchInboxEntry: async (entry) => {
                    const parsed = decodePersistedALMessage(entry.resource);
                    attempts += 1;
                    if (attempts === 1) {
                        throw new Error('temporary dispatch failure');
                    }
                    delivered.push(parsed.id.msgId);
                }
            }
        );

        await runtime.admitIncomingMessage(msg, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        expect(delivered).toEqual([]);

        vi.setSystemTime(Date.now() + 100);

        await expect.poll(() => delivered).toEqual([msg.id.msgId]);
    });

    it('does not retry durable local dispatch after the message expires', async () => {
        let nowMs = Date.now();
        vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
        const expiryStores = createDefaultInMemoryALInboundRuntimeStores();

        const delivered: string[] = [];
        let attempts = 0;
        const msg = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-expiring-dispatch',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'expires'
                },
                options: {
                    ttlMs: 10,
                    qos: {
                        durability: {
                            algo: 'volatile'
                        }
                    }
                }
            }
        );
        const { runtime } = createInboundHarness(
            expiryStores,
            {
                dispatchInboxEntry: async (entry) => {
                    const parsed = decodePersistedALMessage(entry.resource);
                    attempts += 1;
                    if (attempts === 1) {
                        // The failing attempt outlives the message deadline; the retry must not deliver it.
                        nowMs += 30_000;
                        throw new Error('temporary dispatch failure');
                    }
                    delivered.push(parsed.id.msgId);
                }
            }
        );

        await runtime.admitIncomingMessage(msg, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        await expect.poll(() => attempts).toBe(1);

        await waitForSettledALInboundWork(expiryStores.workQueue);

        expect(delivered).toEqual([]);
        expect(attempts).toBe(1);
    });

    it('drops buffered ordered messages once normalized qos expiry has elapsed', async () => {
        vi.useFakeTimers();

        const { runtime, dispatchedTexts } = createInboundHarness();
        const seq2 = {
            ...createOrderedMessage(2, 'two'),
            constraints: undefined,
            qos: {
                expiry: {
                    algo: 'expires-at' as const,
                    opts: {
                        expiresAtMs: Date.now() + 10
                    }
                }
            }
        };
        const seq1 = createOrderedMessage(1, 'one');

        await runtime.admitIncomingMessage(seq2, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });
        await vi.advanceTimersByTimeAsync(30_000);
        await runtime.admitIncomingMessage(seq1, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        await vi.advanceTimersByTimeAsync(30_000);
        expect(dispatchedTexts).toEqual(['one']);
    });

    it('replays persisted durable effects after runtime restart', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });

        const persistence = createInboundPersistenceFixture();
        const stores = persistence.openStores();
        const runtime1 = createInboundHarness(
            stores,
            {
                sendControlMessages: async () => {
                    throw new Error('offline');
                }
            }
        ).runtime;

        await runtime1.admitIncomingMessage(
            createOrderedMessage(2, 'two'),
            { kind: 'ws-client', peerId: 'peer-1', authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } }
        );
        await runtime1.dispose();

        const { runtime: runtime2, controlMessages } = createInboundHarness(
            persistence.openStores()
        );
        await runtime2.ready();
        vi.setSystemTime(Date.now() + 100);

        await expect.poll(() => controlMessages.map((msg) => msg.payload.typeId)).toEqual(['al.control.nack.v5']);
    });

    it('replays completed pending acks from control-message acceptance after restart', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });

        const persistence = createInboundPersistenceFixture();
        const stores = persistence.openStores();
        const forwardedIds: string[] = [];
        const runtime1 = createInboundHarness(
            stores,
            {
                sendControlMessages: async () => {
                    throw new Error('upstream offline');
                },
                forwardMessage: async ({ msg }) => {
                    forwardedIds.push(msg.id.msgId);
                }
            }
        ).runtime;

        const msg = createOrderedMessage(1, 'one', 'all-logical-recipients');
        await runtime1.admitIncomingMessage(msg, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });
        await expect.poll(() => forwardedIds).toEqual([msg.id.msgId]);

        await runtime1.admitIncomingMessage(
            newALAckControlMessage(
                { v: 4, msgId: 'control-restart-ack', ts: 1, senderId: 'peer-2', traceId: 'trace-al-inbound-message-runtime' },
                toTestALAckPayload({
                    ackedMsgId: msg.id.msgId,
                    originPeerId: 'peer-1',
                    logicalRecipientPeerId: 'peer-2',
                    fromPeerId: 'peer-2',
                    toPeerId: 'self',
                    status: 'delivered',
                    observedAtEpochMs: 1,
                    carrier: 'ws'
                })
            ),
            { kind: 'ws-client', peerId: 'peer-2', authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } }
        );
        // The offline send releases all three acknowledgement rows for retry before the restart. A runtime
        // disposed while its batch still holds a claim leaves that row reserved until its lease ends,
        // which the frozen clock never reaches.
        await expect.poll(() => countWorkRowsWithStatus(stores.workQueue, EntityStatus.RETRY)).toBe(3);
        await runtime1.dispose();

        const { runtime: runtime2, controlMessages } = createInboundHarness(
            persistence.openStores()
        );
        await runtime2.ready();
        vi.setSystemTime(Date.now() + 100);

        await expect.poll(() => readAckPayloads(controlMessages)).toHaveLength(3);
        const ackPayloads = readAckPayloads(controlMessages);

        // The relay's own ACK, the child ACK relayed as it arrived, and the terminal ACK that ends its subtree.
        expect(ackPayloads.map((ack) => [ack.logicalRecipientPeerId, ack.status]).toSorted()).toEqual([
            ['peer-2', 'delivered'],
            ['self', 'accepted'],
            ['self', 'subtree-complete']
        ]);
        for (const ack of ackPayloads) {
            expect(ack).toMatchObject({ ackedMsgId: msg.id.msgId, toPeerId: 'peer-1', originPeerId: 'peer-1' });
        }
    });
});

interface InboundHarnessOverrides {
    readonly dispatchInboxEntry?: (
        entry: ResourceEntry,
        plan?: ALMessageHandlingPlan
    ) => Promise<void>;
    readonly sendControlMessages?: (msgs: readonly ALMessage[]) => Promise<void>;
    readonly forwardMessage?: (input: ALInboundMessageRuntime.ForwardMessageInputDto) => Promise<void>;
    readonly canForwardMessage?: (msg: ALMessage) => boolean;
    /**
     * True: the node is overloaded by the time it plans a copy it read, so a final plan refuses the copy `overloaded`;
     * absent, no plan is.
     */
    readonly overloaded?: boolean;
}

interface InboundHarness {
    readonly runtime: ALInboundMessageRuntime;
    readonly dispatchedTexts: string[];
    readonly controlMessages: ALMessage[];
    readonly forwardedIds: string[];
    readonly controlAcceptances: ALControlAcceptance[];
}

function createInboundHarness(
    stores = createDefaultInMemoryALInboundRuntimeStores(),
    overrides: InboundHarnessOverrides = {}
): InboundHarness {
    const dispatchedTexts: string[] = [];
    const controlMessages: ALMessage[] = [];
    const forwardedIds: string[] = [];
    const controlAcceptances: ALControlAcceptance[] = [];

    const runtime = new ALInboundMessageRuntime({
        ...createDefaultALInboundRuntimeResources({
            selfPeerId: 'self',
            stores,
            toInboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'inbox', Temporal.Now.instant())
        }),
        readUpstreamPeerId: () => undefined,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        isRoutedPeerReady: () => false,
        isLayoutChildPeer: () => false,
        receiptProofs: { kind: 'carrier-authenticated' },
        orderingObserver: 'addressed',
        carrier: 'ws',
        planIncomingMessage: (msg, source, observations) => {
            const plan = planALMessageHandling(msg, {
                selfPeerId: 'self',
                fromPeerId: source.kind === 'trusted-server' ? undefined : source.peerId,
                connectedPeerIds: ['peer-1', 'peer-2'],
                groupMemberPeerIds: ['self', 'peer-1', 'peer-2'],
                overlayNeighborPeerIds: ['peer-2'],
                ...observations
            });
            return overrides.overloaded === true && observations.orderingObservation !== undefined
                ? toOverloadedPlan(plan, msg.id.senderId)
                : plan;
        },
        dispatchInboxEntry: overrides.dispatchInboxEntry ?? (async (
            entry: ResourceEntry,
            _plan?: ALMessageHandlingPlan
        ) => {
            dispatchedTexts.push(toDeliveredMessageText(entry));
        }),
        sendControlMessages: overrides.sendControlMessages ?? (async (msgs) => {
            controlMessages.push(...msgs);
        }),
        onControlMessage: async (_msg, acceptance) => {
            controlAcceptances.push(acceptance);
        },
        forwardMessage: overrides.forwardMessage ?? (async ({ msg }) => {
            forwardedIds.push(msg.id.msgId);
        }),
        canForwardMessage: overrides.canForwardMessage,
        diagnostics: undefined
    });
    onTestFinished(() => runtime.dispose());

    return {
        runtime,
        dispatchedTexts,
        controlMessages,
        forwardedIds,
        controlAcceptances
    };
}

function toDeliveredMessageText(entry: ResourceEntry): string {
    const msg = decodePersistedALMessage(entry.resource);
    return decodeMessageText(JSON.parse(msg.payload.resource)) ?? msg.id.msgId;
}

function decodeMessageText(payload: unknown): string | undefined {
    const text = typeof payload === 'object' && payload !== null && 'text' in payload ? payload.text : undefined;
    if (text !== undefined && typeof text !== 'string') {
        throw new TypeError('Test message text must be a string');
    }
    return text;
}

async function countWorkRowsWithStatus(
    workQueue: ALInboundRuntimeStores['workQueue'],
    status: EntityStatus
): Promise<number> {
    const rows = await Promise.all((await workQueue.getAllKeys()).map(async (key) => await workQueue.getItem(key)));
    return rows.filter((row) => row?.status === status).length;
}

function readAckPayloads(messages: readonly ALMessage[]) {
    return messages.flatMap((message) => {
        const parsed = parseALControlMessage(message);
        return parsed?.type === 'ack' ? [parsed.payload] : [];
    });
}

/** `plan` as a node overloaded by the time it plans the copy refuses it: `overloaded`, delivering nothing. */
function toOverloadedPlan(plan: ALMessageHandlingPlan, senderId: string): ALMessageHandlingPlan {
    return {
        ...plan,
        dropReason: 'Node overloaded and congestion policy rejects handling',
        dropReasonCode: 'overloaded',
        localDelivery: { ...plan.localDelivery, enabled: false, deferred: false },
        nack: { enabled: true, toPeerId: senderId, reason: 'overloaded', missingRanges: [] },
        repair: { enabled: false, algo: 'none' }
    };
}

function createOrderedMessage(
    seq: number,
    text: string,
    ack: 'none' | 'all-logical-recipients' = 'none'
) {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'peer-1',
            route: {
                topicId: 'chat',
                resourceId: `msg-${seq}`,
                contextId: 'group-1'
            },
            groupRef: groupRef('group-1'),
            typeId: 'chat.message.v1',
            resource: {
                text
            },
            options: {
                seq,
                reliability: 'at-least-once',
                ack,
                qos: {
                    durability: {
                        algo: 'volatile'
                    }
                }
            }
        }
    );
}

function createSenderScopedDedupMessage(senderId: string, text: string): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId,
            route: {
                topicId: 'chat',
                resourceId: `msg-${senderId}`,
                contextId: 'group-1'
            },
            groupRef: groupRef('group-1'),
            typeId: 'chat.message.v1',
            resource: { text },
            options: {
                ack: 'none',
                qos: {
                    dedup: { algo: 'msg-id+sender' },
                    durability: { algo: 'volatile' }
                }
            }
        }
    );
}

interface InboundBackedStores {
    readonly backend: InMemoryAdmissionBackend;
    readonly stores: ALInboundRuntimeStores;
}

/** Inbound stores whose backend the caller keeps: to reopen them, or to read a row the store wrote. */
function createInboundBackedStores(namespace: string, state: ALAdmissionMemoryState): InboundBackedStores {
    const backend = new InMemoryAdmissionBackend(state, Date.now);
    return {
        backend,
        stores: {
            admissionStore: createALInboundAdmissionStore({
                nowMs: Date.now,
                namespace,
                backend,
                orderingTrackTtlMs: 5 * 60_000,
                supersedenceTrackTtlMs: 5 * 60_000,
                retention: normalizeALRuntimeStoreRetention(),
                maxOrderingTracks: undefined,
                maxDeliveredMarkers: undefined
            }),
            workQueue: backend.workQueue
        }
    };
}

function createInboundPersistenceFixture() {
    const state = createInMemoryALAdmissionState();
    return {
        openStores(): ALInboundRuntimeStores {
            return createInboundBackedStores('al-inbound-runtime-test:retained', state).stores;
        }
    };
}

function groupRef(groupId: string): GroupRef {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId
    };
}
