import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { createTestALOutboundControlAdmission } from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    newALAckControlMessage,
    newALNackControlMessage,
    newALRepairControlMessage
} from '@shared/al-contracts/al-control.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { toALOrderingTrackKey, type ALSeqRange } from '@shared/al-contracts/al-runtime.ts';
import { toALSeqRangesText } from '@shared/al-contracts/al-seq-range.ts';
import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend,
    type ALAdmissionMemoryState
} from '@shared/alm/al-admission-backend.ts';
import { ALAdmissionCorruptionError, type ALAdmissionDecoder } from '@shared/alm/al-admission-decoder.ts';
import { decodeALAdmissionControlValue } from '@shared/alm/al-admission-value-validation.ts';
import { ALAdmissionBackendConflictError } from '@shared/alm/ALAdmissionBackendConflictError.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    createALOutboundAdmissionStore,
    type ALOutboundAdmissionStore,
    type ALOutboundDurableEffect
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type {
    ALOutboundRetryTrackingPlan,
    ALOutboundRuntimeDiagnosticsEvent,
    ALOutboundSettlementFact
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { decodeALOutboundTransportMessage, type ALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    computeALOutboundWorkEntry,
    decodeALOutboundWorkEntry,
    toALOutboundWorkType
} from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { AL_OUTBOUND_COMMIT_ATTEMPTS, ALOutboundControlAdmission } from '@shared/alm/outbound/control/al-outbound-control-admission.ts';
import { toALOutboundMessageEndBundle } from '@shared/alm/outbound/message-end/to-al-outbound-message-end-bundle.ts';
import { toALOutboundEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { toStrictAppInboxQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import type { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import {
    createOutboundTestRuntimeFor,
    readOutboundTestAdmission,
    runOutboundWorkTask
} from './outbound-runtime-test-fixture.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../al-control-test-payloads.ts';
import { toTestALOutboundControlAdmission } from './to-test-al-outbound-control-admission.ts';

interface OutboundObligationInput {
    readonly targets: NonNullable<ALMessage['targets']>;
    readonly expectedPeerIds: readonly string[];
    readonly ackedPeerIds: readonly string[];
    readonly ordering: ALMessage['ordering'];
    readonly retryTracking: ALOutboundRetryTrackingPlan | undefined;
}

interface ControlAdmissionFixture {
    readonly backend: InMemoryAdmissionBackend;
    readonly admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>;
    readonly state: ALAdmissionMemoryState;
    readonly workQueue: InMemoryQueueBox;
    readonly control: ALOutboundControlAdmission<ALOutboundTransportMessage>;
}

interface ALOutboundCommitObservation {
    readonly storeKeys: string[];
    readonly workKinds: string[];
}

interface ResyncNackInput {
    readonly toPeerId?: string;
    /** The ordering hints the NACK carries: the track of the retained send, a foreign track, or none. */
    readonly hints?: 'retained-track' | 'foreign-track' | 'none';
}

/** A committed control whose commit wrote its request's repair-hint row. */
const COMMITTED_WRITING_HINT = { kind: 'committed', writtenRepairHintEffectId: expect.stringMatching(/^repair-hint:/) };
const ROOM_REF = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
/** Where the receiptless room sends stand on their track, `stream:sender:0`, which a resync NACK names. */
const RESYNC_TRACK_POSITION = { orderingKey: 'stream', epoch: 0, seq: 300 };
const TERMINAL_NACK_REASONS = ['expired', 'unauthorized', 'stale', 'membership-fenced'] as const;

/** A NACK by which the receiving hop refuses the message for good. */
function terminalNack(reason: (typeof TERMINAL_NACK_REASONS)[number]): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `control-${reason}`, senderId: 'receiver', ts: 1, traceId: 'trace-al-outbound-control-admission' },
        toTestALNackPayload({
            fromPeerId: 'receiver',
            logicalRecipientPeerId: 'receiver',
            toPeerId: 'sender',
            msgId: 'message',
            reason,
            observedAtEpochMs: 1
        })
    );
}

describe('outbound control admission identity', () => {
    it.each(['ack', 'nack', 'repair'] as const)('does not create state or repair effects for an unknown %s', async (type) => {
        const { admissionStore, workQueue, control, state } = createFixture();
        const untracked = controlMessage(type);

        expect((await control.admit(toTestALOutboundControlAdmission(untracked, 'peer', undefined))).kind).toBe('rejected');
        expect(state.data.size).toBe(0);
        expect(await readRetainedWork(admissionStore, workQueue)).toEqual([]);
    });

    it.each(['ack', 'nack', 'repair'] as const)(
        'authorizes full long message and ordering identities for %s without trusting its bounded route',
        async (type) => {
            const { admissionStore, workQueue, control, state } = createFixture();
            const msgId = 'runtime-message/'.repeat(20);
            const message: ALMessage = {
                id: { v: 4, msgId, senderId: 'sender', ts: Date.now(), traceId: 'trace-al-outbound-control-admission' },
                route: { topicId: 'command', resourceId: 'resource', contextId: 'context' },
                payload: { typeId: 'command.v1', resource: '{}' },
                targets: { mode: 'unicast', toPeerId: 'receiver' },
                constraints: { expiresAtMs: Date.now() + 30_000 },
                ordering: { orderingKey: 'ordered-stream/'.repeat(20), seq: 10, epoch: 7 }
            };
            const admission = await readOutboundTestAdmission({
                store: admissionStore,
                message: message,
                creationNow: () => Temporal.Now.instant(),
                clock: { nowMs: () => Date.now() }
            });
            await admissionStore.commitBundle({
                ...admission,
                mutations: [...admission.mutations, {
                    kind: 'set-pending-ack',
                    originPeerId: 'sender',
                    snapshot: {
                        msgId,
                        mode: 'hop',
                        expectedPeerIds: ['receiver'],
                        ackedPeerIds: [],
                        outsideAudiencePeerIds: [],
                        refusedPeers: [],
                        timeoutMs: 2_000,
                        maxAttempts: 3,
                        attempts: 0,
                        deadlineAtMs: Date.now() + 2_000,
                        firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
                    },
                    expireAtTimestamp: Date.now() + 30_000
                }]
            });
            const id: ALMessage['id'] = { v: 4, msgId: 'control', senderId: 'receiver', ts: Date.now(), traceId: 'trace-al-outbound-control-admission' };
            const common = { fromPeerId: 'receiver', toPeerId: 'sender', observedAtEpochMs: Date.now() };
            const ordering = { orderingKey: toALOrderingTrackKey(message), missingRanges: [{ from: 2, to: 2 }], expectedSeq: 2 };
            const accepted = type === 'ack'
                ? newALAckControlMessage(
                    id,
                    toTestALAckPayload({
                        ...common,
                        ackedMsgId: msgId,
                        originPeerId: 'sender',
                        logicalRecipientPeerId: 'receiver',
                        status: 'delivered',
                        carrier: 'ws'
                    })
                )
                : type === 'nack'
                ? newALNackControlMessage(
                    id,
                    toTestALNackPayload({
                        ...common,
                        ...ordering,
                        logicalRecipientPeerId: 'receiver',
                        msgId,
                        reason: 'gap'
                    })
                )
                : newALRepairControlMessage(id, { ...common, ...ordering, msgId, reason: 'missing-seq', gapRequestNumber: 1 });
            const before = [...state.data];
            const wrongRoute = { ...accepted, route: { ...accepted.route, resourceId: 'another-locator' } };
            expect((await control.admit(toTestALOutboundControlAdmission(wrongRoute, 'peer', undefined))).kind).toBe('not-handled');
            const wrongIdentity = {
                ...accepted,
                payload: {
                    ...accepted.payload,
                    resource: JSON.stringify({
                        ...JSON.parse(accepted.payload.resource),
                        [type === 'ack' ? 'ackedMsgId' : 'msgId']: msgId + '-unowned'
                    })
                }
            };
            expect((await control.admit(toTestALOutboundControlAdmission(wrongIdentity, 'peer', undefined))).kind).toBe('not-handled');
            const unknownIdentity = {
                ...wrongIdentity,
                route: toStrictAppInboxQueueKey({
                    topicId: 'al-control',
                    resourceId: msgId + '-unowned',
                    contextId: 'sender'
                })
            };
            expect((await control.admit(toTestALOutboundControlAdmission(unknownIdentity, 'peer', undefined))).kind).toBe('rejected');
            if (type !== 'ack') {
                const wrongOrdering = {
                    ...accepted,
                    payload: {
                        ...accepted.payload,
                        resource: JSON.stringify({
                            ...JSON.parse(accepted.payload.resource),
                            orderingKey: ordering.orderingKey + '-unowned'
                        })
                    }
                };
                expect((await control.admit(toTestALOutboundControlAdmission(wrongOrdering, 'peer', undefined))).kind).toBe('rejected');
            }
            const oversized = {
                ...accepted,
                payload: {
                    ...accepted.payload,
                    resource: JSON.stringify({
                        ...JSON.parse(accepted.payload.resource),
                        [type === 'ack' ? 'ackedMsgId' : 'msgId']: 'x'.repeat(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes + 1)
                    })
                }
            };
            expect((await control.admit(toTestALOutboundControlAdmission(oversized, 'peer', undefined))).kind).toBe('not-handled');
            expect([...state.data]).toEqual(before);

            expect(await control.admit(toTestALOutboundControlAdmission(accepted, 'peer', undefined))).toMatchObject({ kind: 'committed' });
            if (type === 'ack') {
                expect(await admissionStore.readPendingAck({ originPeerId: 'sender', msgId })).toBeUndefined();
            }
            else {
                const retained = await readRetainedWork(admissionStore, workQueue);
                expect(retained).toContainEqual(expect.objectContaining({
                    kind: 'repair-hint',
                    msgId,
                    request: expect.objectContaining({
                        orderingTrackKey: toALOrderingTrackKey(message),
                        missingRanges: [{ from: 2, to: 2 }]
                    })
                }));
            }
        }
    );

    it('ignores an ACK from an unexpected peer and accepts the expected receiver without changing the input', async () => {
        const { admissionStore, control, state } = createFixture();
        await seedDirectObligation(admissionStore);
        const baseline = [...state.data];
        expect((await control.admit(toTestALOutboundControlAdmission(controlMessage('ack', 'intruder'), 'peer', undefined))).kind).toBe('rejected');
        expect([...state.data]).toEqual(baseline);
        const ack = controlMessage('ack');
        const candidate = JSON.stringify(ack);

        expect(await control.admit(toTestALOutboundControlAdmission(ack, 'peer', undefined))).toEqual({ kind: 'committed' });
        expect(await admissionStore.readPendingAck({ originPeerId: 'sender', msgId: 'message' })).toBeUndefined();
        expect(JSON.stringify(ack)).toBe(candidate);
        const acceptedState = [...state.data];
        expect((await control.admit(toTestALOutboundControlAdmission(ack, 'peer', undefined))).kind).toBe('duplicate');
        expect([...state.data]).toEqual(acceptedState);
    });

    it('records an acknowledgement under the carrier it reached this owner on, whatever its sender named', async () => {
        const { admissionStore, control, state } = createFixture();
        await seedDirectObligation(admissionStore);
        const ack = newALAckControlMessage(
            { v: 4, msgId: 'control', senderId: 'receiver', ts: Date.now(), traceId: 'trace-al-outbound-control-admission' },
            toTestALAckPayload({
                ackedMsgId: 'message',
                originPeerId: 'sender',
                logicalRecipientPeerId: 'receiver',
                fromPeerId: 'receiver',
                toPeerId: 'sender',
                status: 'delivered',
                observedAtEpochMs: Date.now(),
                carrier: 'rtc'
            })
        );

        expect(await control.admit(toTestALOutboundControlAdmission(ack, 'peer', undefined))).toEqual({ kind: 'committed' });
        const history = decodeALAdmissionControlValue(
            state.data.get('outbound-control:control:acks:message')?.value,
            'message',
            'acks'
        );
        expect(history.values.map((recorded) => recorded.carrier)).toEqual(['ws']);
    });

    it.each(['nack', 'repair'] as const)('does not let an unrelated peer create %s work for a tracked message', async (type) => {
        const { admissionStore, workQueue, control, state } = createFixture();
        await seedOrderedObligation(admissionStore);
        const baseline = [...state.data];

        expect((await control.admit(toTestALOutboundControlAdmission(controlMessage(type, 'intruder'), 'peer', undefined))).kind).toBe('rejected');
        expect([...state.data]).toEqual(baseline);
        expect(await readRetainedWork(admissionStore, workQueue)).toEqual([]);
    });

    it('refuses an acknowledgement that names another origin than this owner', async () => {
        const { admissionStore, control, state } = createFixture();
        await seedDirectObligation(admissionStore);
        const baseline = [...state.data];
        const forged = newALAckControlMessage(
            { v: 4, msgId: 'control', senderId: 'receiver', ts: 1, traceId: 'trace-al-outbound-control-admission' },
            toTestALAckPayload({
                fromPeerId: 'receiver',
                toPeerId: 'sender',
                ackedMsgId: 'message',
                originPeerId: 'B',
                logicalRecipientPeerId: 'receiver',
                status: 'delivered',
                observedAtEpochMs: 1,
                carrier: 'ws'
            })
        );

        expect(await control.admit(toTestALOutboundControlAdmission(forged, 'peer', undefined))).toEqual({
            kind: 'rejected',
            reason: 'AL acknowledgement names another origin than this outbound message owner'
        });
        expect([...state.data]).toEqual(baseline);
        expect(await control.admit(toTestALOutboundControlAdmission(controlMessage('ack'), 'peer', undefined))).toEqual({ kind: 'committed' });
    });

    it('rejects a control addressed to another local message owner', async () => {
        const { admissionStore, control, state } = createFixture();
        await seedDirectObligation(admissionStore);
        const baseline = [...state.data];
        const ack = newALAckControlMessage(
            { v: 4, msgId: 'control', senderId: 'receiver', ts: 1, traceId: 'trace-al-outbound-control-admission' },
            toTestALAckPayload({
                fromPeerId: 'receiver',
                toPeerId: 'other-sender',
                ackedMsgId: 'message',
                originPeerId: 'other-sender',
                logicalRecipientPeerId: 'receiver',
                status: 'delivered',
                observedAtEpochMs: 1,
                carrier: 'ws'
            })
        );

        expect((await control.admit(toTestALOutboundControlAdmission(ack, 'peer', undefined))).kind).toBe('rejected');
        expect([...state.data]).toEqual(baseline);
    });

    it('admits one stable repair hint and answers a semantic duplicate `duplicate`', async () => {
        const { admissionStore, workQueue, control, state } = createFixture();
        await seedDirectObligation(admissionStore);
        const first = repairControl(1);

        expect(await control.admit(toTestALOutboundControlAdmission(first, 'peer', undefined))).toEqual(COMMITTED_WRITING_HINT);
        const acceptedState = [...state.data];
        expect((await control.admit(toTestALOutboundControlAdmission(repairControl(2), 'peer', undefined))).kind).toBe('duplicate');
        expect([...state.data]).toEqual(acceptedState);
        expect(await readRetainedWork(admissionStore, workQueue)).toEqual([{
            kind: 'repair-hint',
            msgId: 'message',
            request: {
                trigger: 'repair',
                requestedByPeerId: 'receiver',
                missingRanges: [],
                failedPeerIds: []
            }
        }]);
    });

    it('keeps control history within the persisted collection limit', async () => {
        const { admissionStore, control, state } = createFixture();
        await seedDirectObligation(admissionStore);

        for (let serverSnapshotVersion = 0; serverSnapshotVersion <= 256; serverSnapshotVersion++) {
            const nack = newALNackControlMessage(
                {
                    v: 4,
                    msgId: `control-${serverSnapshotVersion}`,
                    senderId: 'receiver',
                    ts: serverSnapshotVersion,
                    traceId: 'trace-al-outbound-control-admission'
                },
                toTestALNackPayload({
                    fromPeerId: 'receiver',
                    logicalRecipientPeerId: 'receiver',
                    toPeerId: 'sender',
                    msgId: 'message',
                    reason: 'not-yet-in-sync',
                    observedAtEpochMs: serverSnapshotVersion,
                    serverSnapshotVersion
                })
            );
            expect(await control.admit(toTestALOutboundControlAdmission(nack, 'peer', undefined))).toEqual({ kind: 'committed' });
        }

        const stored = state.data.get('outbound-control:control:nacks:message');
        const history = decodeALAdmissionControlValue(stored?.value, 'message', 'nacks');
        expect(history.values).toHaveLength(256);
        expect(history.values[0].serverSnapshotVersion).toBe(1);
        expect(history.values.at(-1)?.serverSnapshotVersion).toBe(256);
    });

    it('uses a frozen multicast pending audience to admit repair controls', async () => {
        const { admissionStore, control, state } = createFixture();
        await seedMulticastObligation(admissionStore);

        expect(await control.admit(toTestALOutboundControlAdmission(controlMessage('repair'), 'peer', undefined))).toEqual(COMMITTED_WRITING_HINT);
        const acceptedState = [...state.data];
        expect((await control.admit(toTestALOutboundControlAdmission(controlMessage('repair', 'intruder'), 'peer', undefined))).kind).toBe('rejected');
        expect([...state.data]).toEqual(acceptedState);
    });

    it('rejects repair hints outside the retained message ordering track before writes', async () => {
        const { admissionStore, control, state } = createFixture();
        await seedOrderedObligation(admissionStore);
        const baseline = [...state.data];

        expect((await control.admit(toTestALOutboundControlAdmission(orderedRepairControl('other-track', [{ from: 2, to: 2 }]), 'peer', undefined))).kind)
            .toBe('rejected');
        expect([...state.data]).toEqual(baseline);
        expect((await control.admit(toTestALOutboundControlAdmission(orderedRepairControl('stream:sender:7', [{ from: 11, to: 11 }]), 'peer', undefined))).kind)
            .toBe('rejected');
        expect([...state.data]).toEqual(baseline);
        expect((await control.admit(toTestALOutboundControlAdmission(orderedRepairControl('stream:sender:7', [{ from: 2, to: 10 }]), 'peer', undefined))).kind)
            .toBe('rejected');
        expect((await control.admit(toTestALOutboundControlAdmission(orderedRepairControl('stream:sender:7', [{ from: 1, to: 2 }]), 'peer', undefined))).kind)
            .toBe('rejected');
        expect([...state.data]).toEqual(baseline);
        expect(await control.admit(toTestALOutboundControlAdmission(orderedRepairControl('stream:sender:7', [{ from: 2, to: 3 }]), 'peer', undefined)))
            .toEqual(COMMITTED_WRITING_HINT);
        expect(
            await control.admit(
                toTestALOutboundControlAdmission(orderedRepairControl('stream:sender:7', [{ from: 2, to: 3 }, { from: 5, to: 9 }]), 'peer', undefined)
            )
        )
            .toEqual(COMMITTED_WRITING_HINT);
    });

    it('commits a gap NACK and a repair request naming the same gap as one repair hint', async () => {
        const { admissionStore, workQueue, control } = createFixture();
        await seedOrderedObligation(admissionStore);
        const gap: readonly ALSeqRange[] = [{ from: 2, to: 3 }];

        expect(await control.admit(toTestALOutboundControlAdmission(orderedGapNack('stream:sender:7', gap), 'peer', undefined))).toEqual(
            COMMITTED_WRITING_HINT
        );
        expect(await control.admit(toTestALOutboundControlAdmission(orderedRepairControl('stream:sender:7', gap), 'peer', undefined))).toStrictEqual({
            kind: 'committed',
            // The repair request finds the hint row the NACK wrote, so it names none.
            writtenRepairHintEffectId: undefined
        });

        expect(await readRetainedWork(admissionStore, workQueue)).toEqual([{
            kind: 'repair-hint',
            msgId: 'message',
            request: {
                trigger: 'nack',
                requestedByPeerId: 'receiver',
                orderingTrackKey: 'stream:sender:7',
                missingRanges: gap,
                gapRequestNumber: 1,
                failedPeerIds: []
            }
        }]);
    });

    it('completes a frozen 256-peer audience after diagnostic ACK history is already full', async () => {
        const { admissionStore, control, state } = createFixture();
        const expectedPeerIds = Array.from({ length: 256 }, (_, index) => `peer-${index}`);
        await seedObligation(admissionStore, {
            targets: { mode: 'multicast', groupRef: ROOM_REF },
            expectedPeerIds,
            ackedPeerIds: expectedPeerIds.slice(0, -1),
            ordering: undefined,
            retryTracking: undefined
        });
        const values = [
            ...expectedPeerIds.slice(0, -1).map((fromPeerId, observedAtEpochMs) => (toTestALAckPayload({
                ackedMsgId: 'message',
                originPeerId: 'sender',
                logicalRecipientPeerId: fromPeerId,
                fromPeerId,
                toPeerId: 'sender',
                status: 'delivered' as const,
                observedAtEpochMs,
                carrier: 'ws' as const
            }))),
            toTestALAckPayload({
                ackedMsgId: 'message',
                originPeerId: 'sender',
                logicalRecipientPeerId: 'peer-0',
                fromPeerId: 'peer-0',
                toPeerId: 'sender',
                status: 'accepted' as const,
                observedAtEpochMs: 256,
                carrier: 'ws' as const
            })
        ];
        const key = 'outbound-control:control:acks:message';
        state.data.set(key, {
            key,
            value: { kind: 'acks', values },
            expireAtTimestamp: Date.now() + 60_000
        });

        expect(await control.admit(toTestALOutboundControlAdmission(controlMessage('ack', 'peer-255'), 'peer', undefined))).toEqual({ kind: 'committed' });
        expect(await admissionStore.readPendingAck({ originPeerId: 'sender', msgId: 'message' })).toBeUndefined();
        expect(decodeALAdmissionControlValue(state.data.get(key)?.value, 'message', 'acks').values).toHaveLength(256);
    });

    it('answers a control whose stored history the previous build wrote with ALAdmissionCorruptionError and writes nothing', async () => {
        const { admissionStore, control, state } = createFixture();
        await seedDirectObligation(admissionStore);
        const { proof: _proof, ...previousAck } = toTestALAckPayload({
            ackedMsgId: 'message',
            originPeerId: 'sender',
            logicalRecipientPeerId: 'receiver',
            fromPeerId: 'receiver',
            toPeerId: 'sender',
            status: 'accepted',
            carrier: 'ws'
        });
        const key = 'outbound-control:control:acks:message';
        const row = { key, value: { kind: 'acks', values: [previousAck] }, expireAtTimestamp: Date.now() + 60_000 };
        state.data.set(key, row);
        const baseline = [...state.data];

        await expect(control.admit(toTestALOutboundControlAdmission(controlMessage('ack'), 'peer', undefined))).rejects.toBeInstanceOf(
            ALAdmissionCorruptionError
        );
        expect(state.data.get(key)).toEqual(row);
        expect([...state.data]).toEqual(baseline);
    });

    it('refuses a control on its next in-call attempt when message ownership changes after its read', async () => {
        const { backend, admissionStore, workQueue, control, state } = createFixture();
        await seedDirectObligation(admissionStore);
        const write = backend.write.bind(backend);
        vi.spyOn(backend, 'write').mockImplementationOnce(async (operation) => {
            await write(async (transaction) => {
                await transaction.set('outbound-control:msg-owner:message', 'other-sender');
            });
            return await write(operation);
        });

        // The lost attempt's next one reads the new owner and refuses the control, so nothing parks.
        expect(await control.admit(toTestALOutboundControlAdmission(controlMessage('ack'), 'peer', undefined))).toEqual({
            kind: 'rejected',
            reason: 'AL control has no retained outbound message obligation'
        });
        expect(state.data.has('outbound-control:control:acks:message')).toBe(false);
        expect(await readRetainedWork(admissionStore, workQueue)).toEqual([]);
    });

    it('schedules the not-yet-in-sync retry when the runtime replays a conflicted control admission', async () => {
        const { backend, admissionStore, workQueue } = createFixture();
        await seedDirectObligation(admissionStore, { enabled: true, maxAttempts: 2, retryDelayMs: 5_000 });
        const runtime = createOutboundTestRuntimeFor<ALOutboundTransportMessage>({
            stores: { admissionStore, workQueue },
            decodePreparedMessage: decodeALOutboundTransportMessage,
            // The admitted policy carries the retry budget; the planner only re-plans the stored message.
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: []
            }),
            sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true })
        });
        await runtime.ready();
        loseCommits(backend, AL_OUTBOUND_COMMIT_ATTEMPTS);

        expect(await runtime.acceptControlMessage(notYetInSyncNack(), 'peer')).toEqual({ kind: 'pending-control' });
        await runOutboundWorkTask(runtime);

        // The replayed admission owes the same retry the direct path writes; without it the nack is lost.
        await expect.poll(async () => (await readRetainedWork(admissionStore, workQueue)).map((payload) => payload.kind)).toContain('nack-retry');
    });

    it('schedules the not-yet-in-sync retry when a sender commit lands right after the replayed NACK\'s commit', async () => {
        const { backend, admissionStore, workQueue } = createFixture();
        await seedDirectObligation(admissionStore, { enabled: true, maxAttempts: 2, retryDelayMs: 5_000 });
        const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
        const runtime = createOutboundTestRuntimeFor<ALOutboundTransportMessage>({
            stores: { admissionStore, workQueue },
            diagnostics: (event) => diagnostics.push(event),
            decodePreparedMessage: decodeALOutboundTransportMessage,
            planOutgoingMessage: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [] }),
            sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true })
        });
        await runtime.ready();
        const senderCommit = loseCommitsThenLandSenderCommit(backend, admissionStore);
        const nack = notYetInSyncNack();
        expect(await runtime.acceptControlMessage(nack, 'peer')).toEqual({ kind: 'pending-control' });

        await runOutboundWorkTask(runtime);

        const outcomes = () => diagnostics.flatMap((event) => event.kind === 'control-admission' && event.msgId === nack.id.msgId ? [event.outcome] : []);
        // The replay commits the NACK; the sender's commit of another message lands before any later write, or now.
        await expect.poll(outcomes, { timeout: 3_000 }).toContain('committed');
        await senderCommit.land();
        await runOutboundWorkTask(runtime);

        // A NACK whose commit landed owes the retry; without it the not-yet-in-sync answer is lost.
        expect((await readRetainedWork(admissionStore, workQueue)).map((payload) => payload.kind)).toContain('nack-retry');
        expect(outcomes()).toEqual(['pending-control', 'committed']);
        await runtime.dispose();
    }, 10_000);

    it('states the committed outcome of a gap NACK whose conflicted admission its replay commits', async () => {
        const { backend, admissionStore, workQueue } = createFixture();
        await seedOrderedObligation(admissionStore);
        const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
        const runtime = createOutboundTestRuntimeFor<ALOutboundTransportMessage>({
            stores: { admissionStore, workQueue },
            diagnostics: (event) => diagnostics.push(event),
            decodePreparedMessage: decodeALOutboundTransportMessage,
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: []
            }),
            sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true })
        });
        await runtime.ready();
        // Receipts of the same send committing between each of the NACK's reads and its write: the owner's fence moved.
        loseCommits(backend, AL_OUTBOUND_COMMIT_ATTEMPTS);
        const nack = orderedGapNack('stream:sender:7', [{ from: 2, to: 2 }]);

        expect(await runtime.acceptControlMessage(nack, 'peer')).toEqual({ kind: 'pending-control' });
        await runOutboundWorkTask(runtime);

        // The replay is the admission that commits; without its outcome the control's verdict is never kept.
        await expect.poll(() => diagnostics.flatMap((event) => event.kind === 'control-admission' && event.msgId === nack.id.msgId ? [event.outcome] : []))
            .toEqual(['pending-control', 'committed']);
        await runtime.dispose();
    });

    it('starts a work batch only for a control admission that wrote', async () => {
        const { admissionStore, workQueue } = createFixture();
        await seedDirectObligation(admissionStore);
        const runtime = createOutboundTestRuntimeFor<ALOutboundTransportMessage>({
            stores: { admissionStore, workQueue },
            // An engine the runtime does not own never ticks, so a claim proves the commit woke a batch.
            queueEngine: new InboxOutboxEngine(),
            decodePreparedMessage: decodeALOutboundTransportMessage,
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: []
            }),
            sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true })
        });
        await runtime.ready();
        const claimed = vi.spyOn(workQueue, 'reserveEntries');

        const foreign = newALRepairControlMessage(
            { v: 4, msgId: 'control-foreign', senderId: 'receiver', ts: 1, traceId: 'trace-al-outbound-control-admission' },
            { fromPeerId: 'receiver', toPeerId: 'sender', msgId: 'unowned', reason: 'retransmit', observedAtEpochMs: 1 }
        );
        expect(await runtime.acceptControlMessage(foreign, 'peer')).toEqual({ kind: 'not-handled' });
        expect(claimed).not.toHaveBeenCalled();

        expect(await runtime.acceptControlMessage(repairControl(1), 'peer')).toEqual({ kind: 'committed' });
        await expect.poll(() => claimed.mock.calls.length).toBeGreaterThan(0);
    });

    it('commits an accepted repair and the work it forwards in one transaction', async () => {
        const { backend, admissionStore, workQueue, control } = createFixture();
        await seedDirectObligation(admissionStore);
        const commits = recordALOutboundCommits(backend, admissionStore.namespace);

        expect(await control.admit(toTestALOutboundControlAdmission(repairControl(1), 'peer', undefined))).toEqual(COMMITTED_WRITING_HINT);

        // One commit carries the accepted repair history and the hint it forwards; a split write fails here.
        expect(commits).toHaveLength(1);
        expect(commits[0]!.workKinds).toEqual(['repair-hint']);
        expect(commits[0]!.storeKeys).toContainEqual(expect.stringContaining(':control:repairs:'));
        expect((await readRetainedWork(admissionStore, workQueue)).map((payload) => payload.kind))
            .toEqual(['repair-hint']);
    });

    it('commits a peer control on its third in-call attempt when its first two commits lose, parking nothing', async () => {
        const { backend, admissionStore, workQueue, control } = createFixture();
        await seedDirectObligation(admissionStore);
        const outcomes = loseCommits(backend, AL_OUTBOUND_COMMIT_ATTEMPTS - 1);

        expect(await control.admit(toTestALOutboundControlAdmission(controlMessage('ack'), 'peer', undefined))).toEqual({ kind: 'committed' });

        expect(outcomes).toEqual(['lost', 'lost', 'written']);
        expect(await readRetainedWork(admissionStore, workQueue)).toEqual([]);
    });

    it('parks a peer control only after all its in-call attempts lose their commits', async () => {
        const { backend, admissionStore, workQueue, control } = createFixture();
        await seedDirectObligation(admissionStore);
        const outcomes = loseCommits(backend, AL_OUTBOUND_COMMIT_ATTEMPTS);

        expect(await control.admit(toTestALOutboundControlAdmission(controlMessage('ack'), 'peer', undefined))).toEqual({ kind: 'pending-control' });

        expect(outcomes).toEqual(['lost', 'lost', 'lost']);
        expect((await readRetainedWork(admissionStore, workQueue)).map((payload) => payload.kind))
            .toEqual(['admit-control']);
    });

    it('reads the recipient proof once per call, whatever its in-call attempts', async () => {
        const { backend, admissionStore, control } = createFixture();
        await seedDirectObligation(admissionStore);
        const outcomes = loseCommits(backend, AL_OUTBOUND_COMMIT_ATTEMPTS - 1);
        // The private proof read, reached through the prototype as a test of a call's internals must.
        const prototype = ALOutboundControlAdmission.prototype as never as Record<'readRecipientProof', (...input: never[]) => Promise<object>>;
        const readRecipientProof = prototype.readRecipientProof;
        const proofReads: string[] = [];
        vi.spyOn(prototype, 'readRecipientProof').mockImplementation(function (this: object, ...input) {
            proofReads.push('read');
            return readRecipientProof.apply(this, input);
        });

        expect(await control.admit(toTestALOutboundControlAdmission(controlMessage('ack'), 'peer', undefined))).toEqual({ kind: 'committed' });

        expect(outcomes).toEqual(['lost', 'lost', 'written']);
        expect(proofReads).toEqual(['read']);
    });

    it('states the not-yet-in-sync exhaustion when its retry budget is spent (D56)', async () => {
        const { backend, admissionStore, workQueue } = createFixture();
        await seedDirectObligation(admissionStore, {
            enabled: true,
            maxAttempts: 2,
            retryDelayMs: 5_000
        });
        await backend.write(async (transaction) => {
            await transaction.set('outbound-control:not-yet-in-sync-retry:message', {
                msgId: 'message',
                attempts: 2,
                pendingEffectId: toALOutboundEffectId(['nack-retry', 'message', 'not-yet-in-sync', 2])
            }, Date.now() + 30_000);
        });
        const settlements: ALDeliverySettlement[] = [];
        const runtime = createOutboundTestRuntimeFor<ALOutboundTransportMessage>({
            stores: { admissionStore, workQueue },
            carrier: 'rtc',
            settlements: (settlement) => settlements.push(settlement),
            decodePreparedMessage: decodeALOutboundTransportMessage,
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: []
            }),
            sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true })
        });
        await runtime.ready();

        expect(await runtime.acceptControlMessage(notYetInSyncNack(), 'peer')).toEqual({
            kind: 'committed'
        });

        expect(settlements.filter((settlement) => settlement.kind === 'not-yet-in-sync-exhausted'))
            .toEqual([{
                kind: 'not-yet-in-sync-exhausted',
                msgId: 'message',
                carrier: 'rtc',
                lane: 'durable',
                atMs: expect.any(Number),
                detail: 'The not-yet-in-sync retry budget of 2 ran out.',
                traceId: 'trace-al-outbound-control-admission'
            }]);
    });

    it('commits a not-yet-in-sync NACK and the retry it owes in one transaction, fenced on the message alone', async () => {
        const { backend, admissionStore, workQueue, state } = createFixture();
        await seedDirectObligation(admissionStore, { enabled: true, maxAttempts: 2, retryDelayMs: 5_000 });
        const runtime = createNotYetInSyncRuntime(admissionStore, workQueue, []);
        await runtime.ready();
        const commits = recordALOutboundCommits(backend, admissionStore.namespace);

        expect(await runtime.acceptControlMessage(notYetInSyncNack(), 'peer')).toEqual({ kind: 'committed' });

        // One commit carries the NACK, its retry's work row and the record that counts it; a split write fails here.
        expect(commits[0]!.workKinds).toEqual(['nack-retry']);
        expect(commits[0]!.storeKeys).toEqual(expect.arrayContaining([
            'outbound-control:control:nacks:message',
            'outbound-control:not-yet-in-sync-retry:message'
        ]));
        // The retry moves no sender version: a commit of the sender's other messages never conflicts with it.
        expect(commits.flatMap((commit) => commit.storeKeys)).not.toContain('outbound-control:version:sender');
        expect(state.data.get('outbound-control:not-yet-in-sync-retry:message')?.value).toEqual({
            msgId: 'message',
            attempts: 1,
            pendingEffectId: toALOutboundEffectId(['nack-retry', 'message', 'not-yet-in-sync', 1])
        });
        await runtime.dispose();
    });

    it('rolls back a not-yet-in-sync NACK with its retry when its message moved, and its next attempt writes both', async () => {
        const { backend, admissionStore, workQueue, state, control } = createFixture();
        await seedDirectObligation(admissionStore, { enabled: true, maxAttempts: 2, retryDelayMs: 5_000 });
        const runtime = createNotYetInSyncRuntime(admissionStore, workQueue, []);
        await runtime.ready();
        const write = backend.write.bind(backend);
        const observed: string[] = [];
        vi.spyOn(backend, 'write').mockImplementation(async (operation, executionExpiresAtMs) => {
            observed.push(state.data.has('outbound-control:not-yet-in-sync-retry:message') ? 'retry' : 'none');
            if (observed.length === 1) {
                // A repair of the same message commits between the NACK's read and its write: the message's version moved.
                expect(await control.admit(toTestALOutboundControlAdmission(repairControl(1), 'peer', undefined))).toEqual(COMMITTED_WRITING_HINT);
            }
            return await write(operation, executionExpiresAtMs);
        });

        expect(await runtime.acceptControlMessage(notYetInSyncNack(), 'peer')).toEqual({ kind: 'committed' });

        // The NACK's first write, the repair's, then the NACK's next attempt: neither lost write left the retry.
        expect(observed).toEqual(['none', 'none', 'none']);
        expect(state.data.get('outbound-control:not-yet-in-sync-retry:message')?.value).toMatchObject({ attempts: 1 });
        expect((await readRetainedWork(admissionStore, workQueue)).map((payload) => payload.kind).filter((kind) => kind === 'nack-retry'))
            .toEqual(['nack-retry']);
        await runtime.dispose();
    });

    it('writes no second retry for a not-yet-in-sync NACK while the retry it recorded still waits', async () => {
        const { backend, admissionStore, workQueue, state } = createFixture();
        await seedDirectObligation(admissionStore, { enabled: true, maxAttempts: 3, retryDelayMs: 5_000 });
        const pendingEffectId = toALOutboundEffectId(['nack-retry', 'message', 'not-yet-in-sync', 1]);
        await backend.write(async (transaction) => {
            await transaction.set('outbound-control:not-yet-in-sync-retry:message', {
                msgId: 'message',
                attempts: 1,
                pendingEffectId
            }, Date.now() + 30_000);
        });
        await workQueue.enqueue(computeALOutboundWorkEntry({
            namespace: admissionStore.namespace,
            effectId: pendingEffectId,
            payload: { kind: 'nack-retry', msgId: 'message', reason: 'not-yet-in-sync' },
            observedAtMs: Date.now(),
            retryAtMs: Date.now() + 30_000,
            expireAtTimestamp: Date.now() + 30_000
        }));
        const runtime = createNotYetInSyncRuntime(admissionStore, workQueue, []);
        await runtime.ready();

        expect(await runtime.acceptControlMessage(notYetInSyncNack(), 'peer')).toEqual({ kind: 'committed' });

        expect(state.data.get('outbound-control:not-yet-in-sync-retry:message')?.value).toMatchObject({ attempts: 1 });
        expect((await readRetainedWork(admissionStore, workQueue)).map((payload) => payload.kind).filter((kind) => kind === 'nack-retry'))
            .toEqual(['nack-retry']);
        await runtime.dispose();
    });

    it('writes neither a retry nor its record for a not-yet-in-sync NACK whose retry budget is spent', async () => {
        const { backend, admissionStore, workQueue, state } = createFixture();
        await seedDirectObligation(admissionStore, { enabled: true, maxAttempts: 2, retryDelayMs: 5_000 });
        const record = {
            msgId: 'message',
            attempts: 2,
            pendingEffectId: toALOutboundEffectId(['nack-retry', 'message', 'not-yet-in-sync', 2])
        };
        await backend.write(async (transaction) => {
            await transaction.set('outbound-control:not-yet-in-sync-retry:message', record, Date.now() + 30_000);
        });
        const settlements: ALDeliverySettlement[] = [];
        const runtime = createNotYetInSyncRuntime(admissionStore, workQueue, settlements);
        await runtime.ready();

        expect(await runtime.acceptControlMessage(notYetInSyncNack(), 'peer')).toEqual({ kind: 'committed' });

        expect(state.data.get('outbound-control:not-yet-in-sync-retry:message')?.value).toEqual(record);
        expect((await readRetainedWork(admissionStore, workQueue)).map((payload) => payload.kind)).not.toContain('nack-retry');
        expect(settlements.map((settlement) => settlement.kind)).toContain('not-yet-in-sync-exhausted');
        await runtime.dispose();
    });

    it('schedules no not-yet-in-sync retry for a message whose end landed between the NACK\'s read and its commit', async () => {
        const { backend, admissionStore, workQueue } = createFixture();
        await seedDirectObligation(admissionStore, { enabled: true, maxAttempts: 2, retryDelayMs: 5_000 });
        const runtime = createNotYetInSyncRuntime(admissionStore, workQueue, []);
        await runtime.ready();
        endMessageBeforeNextCommit(backend, admissionStore);

        // The end moved the message's version: the NACK's commit, its retry with it, conflicts, and its next attempt
        // reads the end.
        expect(await runtime.acceptControlMessage(notYetInSyncNack(), 'peer')).toEqual({
            kind: 'rejected',
            reason: 'AL control names a message that has ended'
        });

        expect((await admissionStore.readStoredMessage('message'))?.ended).toBe(true);
        expect((await readRetainedWork(admissionStore, workQueue)).map((payload) => payload.kind)).not.toContain('nack-retry');
    });

    it('states no not-yet-in-sync exhaustion for a message whose end landed between the NACK\'s read and its commit', async () => {
        const { backend, admissionStore, workQueue } = createFixture();
        await seedDirectObligation(admissionStore, { enabled: true, maxAttempts: 2, retryDelayMs: 5_000 });
        await backend.write(async (transaction) => {
            await transaction.set('outbound-control:not-yet-in-sync-retry:message', {
                msgId: 'message',
                attempts: 2,
                pendingEffectId: toALOutboundEffectId(['nack-retry', 'message', 'not-yet-in-sync', 2])
            }, Date.now() + 30_000);
        });
        const settlements: ALDeliverySettlement[] = [];
        const runtime = createNotYetInSyncRuntime(admissionStore, workQueue, settlements);
        await runtime.ready();
        endMessageBeforeNextCommit(backend, admissionStore);

        // The end moved the message's version: the NACK's commit, its retry with it, conflicts, and its next attempt
        // reads the end.
        expect(await runtime.acceptControlMessage(notYetInSyncNack(), 'peer')).toEqual({
            kind: 'rejected',
            reason: 'AL control names a message that has ended'
        });

        expect((await admissionStore.readStoredMessage('message'))?.ended).toBe(true);
        expect(settlements.filter((settlement) => settlement.kind === 'not-yet-in-sync-exhausted')).toEqual([]);
    });

    it.each(TERMINAL_NACK_REASONS)(
        'ends a receipt a hop refused for good (%s): its acknowledgement, then receipt-exhausted',
        async (reason) => {
            const facts: ALOutboundSettlementFact[] = [];
            const { admissionStore, control } = createFixture(facts);
            await seedDirectObligation(admissionStore);

            expect(await control.admit(toTestALOutboundControlAdmission(terminalNack(reason), 'peer', undefined))).toEqual({ kind: 'committed' });

            // The row stays as the final snapshot of the refusal; the message ended with it.
            expect(await admissionStore.readPendingAck({ originPeerId: 'sender', msgId: 'message' }))
                .toMatchObject({ refusedPeers: [{ peerId: 'receiver', reason }] });
            expect((await admissionStore.readStoredMessage('message'))?.ended).toBe(true);
            expect(facts.map((fact) => fact.kind)).toEqual(['acknowledgement', 'receipt-exhausted']);
            expect(facts[1]).toEqual({
                kind: 'receipt-exhausted',
                msgId: 'message',
                mode: 'hop',
                confirmedPeerIds: [],
                refusedPeerIds: ['receiver'],
                unconfirmedPeerIds: [],
                outsideAudiencePeerIds: [],
                cause: 'hop-refused',
                refusals: [{ peerId: 'receiver', reason }],
                detail: `Hop receiver refused the message: ${reason}.`,
                traceId: 'trace-al-outbound-control-admission'
            });
        }
    );

    it('states only the acknowledgement when a hop refuses a receipt that already completed', async () => {
        const facts: ALOutboundSettlementFact[] = [];
        const { admissionStore, control } = createFixture(facts);
        await seedObligation(admissionStore, {
            targets: { mode: 'unicast', toPeerId: 'receiver' },
            expectedPeerIds: ['receiver'],
            ackedPeerIds: ['receiver'],
            ordering: undefined,
            retryTracking: undefined
        });

        expect(await control.admit(toTestALOutboundControlAdmission(terminalNack('stale'), 'peer', undefined))).toEqual({ kind: 'committed' });

        expect(facts.map((fact) => fact.kind)).toEqual(['acknowledgement']);
    });
});

