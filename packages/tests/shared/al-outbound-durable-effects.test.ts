import { Temporal } from '@js-temporal/polyfill';
import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { createTestALOutboundControlAdmission } from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import { ALAdmissionBackendConflictError } from '@shared/alm/ALAdmissionBackendConflictError.ts';
import { toALOutboundMessageReference } from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import type { ALOutboundSettledSendResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundWorkType } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { AL_OUTBOUND_COMMIT_ATTEMPTS } from '@shared/alm/outbound/control/al-outbound-control-admission.ts';
import { toALOutboundEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { toALOutboundPreparedFingerprint } from '@shared/alm/outbound/to-al-outbound-prepared-fingerprint.ts';
import { toGroupPresencePublicationKey } from '@shared/api/group-presence/to-group-presence-publication-key.ts';
import {
    ALOutboundMessageRuntime,
    EntityStatus,
    InboxOutboxEngine,
    InMemoryQueueBox,
    newALAckControlMessage,
    newALNackControlMessage,
    newALRepairControlMessage,
    newALServerControlMessage,
    type ResourceEntry
} from '@shared/mod.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    enqueueOutboundOrThrow,
    holdOutboundClaims,
    OUTBOUND_LEASE_RECOVERY_BOUND_MS,
    peekOutboundWorkReadyAt,
    readOutboundTestAdmission,
    reserveOutbox,
    type OutboundTestStores
} from './alm/outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from './alm/outbound-test-payload.ts';
import { createAvailablePublicationCryptoFixture } from './signature/publication-crypto-fixtures.ts';
import { waitForSettledOutboundWork } from './wait-for-al-outbound-work.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../al-control-test-payloads.ts';
import { toTestALOutboundControlAdmission } from './alm/to-test-al-outbound-control-admission.ts';

interface UndrainedOutboundRuntime {
    readonly runtime: ALOutboundMessageRuntime<OutboundTestPayload>;
    readonly claimedCounts: number[];
}