describe('a relay rejection of a retained send (R-S2c-ii-5)', () => {
    it('admits the trusted server resync-required NACK for a send that tracks no receipt, naming no server id', async () => {
        const settlements: ALOutboundSettlementFact[] = [];
        const { admissionStore, control } = createFixture(settlements);
        await seedReceiptlessRoomObligation(admissionStore);

        expect(await control.admit(toTestALOutboundControlAdmission(resyncNack('ws-server-1'), 'trusted-server', undefined))).toEqual({ kind: 'committed' });

        expect(settlements).toEqual([{
            kind: 'relay-rejected',
            msgId: 'message',
            relayRejection: { relay: 'trusted-server', reason: 'resync-required' },
            detail: 'The server relay refused the message: resync-required.',
            traceId: 'trace-al-outbound-control-admission'
        }]);
    });

    it('refuses the same NACK from a peer on the same carrier: trust follows the source, never the carrier', async () => {
        const settlements: ALOutboundSettlementFact[] = [];
        const { admissionStore, control, state } = createFixture(settlements);
        await seedReceiptlessRoomObligation(admissionStore);
        const seeded = [...state.data];

        expect(await control.admit(toTestALOutboundControlAdmission(resyncNack('other-session'), 'peer', undefined))).toEqual({
            kind: 'rejected',
            reason: 'AL repair sender has no retained outbound obligation'
        });
        expect([...state.data]).toEqual(seeded);
        expect(settlements).toEqual([]);
    });

    it('still refuses a trusted server NACK that answers another owner or carries foreign ordering hints', async () => {
        const { admissionStore, control } = createFixture();
        await seedReceiptlessRoomObligation(admissionStore);

        expect(
            (await control.admit(toTestALOutboundControlAdmission(resyncNack('ws-server-1', { toPeerId: 'someone-else' }), 'trusted-server', undefined))).kind
        )
            .toBe('rejected');
        expect((await control.admit(toTestALOutboundControlAdmission(resyncNack('ws-server-1', { hints: 'foreign-track' }), 'trusted-server', undefined))).kind)
            .toBe('rejected');
    });

    it('admits the trusted server unauthorized NACK for a sent message with no receipt row, stating the refusal (S3c-i C3)', async () => {
        const settlements: ALOutboundSettlementFact[] = [];
        const { admissionStore, control } = createFixture(settlements);
        await seedReceiptlessRoomObligation(admissionStore);

        expect(await control.admit(toTestALOutboundControlAdmission(refusalNack('ws-server-1', 'unauthorized'), 'trusted-server', undefined))).toEqual({
            kind: 'committed'
        });

        expect(settlements).toEqual([{
            kind: 'relay-rejected',
            msgId: 'message',
            relayRejection: { relay: 'trusted-server', reason: 'unauthorized' },
            detail: 'The server relay refused the message: unauthorized.',
            traceId: 'trace-al-outbound-control-admission'
        }]);
    });

    it('admits the trusted server membership-fenced NACK for a sent message with no receipt row, stating the fence', async () => {
        const settlements: ALOutboundSettlementFact[] = [];
        const { admissionStore, control } = createFixture(settlements);
        await seedReceiptlessRoomObligation(admissionStore);

        expect(await control.admit(toTestALOutboundControlAdmission(refusalNack('ws-server-1', 'membership-fenced'), 'trusted-server', undefined))).toEqual({
            kind: 'committed'
        });

        expect(settlements).toEqual([{
            kind: 'relay-rejected',
            msgId: 'message',
            relayRejection: { relay: 'trusted-server', reason: 'membership-fenced' },
            detail: 'The server relay refused the message: membership-fenced.',
            traceId: 'trace-al-outbound-control-admission'
        }]);
    });

    it('states a peer membership-fenced NACK before any receipt row as rejected by that peer', async () => {
        const settlements: ALOutboundSettlementFact[] = [];
        const { admissionStore, control } = createFixture(settlements);
        await seedReceiptlessUnicastObligation(admissionStore);

        expect(await control.admit(toTestALOutboundControlAdmission(refusalNack('receiver', 'membership-fenced'), 'peer', undefined))).toEqual({
            kind: 'committed'
        });

        expect(settlements).toEqual([{
            kind: 'relay-rejected',
            msgId: 'message',
            relayRejection: { relay: 'peer', peerId: 'receiver', reason: 'membership-fenced' },
            detail: 'Hop receiver refused the message: membership-fenced.',
            traceId: 'trace-al-outbound-control-admission'
        }]);
    });

    it('still refuses a membership-fenced NACK from a peer the send owes nothing', async () => {
        const settlements: ALOutboundSettlementFact[] = [];
        const { admissionStore, control, state } = createFixture(settlements);
        await seedReceiptlessRoomObligation(admissionStore);
        const seeded = [...state.data];

        expect(await control.admit(toTestALOutboundControlAdmission(refusalNack('other-session', 'membership-fenced'), 'peer', undefined))).toEqual({
            kind: 'rejected',
            reason: 'AL repair sender has no retained outbound obligation'
        });
        expect([...state.data]).toEqual(seeded);
        expect(settlements).toEqual([]);
    });

    it('still refuses a frozen recipient\'s membership-fenced NACK for a receiptless room send frozen to an audience', async () => {
        const settlements: ALOutboundSettlementFact[] = [];
        const { admissionStore, control, state } = createFixture(settlements);
        await seedReceiptlessObligation(
            admissionStore,
            toALFrozenMulticastMessage(createSentMessage({ mode: 'multicast', groupRef: ROOM_REF }, RESYNC_TRACK_POSITION), {
                recipientPeerIds: ['receiver', 'other-receiver'],
                snapshotVersion: 1
            })
        );
        const seeded = [...state.data];

        expect(await control.admit(toTestALOutboundControlAdmission(refusalNack('receiver', 'membership-fenced'), 'peer', undefined))).toEqual({
            kind: 'rejected',
            reason: 'AL repair sender has no retained outbound obligation'
        });
        expect([...state.data]).toEqual(seeded);
        expect(settlements).toEqual([]);
        // The origin does know `receiver` as a recipient of this send: it takes a repair request from it, and from no peer outside the frozen audience.
        expect(await control.admit(toTestALOutboundControlAdmission(controlMessage('repair', 'other-session'), 'peer', undefined))).toEqual({
            kind: 'rejected',
            reason: 'AL repair sender has no retained outbound obligation'
        });
        expect(await control.admit(toTestALOutboundControlAdmission(controlMessage('repair', 'receiver'), 'peer', undefined))).toEqual(COMMITTED_WRITING_HINT);
    });

    it.each(
        [
            { name: 'the same NACK from a peer', seed: 'receiptless', reason: 'unauthorized', source: 'peer' },
            { name: 'a trusted server NACK with another reason', seed: 'receiptless', reason: 'expired', source: 'trusted-server' },
            {
                name: 'a trusted server unauthorized NACK while a receipt row expects other peers',
                seed: 'receipted',
                reason: 'unauthorized',
                source: 'trusted-server'
            }
        ] as const
    )('refuses $name: only the trusted server refusing an unreceipted send needs no expected peer', async ({ seed, reason, source }) => {
        const settlements: ALOutboundSettlementFact[] = [];
        const { admissionStore, control, state } = createFixture(settlements);
        await (seed === 'receiptless' ? seedReceiptlessRoomObligation(admissionStore) : seedMulticastObligation(admissionStore));
        const seeded = [...state.data];

        expect(await control.admit(toTestALOutboundControlAdmission(refusalNack('ws-server-1', reason), source, undefined))).toEqual({
            kind: 'rejected',
            reason: 'AL repair sender has no retained outbound obligation'
        });
        expect([...state.data]).toEqual(seeded);
        expect(settlements).toEqual([]);
    });

    it('admits a unicast refusal from the hop its receipt tracks, not only from its addressee (R-S3c-i-28)', async () => {
        const settlements: ALOutboundSettlementFact[] = [];
        const { admissionStore, control } = createFixture(settlements);
        await seedTrackedHopUnicastObligation(admissionStore);

        expect(await control.admit(toTestALOutboundControlAdmission(refusalNack('ws-server-1', 'unauthorized'), 'trusted-server', undefined))).toEqual({
            kind: 'committed'
        });

        expect(settlements).toMatchObject([
            { kind: 'acknowledgement', msgId: 'message' },
            {
                kind: 'receipt-exhausted',
                cause: 'hop-refused',
                refusals: [{ peerId: 'ws-server-1', reason: 'unauthorized' }],
                detail: 'Hop ws-server-1 refused the message: unauthorized.'
            }
        ]);
        expect(await admissionStore.readReceiptState({ originPeerId: 'sender', msgId: 'message' })).toBeUndefined();
    });

    it('still refuses a unicast refusal from a peer that is neither its addressee nor a hop its receipt tracks', async () => {
        const settlements: ALOutboundSettlementFact[] = [];
        const { admissionStore, control, state } = createFixture(settlements);
        await seedTrackedHopUnicastObligation(admissionStore);
        const seeded = [...state.data];

        expect(await control.admit(toTestALOutboundControlAdmission(refusalNack('stranger', 'unauthorized'), 'peer', undefined))).toEqual({
            kind: 'rejected',
            reason: 'AL repair sender has no retained outbound obligation'
        });
        expect([...state.data]).toEqual(seeded);
        expect(settlements).toEqual([]);
    });

    it('ends the receipt of a relay-rejected send, so nothing retries it', async () => {
        const { admissionStore, control } = createFixture();
        await seedDirectObligation(admissionStore);

        expect(await control.admit(toTestALOutboundControlAdmission(resyncNack('receiver', { hints: 'none' }), 'peer', undefined))).toEqual({
            kind: 'committed'
        });

        expect(await admissionStore.readReceiptState({ originPeerId: 'sender', msgId: 'message' })).toBeUndefined();
    });
});

/** The next `count` control commits each lose to a concurrent writer; the spy counts every write after them too. */
/** Loses the first `count` writes as typed conflicts; the returned log names each write's outcome in order. */
function loseCommits(backend: InMemoryAdmissionBackend, count: number): string[] {
    const outcomes: string[] = [];
    const write = backend.write.bind(backend);
    vi.spyOn(backend, 'write').mockImplementation(async (operation, executionExpiresAtMs) => {
        if (outcomes.length < count) {
            outcomes.push('lost');
            throw new ALAdmissionBackendConflictError('simulated outbound control conflict');
        }
        outcomes.push('written');
        return write(operation, executionExpiresAtMs);
    });
    return outcomes;
}

/**
 * Every in-call attempt of a control loses its commit; once a later commit is written, the sender admits another message
 * on a track before the next write, or when `land` is called first: that commit fences the sender and moves its version.
 */
function loseCommitsThenLandSenderCommit(
    backend: InMemoryAdmissionBackend,
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>
): { readonly land: () => Promise<void>; } {
    let lost = 0;
    let written = false;
    let landing: Promise<void> | undefined;
    const land = async (): Promise<void> => {
        landing ??= (async () => {
            const sent = createSentMessage({ mode: 'unicast', toPeerId: 'receiver' }, { orderingKey: 'stream', epoch: 1, seq: 1 });
            const other = await readOutboundTestAdmission({
                store: admissionStore,
                message: { ...sent, id: { ...sent.id, msgId: 'other' } },
                creationNow: () => Temporal.Now.instant(),
                clock: { nowMs: () => Date.now() },
                planner: (planned) => ({ msg: planned, dropReasonCode: undefined, lane: 'durable', preparedMessages: [] })
            });
            expect(await admissionStore.commitBundle(other)).toBe('committed');
        })();
        await landing;
    };
    const write = backend.write.bind(backend);
    vi.spyOn(backend, 'write').mockImplementation(async (operation, executionExpiresAtMs) => {
        if (lost < AL_OUTBOUND_COMMIT_ATTEMPTS) {
            lost += 1;
            throw new ALAdmissionBackendConflictError('simulated outbound control conflict');
        }
        if (written && landing === undefined) {
            await land();
        }
        written = true;
        return write(operation, executionExpiresAtMs);
    });
    return { land };
}