describe('AL outbound durable effect lifecycle', () => {
    beforeEach(() => {
        onTestFinished(() => {
            vi.useRealTimers();
            vi.unstubAllGlobals();
            vi.restoreAllMocks();
        });
    });

    it('does not send when the deadline passes during the receipt read', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(1_000);
        const stores = createDefaultOutboundTestStores();
        const send = vi.fn(async () => ({ status: 'sent' as const, submissionAttempted: true }));
        const readSendGuards = stores.admissionStore.readSendGuards.bind(stores.admissionStore);
        vi.spyOn(stores.admissionStore, 'readSendGuards').mockImplementation(async (message, kind) => {
            const guards = await readSendGuards(message, kind);
            vi.setSystemTime(2_000);
            return guards;
        });
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: send,
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }]
            })
        });
        await runtime.enqueueIfAbsent(createOutboundMessage('expires-during-receipt-read', { ttlMs: 1_000 }));
        await waitForSettledOutboundWork(stores.workQueue, stores.admissionStore.namespace);
        expect(send).not.toHaveBeenCalled();
        expect(await peekOutboundWorkReadyAt(stores.workQueue, stores.admissionStore.namespace)).toBeUndefined();
    });

    it('recovers a retained send when its claim release fails after native settlement', async () => {
        vi.useFakeTimers();
        const stores = createDefaultOutboundTestStores();
        const settlement = Promise.withResolvers<ALOutboundSettledSendResult>();
        const sent: string[] = [];
        failFirstCompletedRelease(stores);
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: async (prepared) => {
                sent.push(String(prepared.msgId));
                return sent.length === 1 ? { status: 'queued', settled: settlement.promise } : { status: 'sent', submissionAttempted: true };
            },
            planOutgoingMessage: (msg) => ({
                msg: msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }]
            })
        });
        onTestFinished(() => settlement.resolve({ status: 'cancelled', submissionAttempted: false }));
        const message = createOutboundMessage('retained-completion-failure');
        await runtime.enqueueIfAbsent(message);
        settlement.resolve({ status: 'sent', submissionAttempted: true });
        await vi.advanceTimersByTimeAsync(0);
        const retryAt = await peekOutboundWorkReadyAt(stores.workQueue, stores.admissionStore.namespace);
        if (retryAt === undefined) {
            throw new Error('Completion failure must retain retryable work');
        }
        expect(retryAt).toBeGreaterThan(Date.now());
        await vi.advanceTimersByTimeAsync(retryAt - Date.now() + OUTBOUND_LEASE_RECOVERY_BOUND_MS);
        expect(sent).toEqual([message.id.msgId, message.id.msgId]);
        expect(await peekOutboundWorkReadyAt(stores.workQueue, stores.admissionStore.namespace)).toBeUndefined();
    });

    it.each(['cancelled', 'expired', 'superseded'] as const)('does not retry a retained send after %s settlement', async (status) => {
        vi.useFakeTimers();
        const stores = createDefaultOutboundTestStores();
        const settlement = Promise.withResolvers<ALOutboundSettledSendResult>();
        const attempts: string[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: async (prepared) => {
                attempts.push(String(prepared.msgId));
                return { status: 'queued', settled: settlement.promise };
            },
            planOutgoingMessage: (msg) => ({
                msg: msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }]
            })
        });
        onTestFinished(() => settlement.resolve({ status: 'cancelled', submissionAttempted: false }));
        const message = createOutboundMessage(`retained-${status}`);
        await runtime.enqueueIfAbsent(message);
        settlement.resolve({ status, submissionAttempted: false });
        await vi.advanceTimersByTimeAsync(10_001);
        expect(attempts).toEqual([message.id.msgId]);
        expect(await peekOutboundWorkReadyAt(stores.workQueue, stores.admissionStore.namespace)).toBeUndefined();
    });

    it('drains committed send effects after a restart when the first runtime crashes before drain', async () => {
        const sent: Array<OutboundTestPayload> = [];
        const stores = createDefaultOutboundTestStores();
        const msg = createOutboundMessage('msg-crash-before-drain');
        const claims = holdOutboundClaims(stores);
        const { runtime: runtime1, claimedCounts } = createUndrainedOutboundRuntime(
            stores,
            async (prepared, phase) => {
                sent.push({ ...prepared, phase });

                return { status: 'sent' as const, submissionAttempted: true };
            }
        );

        await enqueueOutboundOrThrow(runtime1, msg);
        await expect.poll(() => claimedCounts.length).toBeGreaterThanOrEqual(2);
        await runtime1.dispose();

        expect(sent).toEqual([]);
        expect(claimedCounts).toEqual([0, 0]);
        await claims.release(runtime1);

        const runtime2 = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: async (prepared, phase) => {
                sent.push({ ...prepared, phase });

                return { status: 'sent' as const, submissionAttempted: true };
            },
            planOutgoingMessage: (plannedMsg) => ({
                msg: plannedMsg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: plannedMsg.id.msgId }]
            })
        });

        await runtime2.ready();

        expect(sent).toEqual([
            { kind: 'send', msgId: msg.id.msgId, phase: 'immediate' }
        ]);
        await runtime2.dispose();
    });

    it('drains a repair effect committed by a control that arrived while the current batch was claiming', async () => {
        const sent: Array<OutboundTestPayload> = [];
        const stores = createDefaultOutboundTestStores();
        const msg = createOutboundMessage('msg-control-during-claim');
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: async (prepared, phase) => {
                sent.push({ ...prepared, phase });

                return { status: 'sent' as const, submissionAttempted: true };
            },
            planOutgoingMessage: (plannedMsg) => ({
                msg: plannedMsg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: plannedMsg.id.msgId }],
                repairTracking: {
                    enabled: true,
                    algo: 'retransmit',
                    maxAttempts: 1
                }
            }),
            planRepairMessage: async (plannedMsg, request) => ({
                msg: plannedMsg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'repair', msgId: plannedMsg.id.msgId, trigger: request.trigger }]
            })
        });
        await runtime.ready();
        const claimStarted = Promise.withResolvers<void>();
        const releaseClaim = Promise.withResolvers<void>();
        onTestFinished(() => releaseClaim.resolve());
        const reserveEntries = stores.workQueue.reserveEntries.bind(stores.workQueue);
        let held = false;
        vi.spyOn(stores.workQueue, 'reserveEntries').mockImplementation(async (input) => {
            if (!held) {
                held = true;
                claimStarted.resolve();
                await releaseClaim.promise;
            }
            return await reserveEntries(input);
        });

        // Admission must not be drained here: its batch is the one this test holds at the claim.
        expect((await runtime.enqueueIfAbsent(msg)).verdict).toEqual({ kind: 'admitted', durable: false, queuedAttempts: 1 });
        await claimStarted.promise;
        // The control arrives while the batch that owes the send is still claiming; that batch admits it in its turn.
        const admitted = runtime.acceptControlMessage(
            newALRepairControlMessage(
                { v: 4, msgId: 'control-retransmit', ts: 1, senderId: 'peer-1', traceId: 'trace-al-outbound-durable-effects' },
                { msgId: msg.id.msgId, fromPeerId: 'peer-1', toPeerId: 'self', reason: 'retransmit', observedAtEpochMs: 1 }
            ),
            'peer'
        );
        releaseClaim.resolve();
        expect(await admitted).toEqual({ kind: 'committed' });

        // A retransmit request asks for the message itself, so its hint is a `repair` trigger.
        await expect.poll(() => sent).toEqual([
            { kind: 'send', msgId: msg.id.msgId, phase: 'immediate' },
            { kind: 'repair', msgId: msg.id.msgId, trigger: 'repair', phase: 'immediate' }
        ]);
        await runtime.dispose();
    });

    it('replays a sent effect when the claim release fails after transport send', async () => {
        vi.useFakeTimers();

        const sent: Array<OutboundTestPayload> = [];
        const stores = createDefaultOutboundTestStores();
        const msg = createOutboundMessage('msg-complete-fails-after-send');
        failFirstCompletedRelease(stores);
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: async (prepared, phase) => {
                sent.push({ ...prepared, phase });

                return { status: 'sent' as const, submissionAttempted: true };
            },
            planOutgoingMessage: (plannedMsg) => ({
                msg: plannedMsg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: plannedMsg.id.msgId }]
            })
        });

        await enqueueOutboundOrThrow(runtime, msg);
        await vi.advanceTimersByTimeAsync(0);
        expect(sent).toEqual([
            { kind: 'send', msgId: msg.id.msgId, phase: 'immediate' }
        ]);

        const retryAt = await peekOutboundWorkReadyAt(stores.workQueue, stores.admissionStore.namespace);
        if (retryAt === undefined) {
            throw new Error('Failed completion must leave a pending QueueBox retry');
        }
        await vi.advanceTimersByTimeAsync(retryAt - Date.now() - 1);
        expect(sent).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(1 + OUTBOUND_LEASE_RECOVERY_BOUND_MS);
        expect(sent).toEqual([
            { kind: 'send', msgId: msg.id.msgId, phase: 'immediate' },
            { kind: 'send', msgId: msg.id.msgId, phase: 'immediate' }
        ]);
        await runtime.dispose();
    });

    it('lets only one runtime claim the same committed send effect', async () => {
        const sent: Array<OutboundTestPayload> = [];
        const stores = createDefaultOutboundTestStores();
        const msg = createOutboundMessage('msg-single-claim');
        const claims = holdOutboundClaims(stores);
        const { runtime: runtime1, claimedCounts } = createUndrainedOutboundRuntime(
            stores,
            async (prepared, phase) => {
                sent.push({ ...prepared, phase });

                return { status: 'sent' as const, submissionAttempted: true };
            }
        );

        await enqueueOutboundOrThrow(runtime1, msg);
        await expect.poll(() => claimedCounts.length).toBeGreaterThanOrEqual(2);
        await runtime1.dispose();
        expect(sent).toEqual([]);
        await claims.release(runtime1);

        const sendStarted = Promise.withResolvers<void>();
        const sendBarrier = Promise.withResolvers<void>();
        const blockingSend: ALOutboundMessageRuntime.Dependencies<OutboundTestPayload>['sendPreparedMessage'] = async (
            prepared,
            phase
        ) => {
            sent.push({ ...prepared, phase });
            sendStarted.resolve();
            await sendBarrier.promise;

            return { status: 'sent' as const, submissionAttempted: true };
        };
        const runtime2 = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: blockingSend,
            planOutgoingMessage: (plannedMsg) => ({
                msg: plannedMsg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: plannedMsg.id.msgId }]
            })
        });
        const runtime3 = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: blockingSend,
            planOutgoingMessage: (plannedMsg) => ({
                msg: plannedMsg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: plannedMsg.id.msgId }]
            })
        });
        const drain = Promise.all([runtime2.ready(), runtime3.ready()]);
        void drain.catch(() => {});
        onTestFinished(async () => {
            sendBarrier.resolve();
            await drain;
        });

        await sendStarted.promise;
        await Promise.resolve();
        expect(sent).toEqual([
            { kind: 'send', msgId: msg.id.msgId, phase: 'immediate' }
        ]);

        sendBarrier.resolve();
        await drain;
        await runtime2.dispose();
        await runtime3.dispose();
    });

    it('does not repair when an acknowledgement is accepted while the timeout work is claimed', async () => {
        vi.useFakeTimers();

        const sent: Array<OutboundTestPayload> = [];
        const stores = createDefaultOutboundTestStores();
        const msg = createOutboundMessage('msg-ack-during-timeout');
        const control = createTestALOutboundControlAdmission({ ...stores, nowMs: Date.now, carrier: 'ws', recipientAuthentication: { kind: 'carrier' } });
        let acceptedAckDuringTimeout = false;
        const reserveEntries = stores.workQueue.reserveEntries.bind(stores.workQueue);
        vi.spyOn(stores.workQueue, 'reserveEntries').mockImplementation(async (input) => {
            const reserved = await reserveEntries(input);
            if (!acceptedAckDuringTimeout && await hasAckTimeoutWork(stores, [...reserved.values()])) {
                acceptedAckDuringTimeout = true;
                await control.admit(
                    toTestALOutboundControlAdmission(
                        newALAckControlMessage(
                            { v: 4, msgId: 'control-timeout-ack', ts: 1, senderId: 'peer-1', traceId: 'trace-al-outbound-durable-effects' },
                            toTestALAckPayload({
                                ackedMsgId: msg.id.msgId,
                                originPeerId: 'self',
                                logicalRecipientPeerId: 'peer-1',
                                fromPeerId: 'peer-1',
                                toPeerId: 'self',
                                status: 'accepted',
                                observedAtEpochMs: 1,
                                carrier: 'ws'
                            })
                        ),
                        'peer',
                        undefined
                    )
                );
            }

            return reserved;
        });
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: async (prepared, phase) => {
                sent.push({ ...prepared, phase });

                return { status: 'sent' as const, submissionAttempted: true };
            },
            planOutgoingMessage: (plannedMsg) => ({
                msg: plannedMsg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: plannedMsg.id.msgId }],
                ackTracking: {
                    enabled: true,
                    timeoutMs: 100,
                    maxAttempts: 1,
                    expectedPeerIds: ['peer-1'],
                    nextHopPeerIds: ['peer-1'],
                    mode: 'hop'
                },
                repairTracking: {
                    enabled: true,
                    algo: 'retransmit',
                    maxAttempts: 1
                }
            }),
            planRepairMessage: async (plannedMsg, request) => ({
                msg: plannedMsg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [
                    {
                        kind: 'repair',
                        msgId: plannedMsg.id.msgId,
                        trigger: request.trigger
                    }
                ]
            })
        });

        await enqueueOutboundOrThrow(runtime, msg);
        await vi.advanceTimersByTimeAsync(0);
        expect(sent).toEqual([
            { kind: 'send', msgId: msg.id.msgId, phase: 'immediate' }
        ]);

        await vi.advanceTimersByTimeAsync(100);

        expect(acceptedAckDuringTimeout).toBe(true);
        expect(sent).toEqual([
            { kind: 'send', msgId: msg.id.msgId, phase: 'immediate' }
        ]);
        await runtime.dispose();
    });

    it('rereads a conflicted admission at once, so the receipt its race committed stops worker delivery', async () => {
        vi.useFakeTimers();

        const sent: Array<OutboundTestPayload> = [];
        const stores = createDefaultOutboundTestStores();
        const msg = createOutboundMessage('msg-conflict-recompute');
        const control = createTestALOutboundControlAdmission({ ...stores, nowMs: Date.now, carrier: 'ws', recipientAuthentication: { kind: 'carrier' } });
        const commitBundle = stores.admissionStore.commitBundle.bind(stores.admissionStore);
        let rejectedFirstCommit = false;
        vi.spyOn(stores.admissionStore, 'commitBundle').mockImplementation(async (bundle) => {
            if (rejectedFirstCommit) {
                return await commitBundle(bundle);
            }
            rejectedFirstCommit = true;
            // The committed state races ahead of the caller's observation: the ACK lands and the
            // caller is told its own bundle conflicted, so its next attempt must reread.
            expect(await commitBundle(bundle)).toBe('committed');
            expect(
                await control.admit(
                    toTestALOutboundControlAdmission(
                        newALAckControlMessage(
                            { v: 4, msgId: 'control-conflict-ack', ts: 1, senderId: 'peer-1', traceId: 'trace-al-outbound-durable-effects' },
                            toTestALAckPayload({
                                ackedMsgId: msg.id.msgId,
                                originPeerId: 'self',
                                logicalRecipientPeerId: 'peer-1',
                                fromPeerId: 'peer-1',
                                toPeerId: 'self',
                                status: 'accepted',
                                observedAtEpochMs: 1,
                                carrier: 'ws'
                            })
                        ),
                        'peer',
                        undefined
                    )
                )
            ).toEqual({ kind: 'committed' });
            return 'conflict';
        });
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: async (prepared, phase) => {
                sent.push({ ...prepared, phase });

                return { status: 'sent' as const, submissionAttempted: true };
            },
            planOutgoingMessage: (plannedMsg) => ({
                msg: plannedMsg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: plannedMsg.id.msgId }],
                ackTracking: {
                    enabled: true,
                    timeoutMs: 100,
                    maxAttempts: 1,
                    expectedPeerIds: ['peer-1'],
                    nextHopPeerIds: ['peer-1'],
                    mode: 'hop'
                },
                repairTracking: {
                    enabled: true,
                    algo: 'retransmit',
                    maxAttempts: 1
                }
            }),
            planRepairMessage: async (plannedMsg, request) => ({
                msg: plannedMsg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [
                    {
                        kind: 'repair',
                        msgId: plannedMsg.id.msgId,
                        trigger: request.trigger
                    }
                ]
            })
        });

        const enqueued = runtime.enqueueIfAbsent(msg);
        await vi.advanceTimersByTimeAsync(200);

        expect((await enqueued).verdict.kind).toBe('duplicate');
        expect(rejectedFirstCommit).toBe(true);
        expect(sent).toEqual([]);
        await runtime.dispose();
    });

    it('commits a send on its second in-call attempt under the one plan its enqueue made, though a new plan would drop it', async () => {
        const stores = createDefaultOutboundTestStores();
        const msg = createOutboundMessage('msg-planned-once');
        const plans: Array<'send' | 'drop'> = [];
        let revoked = false;
        const commitBundle = stores.admissionStore.commitBundle.bind(stores.admissionStore);
        const commits: string[] = [];
        vi.spyOn(stores.admissionStore, 'commitBundle').mockImplementation(async (bundle, observation) => {
            if (commits.length === 0) {
                revoked = true;
                commits.push('conflict');
                return 'conflict';
            }
            const committed = await commitBundle(bundle, observation);
            commits.push(committed);
            return committed;
        });
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true }),
            planOutgoingMessage: (plannedMsg) => {
                plans.push(revoked ? 'drop' : 'send');
                return {
                    msg: plannedMsg,
                    dropReasonCode: revoked ? 'unauthorized' : undefined,
                    lane: 'durable',
                    preparedMessages: revoked ? [] : [{ kind: 'send', msgId: plannedMsg.id.msgId }]
                };
            }
        });

        const enqueued = await runtime.enqueueIfAbsent(msg);

        expect(enqueued.verdict.kind).toBe('admitted');
        expect(commits).toEqual(['conflict', 'committed']);
        // The enqueue planned once; its second attempt read and decided again under that plan, asking for none.
        expect(plans).toEqual(['send']);
        await runtime.dispose();
    });

    it('a replayed first admission keeps the receipt keys its plan froze', async () => {
        vi.useFakeTimers();

        const stores = createDefaultOutboundTestStores();
        const msg = createOutboundMessage('msg-conflict-receipt-keys');
        const keys = { 'peer-1': toGroupPresencePublicationKey(await createAvailablePublicationCryptoFixture())! };
        const commitBundle = stores.admissionStore.commitBundle.bind(stores.admissionStore);
        let conflicts = 0;
        vi.spyOn(stores.admissionStore, 'commitBundle').mockImplementation(async (bundle, observation) => {
            if (conflicts === AL_OUTBOUND_COMMIT_ATTEMPTS) {
                return await commitBundle(bundle, observation);
            }
            conflicts++;
            return 'conflict';
        });
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true }),
            planOutgoingMessage: (plannedMsg) => ({
                msg: plannedMsg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: plannedMsg.id.msgId }],
                ackTracking: {
                    enabled: true,
                    timeoutMs: 60_000,
                    maxAttempts: 1,
                    expectedPeerIds: ['peer-1'],
                    nextHopPeerIds: ['peer-1'],
                    mode: 'receiver'
                },
                receiptProofKeys: keys
            })
        });

        const enqueued = runtime.enqueueIfAbsent(msg);
        await vi.advanceTimersByTimeAsync(200);

        expect((await enqueued).verdict).toEqual({ kind: 'pending' });
        const stored = await stores.admissionStore.readStoredMessage(msg.id.msgId);
        expect(conflicts).toBe(AL_OUTBOUND_COMMIT_ATTEMPTS);
        expect(stored?.policy.ackTracking?.mode).toBe('receiver');
        expect(stored?.policy.receiptProofKeys).toEqual(keys);
        await runtime.dispose();
    });

    it('skips outbound enqueue after dispose without storing or sending', async () => {
        const outbox = new InMemoryQueueBox();
        const stores = createDefaultOutboundTestStores();
        const sent: string[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            outbox,
            stores,
            planOutgoingMessage: (msg) => ({
                msg: msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }]
            }),
            sendPreparedMessage: async (prepared) => {
                sent.push(String(prepared.msgId));

                return { status: 'sent' as const, submissionAttempted: true };
            }
        });
        await runtime.dispose();
        const msg = createOutboundMessage('msg-after-dispose');
        const result = await runtime.enqueueIfAbsent(msg);

        expect(result).toMatchObject({
            verdict: { kind: 'skipped', reason: 'disposed', detail: 'Outbound runtime is disposed.' },
            reason: 'Outbound runtime is disposed.',
            entries: []
        });
        expect(sent).toEqual([]);
        expect(await reserveOutbox(outbox)).toEqual([]);
        expect(await stores.admissionStore.readSentMessage(msg.id.msgId)).toBeUndefined();
    });

    it('ignores control messages after dispose without bootstrapping durable effects', async () => {
        const stores = createDefaultOutboundTestStores();
        const sent: string[] = [];
        const msg = createOutboundMessage('pending-before-dispose');
        const admission = await readOutboundTestAdmission({
            store: stores.admissionStore,
            message: msg,
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });
        const prepared = { kind: 'send', msgId: msg.id.msgId } as const;
        const preparedFingerprint = toALOutboundPreparedFingerprint(prepared);
        const payload = {
            kind: 'send-prepared',
            message: toALOutboundMessageReference(stores.admissionStore.canonicalScope, admission.canonicalEntry!, msg),
            attemptIdentity: 'initial',
            prepared,
            preparedFingerprint,
            phase: 'immediate',
            sentPositions: null,
            servedRecipientPeerIds: null
        } as const;
        const effectId = toALOutboundEffectId([
            'send',
            msg.id.msgId,
            'immediate',
            'initial',
            0,
            preparedFingerprint
        ]);
        await stores.admissionStore.commitBundle({
            ...admission,
            durableEffects: [{ effectId, payload }]
        });
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: async (prepared) => {
                sent.push(String(prepared.msgId));

                return { status: 'sent' as const, submissionAttempted: true };
            },
            planOutgoingMessage: (msg) => ({
                msg: msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }]
            })
        });
        await runtime.dispose();

        const handled = await runtime.acceptControlMessage(
            newALNackControlMessage(
                { v: 4, msgId: 'control-missing-gap', ts: 1, senderId: 'peer-1', traceId: 'trace-al-outbound-durable-effects' },
                toTestALNackPayload({
                    msgId: 'missing-msg',
                    fromPeerId: 'peer-1',
                    logicalRecipientPeerId: 'peer-1',
                    toPeerId: 'self',
                    reason: 'gap',
                    observedAtEpochMs: 1,
                    orderingKey: 'missing-track',
                    expectedSeq: 1,
                    missingRanges: [{ from: 1, to: 1 }]
                })
            ),
            'peer'
        );

        expect(handled).toEqual({ kind: 'not-handled' });
        expect(sent).toEqual([]);
        expect(await readRetainedWorkKinds(stores)).toEqual(['send-prepared']);
    });

    it.each(['control', 'receipt', 'retransmission', 'handover'] as const)(
        'returns a terminal %s result without waiting for an accepted opening',
        async (entry) => {
            const stores = createDefaultOutboundTestStores();
            const opening = Promise.withResolvers<void>();
            const opened: string[] = [];
            vi.spyOn(stores.admissionStore, 'ready').mockImplementation(async () => {
                opened.push('open');
                await opening.promise;
            });
            const sent: string[] = [];
            const runtime = createDefaultOutboundTestRuntime({
                stores,
                sendPreparedMessage: async (prepared) => {
                    sent.push(String(prepared.msgId));
                    return { status: 'sent', submissionAttempted: true };
                },
                planOutgoingMessage: (msg) => ({
                    msg,
                    dropReasonCode: undefined,
                    lane: 'volatile',
                    preparedMessages: []
                })
            });
            const closing = runtime.dispose();
            onTestFinished(async () => {
                opening.resolve();
                await closing;
            });
            const message = createOutboundMessage('late-terminal-entry');
            if (entry === 'control') {
                expect(await runtime.acceptControlMessage(message, 'peer')).toEqual({ kind: 'not-handled' });
            }
            else if (entry === 'receipt') {
                expect(
                    await runtime.acceptServerControl(
                        newALServerControlMessage({ v: 4, msgId: 'late-receipt', ts: 1, senderId: 'server', traceId: 'trace-al-outbound-durable-effects' }, {
                            type: 'receipt',
                            payload: {
                                msgId: message.id.msgId,
                                originPeerId: 'self',
                                expectedRecipientPeerIds: ['peer'],
                                confirmedRecipientPeerIds: ['peer'],
                                outsideAudienceRecipientPeerIds: [],
                                snapshotVersion: 1,
                                phase: 'complete',
                                observedAtEpochMs: 1
                            }
                        })
                    )
                ).toEqual({ kind: 'not-handled' });
            }
            else if (entry === 'retransmission') {
                expect(
                    (await runtime.retransmitAdmittedMessage({
                        msg: message,
                        plan: { msg: message, dropReasonCode: undefined, lane: 'volatile', preparedMessages: [] },
                        attemptIdentity: 'late-repair'
                    })).verdict
                ).toMatchObject({ kind: 'skipped', reason: 'disposed' });
            }
            else {
                await expect(runtime.handOver(message.id.msgId)).resolves.toBeUndefined();
            }
            expect(opened).toEqual(['open']);
            expect(sent).toEqual([]);
            expect(await readRetainedWorkKinds(stores)).toEqual([]);
            opening.resolve();
            await closing;
        }
    );

    it.each(['control', 'receipt'] as const)('refuses %s admission when disposal overlaps its opening', async (entry) => {
        const stores = createDefaultOutboundTestStores();
        const opening = Promise.withResolvers<void>();
        vi.spyOn(stores.admissionStore, 'ready').mockReturnValue(opening.promise);
        const sent: string[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: async (prepared) => {
                sent.push(String(prepared.msgId));
                return { status: 'sent', submissionAttempted: true };
            },
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: []
            })
        });
        const message = newALServerControlMessage({
            v: 4,
            msgId: 'overlapping-receipt',
            ts: 1,
            senderId: 'server',
            traceId: 'trace-al-outbound-durable-effects'
        }, {
            type: 'receipt',
            payload: {
                msgId: 'pending-message',
                originPeerId: 'self',
                expectedRecipientPeerIds: ['peer'],
                confirmedRecipientPeerIds: ['peer'],
                outsideAudienceRecipientPeerIds: [],
                snapshotVersion: 1,
                phase: 'complete',
                observedAtEpochMs: 1
            }
        });
        const admission = entry === 'receipt' ? runtime.acceptServerControl(message) : runtime.acceptControlMessage(message, 'trusted-server');
        const closing = runtime.dispose();
        onTestFinished(async () => {
            opening.resolve();
            await Promise.all([admission, closing]);
        });
        opening.resolve();
        expect(await admission).toEqual({ kind: 'not-handled' });
        await closing;
        expect(sent).toEqual([]);
        expect(await readRetainedWorkKinds(stores)).toEqual([]);
    });

    it('retains a control admission as replayable work once all its in-call attempts lost their commits', async () => {
        vi.useFakeTimers();
        const stores = createDefaultOutboundTestStores();
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true }),
            planOutgoingMessage: (msg) => ({
                msg: msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }]
            })
        });
        const msg = createOutboundMessage('msg-control-conflict');
        await enqueueOutboundOrThrow(runtime, msg);
        await waitForSettledOutboundWork(stores.workQueue, stores.admissionStore.namespace);
        const write = vi.spyOn(stores.backend, 'write');
        for (let attempt = 0; attempt < AL_OUTBOUND_COMMIT_ATTEMPTS; attempt += 1) {
            write.mockImplementationOnce(() => {
                throw new ALAdmissionBackendConflictError('simulated outbound control conflict');
            });
        }
        // The retained row's own batch must not claim it before the read below sees it.
        holdOutboundClaims(stores);

        const accepted = await runtime.acceptControlMessage(
            newALNackControlMessage(
                { v: 4, msgId: 'control-expired', ts: 1, senderId: 'peer-1', traceId: 'trace-al-outbound-durable-effects' },
                toTestALNackPayload({
                    msgId: msg.id.msgId,
                    fromPeerId: 'peer-1',
                    logicalRecipientPeerId: 'peer-1',
                    toPeerId: 'self',
                    reason: 'expired',
                    observedAtEpochMs: 1
                })
            ),
            'peer'
        );

        expect(accepted).toEqual({ kind: 'pending-control' });
        expect(write).toHaveBeenCalledTimes(AL_OUTBOUND_COMMIT_ATTEMPTS);
        expect(await readRetainedWorkKinds(stores)).toEqual(['admit-control']);
        await runtime.dispose();
    });

    it('reschedules an interrupted send so a new runtime can recover it', async () => {
        vi.useFakeTimers();
        const msg = createOutboundMessage('msg-dispose-during-effect');
        const stores = createDefaultOutboundTestStores();
        const sendStarted = Promise.withResolvers<void>();
        const sendCompleted = Promise.withResolvers<void>();
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: async () => {
                sendStarted.resolve();
                await sendCompleted.promise;
                throw new Error('network closed');
            },
            planOutgoingMessage: (plannedMsg) => ({
                msg: plannedMsg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: plannedMsg.id.msgId }]
            })
        });

        const enqueue = enqueueOutboundOrThrow(runtime, msg);
        void enqueue.catch(() => {});
        onTestFinished(async () => {
            sendCompleted.resolve();
            await enqueue;
        });
        await sendStarted.promise;
        const leaseExpiresAt = await peekOutboundWorkReadyAt(stores.workQueue, stores.admissionStore.namespace);
        if (leaseExpiresAt === undefined) {
            throw new Error('Expected the in-flight send to retain its durable lease');
        }
        expect(leaseExpiresAt).toBeGreaterThan(Date.now());
        const disposing = runtime.dispose();
        sendCompleted.resolve();
        await enqueue;
        await disposing;
        await vi.advanceTimersByTimeAsync(0);
        // The failed attempt releases its own claim, so recovery waits on the retry, not the lease.
        const retryAt = await peekOutboundWorkReadyAt(stores.workQueue, stores.admissionStore.namespace);
        if (retryAt === undefined) {
            throw new Error('Expected the interrupted send to be rescheduled');
        }
        expect(retryAt).toBeLessThan(leaseExpiresAt);

        const recovered: string[] = [];
        const restarted = createDefaultOutboundTestRuntime({
            stores,
            sendPreparedMessage: async (prepared) => {
                recovered.push(String(prepared.msgId));

                return { status: 'sent' as const, submissionAttempted: true };
            },
            planOutgoingMessage: (msg) => ({
                msg: msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: []
            })
        });
        await restarted.ready();
        await vi.advanceTimersByTimeAsync(Math.max(0, retryAt - Date.now()));
        expect(recovered).toEqual([msg.id.msgId]);
        expect(await peekOutboundWorkReadyAt(stores.workQueue, stores.admissionStore.namespace)).toBeUndefined();
        await restarted.dispose();
    });
});