function createFixture(settlements?: ALOutboundSettlementFact[]): ControlAdmissionFixture {
    const state = createInMemoryALAdmissionState();
    const backend = new InMemoryAdmissionBackend(state, Date.now);
    const admissionStore = createALOutboundAdmissionStore({
        nowMs: Date.now,
        canonicalScope: 'outbound-control',
        decodePrepared: decodeALOutboundTransportMessage,
        namespace: 'outbound-control',
        backend,
        supersedenceTrackTtlMs: 300000,
        retention: normalizeALRuntimeStoreRetention()
    });
    return {
        backend,
        admissionStore,
        state,
        workQueue: state.workQueue,
        control: createTestALOutboundControlAdmission({
            admissionStore,
            workQueue: state.workQueue,
            nowMs: Date.now,
            carrier: 'ws',
            recipientAuthentication: { kind: 'carrier' },
            settlements: settlements === undefined ? undefined : (fact) => settlements.push(fact)
        })
    };
}

/** An owner whose admitted policy carries the retry budget; its planner only re-plans the stored message. */
function createNotYetInSyncRuntime(
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>,
    workQueue: QueueBoxResourceEntryRepository,
    settlements: ALDeliverySettlement[]
) {
    return createOutboundTestRuntimeFor<ALOutboundTransportMessage>({
        stores: { admissionStore, workQueue },
        settlements: (settlement) => settlements.push(settlement),
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [] }),
        sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true })
    });
}

/** Right before the next backend commit runs, a terminal commit ends the message, moving its version. */
function endMessageBeforeNextCommit(
    backend: InMemoryAdmissionBackend,
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>
): void {
    const write = backend.write.bind(backend);
    vi.spyOn(backend, 'write').mockImplementationOnce(async (body) => {
        const read = await admissionStore.readRepairMessage('message', (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: []
        }));
        expect(
            await admissionStore.commitBundle(toALOutboundMessageEndBundle({
                senderId: 'sender',
                msgId: 'message',
                stored: read.storedMessage,
                expectedVersion: read.clientRecord?.version,
                messageVersion: read.messageVersion,
                openReceipt: read.pendingAck,
                firstHopWait: read.firstHopWait
            }))
        ).toBe('committed');
        return await write(body);
    });
}

/** The work rows the owner retained for this scope, decoded the way its worker decodes them. */
async function readRetainedWork(
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>,
    workQueue: QueueBoxResourceEntryRepository
): Promise<readonly ALOutboundDurableEffect<ALOutboundTransportMessage>[]> {
    const page = await workQueue.readWorkPage({
        typeId: toALOutboundWorkType(admissionStore.namespace),
        status: EntityStatus.NEW,
        maxToRead: 10,
        order: 'key',
        cursor: null
    });
    return await Promise.all(
        page.entries.map(async (entry) => (await admissionStore.readWorkSnapshot(entry, undefined)).payload)
    );
}