/** The claim release that reports a completed attempt fails once: the process dies before it lands. */
function failFirstCompletedRelease(stores: OutboundTestStores): void {
    const releaseEntries = stores.workQueue.releaseEntries.bind(stores.workQueue);
    let shouldFail = true;
    vi.spyOn(stores.workQueue, 'releaseEntries').mockImplementation(async (releases) => {
        if (shouldFail && releases.some((release) => release.disposition.status === EntityStatus.COMPLETED)) {
            shouldFail = false;
            throw new Error('Completion storage unavailable');
        }
        return await releaseEntries(releases);
    });
}

/**
 * A runtime whose engine never ticks: its only batches are the one `ready()` runs and the one each
 * commit starts, so a test can observe both finishing before it changes what the queue will offer.
 */
function createUndrainedOutboundRuntime(
    stores: OutboundTestStores,
    sendPreparedMessage: ALOutboundMessageRuntime.Dependencies<OutboundTestPayload>['sendPreparedMessage']
): UndrainedOutboundRuntime {
    const claimedCounts: number[] = [];
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        queueEngine: new InboxOutboxEngine(),
        diagnostics: (event) => {
            if (event.kind === 'effect-drain') {
                claimedCounts.push(event.claimedCount);
            }
        },
        sendPreparedMessage,
        planOutgoingMessage: (plannedMsg) => ({
            msg: plannedMsg,
            dropReasonCode: undefined,
            lane: 'volatile',
            preparedMessages: [{ kind: 'send', msgId: plannedMsg.id.msgId }]
        })
    });
    return { runtime, claimedCounts };
}

async function hasAckTimeoutWork(
    stores: OutboundTestStores,
    entries: readonly ResourceEntry[]
): Promise<boolean> {
    const payloads = await Promise.all(
        entries
            .filter((entry) => entry.typeId === toALOutboundWorkType(stores.admissionStore.namespace))
            .map(async (entry) => (await stores.admissionStore.readWorkSnapshot(entry, undefined)).payload)
    );
    return payloads.some((payload) => payload.kind === 'ack-timeout');
}

async function readRetainedWorkKinds(stores: OutboundTestStores): Promise<readonly string[]> {
    const page = await stores.workQueue.readWorkPage({
        typeId: toALOutboundWorkType(stores.admissionStore.namespace),
        status: EntityStatus.NEW,
        maxToRead: 10,
        order: 'key',
        cursor: null
    });
    return await Promise.all(
        page.entries.map(async (entry) => (await stores.admissionStore.readWorkSnapshot(entry, undefined)).payload.kind)
    );
}