/** Records what each backend write commits, so a commit boundary can be asserted rather than coexistence. */
function recordALOutboundCommits(
    backend: InMemoryAdmissionBackend,
    namespace: string
): readonly ALOutboundCommitObservation[] {
    const write = backend.write.bind(backend);
    const commits: ALOutboundCommitObservation[] = [];
    vi.spyOn(backend, 'write').mockImplementation((run, executionExpiresAtMs) => {
        const commit: ALOutboundCommitObservation = { storeKeys: [], workKinds: [] };
        commits.push(commit);
        return write(async (tx) =>
            await run({
                read: <V>(key: string, decode: ALAdmissionDecoder<V>) => tx.read(key, decode),
                list: <V>(prefix: string, decode: ALAdmissionDecoder<V>) => tx.list(prefix, decode),
                set: async <V>(key: string, value: V, expireAtTimestamp?: number) => {
                    commit.storeKeys.push(key);
                    await tx.set(key, value, expireAtTimestamp);
                },
                setFence: async <V>(key: string, value: V, expireAtTimestamp?: number) => {
                    commit.storeKeys.push(key);
                    await tx.setFence(key, value, expireAtTimestamp);
                },
                remove: async (key: string) => {
                    commit.storeKeys.push(key);
                    await tx.remove(key);
                },
                readWork: (key) => tx.readWork(key),
                readClaimedWork: (claimed) => tx.readClaimedWork(claimed),
                writeWork: (entry) => {
                    commit.workKinds.push(
                        decodeALOutboundWorkEntry(entry, namespace, {
                            decodePrepared: decodeALOutboundTransportMessage,
                            message: undefined
                        }).payload.kind
                    );
                    tx.writeWork(entry);
                }
            }), executionExpiresAtMs);
    });
    return commits;
}

async function seedDirectObligation(
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>,
    retryTracking?: ALOutboundRetryTrackingPlan
): Promise<void> {
    await seedObligation(admissionStore, {
        targets: { mode: 'unicast', toPeerId: 'receiver' },
        expectedPeerIds: ['receiver'],
        ackedPeerIds: [],
        ordering: undefined,
        retryTracking
    });
}

async function seedMulticastObligation(
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>
): Promise<void> {
    await seedObligation(admissionStore, {
        targets: { mode: 'multicast', groupRef: ROOM_REF },
        expectedPeerIds: ['receiver', 'other-receiver'],
        ackedPeerIds: [],
        ordering: undefined,
        retryTracking: undefined
    });
}

/** A unicast to an outsider whose receipt tracks the WS server as its one hop (R-S3a-4). */
async function seedTrackedHopUnicastObligation(
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>
): Promise<void> {
    await seedObligation(admissionStore, {
        targets: { mode: 'unicast', toPeerId: 'outsider' },
        expectedPeerIds: ['ws-server-1'],
        ackedPeerIds: [],
        ordering: undefined,
        retryTracking: undefined
    });
}

/** A retained room send that requested no receipt: the ordering-resync send, with no pending row at all. */
async function seedReceiptlessRoomObligation(
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>
): Promise<void> {
    await seedReceiptlessObligation(
        admissionStore,
        createSentMessage({ mode: 'broadcast', scope: 'room', groupRef: ROOM_REF }, RESYNC_TRACK_POSITION)
    );
}

/** A unicast that requested no receipt: only its addressee may answer it. */
async function seedReceiptlessUnicastObligation(
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>
): Promise<void> {
    await seedReceiptlessObligation(admissionStore, createSentMessage({ mode: 'unicast', toPeerId: 'receiver' }, undefined));
}

/** Retains `msg` as a send that requested no receipt: sent, with no receipt row at all. */
async function seedReceiptlessObligation(
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>,
    msg: ALMessage
): Promise<void> {
    const admission = await readOutboundTestAdmission({
        store: admissionStore,
        message: msg,
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() },
        planner: (planned) => ({ msg: planned, dropReasonCode: undefined, lane: 'durable', preparedMessages: [] })
    });
    await admissionStore.commitBundle(admission);
}

async function seedOrderedObligation(
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>
): Promise<void> {
    await seedObligation(admissionStore, {
        targets: { mode: 'unicast', toPeerId: 'receiver' },
        expectedPeerIds: ['receiver'],
        ackedPeerIds: [],
        ordering: { orderingKey: 'stream', epoch: 7, seq: 10 },
        retryTracking: undefined
    });
}

async function seedObligation(
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>,
    input: OutboundObligationInput
): Promise<void> {
    const admission = await readOutboundTestAdmission({
        store: admissionStore,
        message: createSentMessage(input.targets, input.ordering),
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() },
        planner: (planned) => ({
            msg: planned,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [],
            retryTracking: input.retryTracking
        })
    });
    await admissionStore.commitBundle({
        ...admission,
        mutations: [
            ...admission.mutations,
            {
                kind: 'set-pending-ack',
                originPeerId: 'sender',
                snapshot: {
                    msgId: 'message',
                    mode: 'hop',
                    expectedPeerIds: input.expectedPeerIds,
                    ackedPeerIds: input.ackedPeerIds,
                    outsideAudiencePeerIds: [],
                    refusedPeers: [],
                    timeoutMs: 2000,
                    maxAttempts: 3,
                    attempts: 0,
                    deadlineAtMs: Date.now() + 2000,
                    firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
                },
                expireAtTimestamp: Date.now() + 30_000
            }
        ],
        durableEffects: []
    });
}

/** The message every seed of this file retains as sent: `sender`'s `message`, due in thirty seconds. */
function createSentMessage(targets: NonNullable<ALMessage['targets']>, ordering: ALMessage['ordering']): ALMessage {
    return {
        id: { v: 4, msgId: 'message', senderId: 'sender', ts: 1, traceId: 'trace-al-outbound-control-admission' },
        route: { topicId: 'command', resourceId: 'resource', contextId: 'context' },
        payload: { typeId: 'command.v1', resource: '{}' },
        targets,
        constraints: { expiresAtMs: Date.now() + 30_000 },
        ordering
    };
}

function repairControl(observedAtEpochMs: number): ALMessage {
    return newALRepairControlMessage(
        { v: 4, msgId: `control-${observedAtEpochMs}`, senderId: 'receiver', ts: observedAtEpochMs, traceId: 'trace-al-outbound-control-admission' },
        {
            fromPeerId: 'receiver',
            toPeerId: 'sender',
            msgId: 'message',
            reason: 'retransmit',
            observedAtEpochMs
        }
    );
}

function orderedGapNack(orderingKey: string, missingRanges: readonly ALSeqRange[], peerId: string = 'receiver'): ALMessage {
    return newALNackControlMessage(
        {
            v: 4,
            msgId: `control-gap-${orderingKey}-${toALSeqRangesText(missingRanges)}`,
            senderId: peerId,
            ts: 1,
            traceId: 'trace-al-outbound-control-admission'
        },
        toTestALNackPayload({
            fromPeerId: peerId,
            logicalRecipientPeerId: peerId,
            toPeerId: 'sender',
            msgId: 'message',
            reason: 'gap',
            observedAtEpochMs: 1,
            orderingKey,
            expectedSeq: 2,
            missingRanges
        })
    );
}

function orderedRepairControl(orderingKey: string, missingRanges: readonly ALSeqRange[]): ALMessage {
    return newALRepairControlMessage(
        {
            v: 4,
            msgId: `control-${orderingKey}-${toALSeqRangesText(missingRanges)}`,
            senderId: 'receiver',
            ts: 1,
            traceId: 'trace-al-outbound-control-admission'
        },
        {
            fromPeerId: 'receiver',
            toPeerId: 'sender',
            msgId: 'message',
            reason: 'missing-seq',
            observedAtEpochMs: 1,
            orderingKey,
            expectedSeq: 2,
            missingRanges,
            gapRequestNumber: 1
        }
    );
}

/** The resync-required NACK a relay sends the origin, with the ordering hints the WS server attaches to it. */
function resyncNack(fromPeerId: string, input: ResyncNackInput = {}): ALMessage {
    const hints = input.hints ?? 'retained-track';
    return newALNackControlMessage(
        { v: 4, msgId: `control-resync-${fromPeerId}`, senderId: fromPeerId, ts: 1, traceId: 'trace-al-outbound-control-admission' },
        toTestALNackPayload({
            fromPeerId,
            logicalRecipientPeerId: fromPeerId,
            toPeerId: input.toPeerId ?? 'sender',
            msgId: 'message',
            reason: 'resync-required',
            observedAtEpochMs: 1,
            ...(hints === 'none'
                ? {}
                : {
                    orderingKey: hints === 'retained-track' ? 'stream:sender:0' : 'foreign-track',
                    expectedSeq: 2,
                    missingRanges: []
                })
        })
    );
}

/** A NACK by which a relay refuses the message for good, with no ordering hints. */
function refusalNack(fromPeerId: string, reason: 'unauthorized' | 'expired' | 'membership-fenced'): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `control-${reason}-${fromPeerId}`, senderId: fromPeerId, ts: 1, traceId: 'trace-al-outbound-control-admission' },
        toTestALNackPayload({ fromPeerId, logicalRecipientPeerId: fromPeerId, toPeerId: 'sender', msgId: 'message', reason, observedAtEpochMs: 1 })
    );
}

function notYetInSyncNack(): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: 'control-not-yet-in-sync', senderId: 'receiver', ts: 1, traceId: 'trace-al-outbound-control-admission' },
        toTestALNackPayload({
            fromPeerId: 'receiver',
            logicalRecipientPeerId: 'receiver',
            toPeerId: 'sender',
            msgId: 'message',
            reason: 'not-yet-in-sync',
            observedAtEpochMs: 1,
            serverSnapshotVersion: 3
        })
    );
}

/** `peerId`'s control about `message`: its delivered ACK, its gap NACK for seq 2 of the ordered seed's track, or a retransmit request. */
function controlMessage(type: 'ack' | 'nack' | 'repair', peerId: string = 'receiver'): ALMessage {
    const id: ALMessage['id'] = { v: 4, msgId: 'control', senderId: peerId, ts: 1, traceId: 'trace-al-outbound-control-admission' };
    const common = { fromPeerId: peerId, toPeerId: 'sender', observedAtEpochMs: 1 };
    switch (type) {
        case 'ack':
            return newALAckControlMessage(
                id,
                toTestALAckPayload({
                    ...common,
                    ackedMsgId: 'message',
                    originPeerId: 'sender',
                    logicalRecipientPeerId: peerId,
                    status: 'delivered',
                    carrier: 'ws'
                })
            );
        case 'nack':
            // The ranges the receiver's planner names when seq 10 of the seeded track reveals it expected seq 2.
            return orderedGapNack('stream:sender:7', [{ from: 2, to: 9 }], peerId);
        case 'repair':
            return newALRepairControlMessage(id, { ...common, msgId: 'message', reason: 'retransmit' });
    }
}
