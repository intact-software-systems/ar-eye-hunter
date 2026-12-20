import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { createTestALOutboundControlAdmission } from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import { ALAdmissionBackendConflictError } from '@shared/alm/ALAdmissionBackendConflictError.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { toALIdentityConflictNack } from '@shared/alm/delivery/al-control-identity-conflict.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    createALOutboundAdmissionStore,
    type ALOutboundAdmissionStore,
    type ALOutboundDurableEffect
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { decodeALOutboundTransportMessage, type ALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { toALOutboundWorkType } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { AL_OUTBOUND_COMMIT_ATTEMPTS } from '@shared/alm/outbound/control/al-outbound-control-admission.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    readOutboundTestAdmission,
    runOutboundWorkTask
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../../al-control-test-payloads.ts';
import { toTestALOutboundControlAdmission } from '../to-test-al-outbound-control-admission.ts';

afterEach(() => vi.restoreAllMocks());

describe('a second, differing control for a parked control\'s slot (gap 1)', () => {
    it('refuses a differing control whose slot a parked control holds, keeping the parked one', async () => {
        const { admissionStore, workQueue, control, loseNextAdmission } = await createParkedAckFixture();
        const parkedRows = await readParkedRows(admissionStore, workQueue);
        loseNextAdmission();

        expect(await control.admit(toTestALOutboundControlAdmission(toAck(2), 'peer', undefined))).toEqual({
            kind: 'rejected',
            reason: 'Another control holds the identity of control ack from receiver',
            senderNack: 'identity-conflict'
        });
        expect(await readParkedControls(admissionStore, workQueue)).toEqual([toAck(1)]);
        expect(await readParkedRows(admissionStore, workQueue)).toEqual(parkedRows);
    });

    it('answers a repeat of the parked control pending-control and writes nothing', async () => {
        const { admissionStore, workQueue, control, loseNextAdmission } = await createParkedAckFixture();
        const parkedRows = await readParkedRows(admissionStore, workQueue);
        loseNextAdmission();

        expect(await control.admit(toTestALOutboundControlAdmission(toAck(1), 'peer', undefined))).toEqual({ kind: 'pending-control' });
        expect(await readParkedRows(admissionStore, workQueue)).toEqual(parkedRows);
    });

    it('answers a repeat that differs only in its per-copy transport fields pending-control and writes nothing', async () => {
        const { admissionStore, workQueue, control, loseNextAdmission } = await createParkedAckFixture();
        const parkedRows = await readParkedRows(admissionStore, workQueue);
        loseNextAdmission();

        expect(await control.admit(toTestALOutboundControlAdmission(toRelayedCopy(toAck(1)), 'peer', undefined))).toEqual({ kind: 'pending-control' });
        expect(await readParkedRows(admissionStore, workQueue)).toEqual(parkedRows);
    });

    it('fails closed on a parked control slot whose row does not decode', async () => {
        const { admissionStore, workQueue, control, loseNextAdmission } = await createParkedAckFixture();
        const [parked] = await readParkedRows(admissionStore, workQueue);
        await workQueue.enqueue({ ...parked!, resource: '{"namespace":"parked-control-gaps"}' });
        loseNextAdmission();

        await expect(control.admit(toTestALOutboundControlAdmission(toAck(2), 'peer', undefined))).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });
});

describe('the sender of a refused control', () => {
    it('refuses the identity-conflict NACK about it as about no message it owns, settling and writing nothing', async () => {
        const stores = createDefaultOutboundTestStores();
        const settlements: ALDeliverySettlement[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            queueEngine: new InboxOutboxEngine(),
            settlements: (settlement) => settlements.push(settlement),
            planOutgoingMessage: toRoomPlan,
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
        });
        // The sender handed its ACK to the carrier and kept no row for it; the owner refused it.
        const nack = toALIdentityConflictNack({ control: toAck(2), selfPeerId: 'sender', nackMsgId: 'nack', nowMs: Date.now() });

        expect(await runtime.acceptControlMessage(nack, 'peer')).toEqual({
            kind: 'rejected',
            reason: 'AL control has no retained outbound message obligation'
        });
        expect(settlements).toEqual([]);
        expect(await stores.workQueue.getAllKeys()).toEqual([]);
    });
});

describe('a parked repair-authority control replayed after its authority is revoked (gap 2)', () => {
    it('does not commit the replay of a gap NACK whose requester lost its repair authority, and completes its row', async () => {
        const { outcomes, repairPlans, replayRuns, waitingRows } = await replayParkedGapNack({ revokes: 'while-parked' });

        expect(outcomes).toEqual(['pending-control', 'not-handled']);
        // The replay asked the room again, and stated how it ran.
        expect(repairPlans).toEqual(['authorized', 'revoked']);
        expect(replayRuns).toEqual([{ admission: 'direct' }, { admission: 'replay', run: 1 }]);
        expect(waitingRows).toEqual([]);
    });

    it('commits the replay of a gap NACK whose requester still holds its repair authority', async () => {
        const { outcomes, repairPlans, waitingRows } = await replayParkedGapNack({ revokes: 'never' });

        expect(outcomes).toEqual(['pending-control', 'committed']);
        // The replay's authority read, then its hint's run in the batch after the replay's (D1125).
        expect(repairPlans).toEqual(['authorized', 'authorized', 'authorized']);
        expect(waitingRows).toEqual([]);
    });

    it('commits a replay on its last in-call attempt under the one repair authority its run read, though revoked during its lost commits', async () => {
        const { outcomes, repairPlans, waitingRows } = await replayParkedGapNack({ revokes: 'during-replay' });

        expect(outcomes).toEqual(['pending-control', 'committed']);
        // One read for the arrival, one for the replay's run: that run's later attempts ask no authority again. The
        // hint the replay committed then runs in the next batch (D1125), and plans under the revoked authority.
        expect(repairPlans).toEqual(['authorized', 'authorized', 'revoked']);
        expect(waitingRows).toEqual([]);
    });
});

interface ParkedAckFixture {
    readonly admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>;
    readonly workQueue: QueueBoxResourceEntryRepository;
    readonly control: ReturnType<typeof createTestALOutboundControlAdmission<ALOutboundTransportMessage>>;
    /** Every commit of the next control admission loses to a concurrent writer, as receipts of the same send would. */
    loseNextAdmission(): void;
}

/** A sent unicast `receiver` owes an ACK for, and `receiver`'s first ACK (observed at 1) parked by a lost commit. */
async function createParkedAckFixture(): Promise<ParkedAckFixture> {
    const state = createInMemoryALAdmissionState();
    const backend = new InMemoryAdmissionBackend(state, Date.now);
    const admissionStore = createALOutboundAdmissionStore({
        nowMs: Date.now,
        canonicalScope: 'parked-control-gaps',
        decodePrepared: decodeALOutboundTransportMessage,
        namespace: 'parked-control-gaps',
        backend,
        supersedenceTrackTtlMs: 300_000,
        retention: normalizeALRuntimeStoreRetention()
    });
    await seedUnicastObligation(admissionStore);
    const control = createTestALOutboundControlAdmission({
        admissionStore,
        workQueue: state.workQueue,
        nowMs: Date.now,
        carrier: 'ws',
        recipientAuthentication: { kind: 'carrier' }
    });
    const loseNextAdmission = () => {
        const write = vi.spyOn(backend, 'write');
        for (let attempt = 0; attempt < AL_OUTBOUND_COMMIT_ATTEMPTS; attempt += 1) {
            write.mockImplementationOnce(() => {
                throw new ALAdmissionBackendConflictError('simulated concurrent commit');
            });
        }
    };
    loseNextAdmission();
    expect(await control.admit(toTestALOutboundControlAdmission(toAck(1), 'peer', undefined))).toEqual({ kind: 'pending-control' });
    return { admissionStore, workQueue: state.workQueue, control, loseNextAdmission };
}

async function seedUnicastObligation(admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>): Promise<void> {
    const admission = await readOutboundTestAdmission({
        store: admissionStore,
        message: {
            id: { v: 4, msgId: 'message', senderId: 'sender', ts: 1, traceId: 'trace-parked-control-gaps' },
            route: { topicId: 'command', resourceId: 'resource', contextId: 'context' },
            payload: { typeId: 'command.v1', resource: '{}' },
            targets: { mode: 'unicast', toPeerId: 'receiver' },
            constraints: { expiresAtMs: Date.now() + 30_000 }
        },
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() },
        planner: (planned) => ({ msg: planned, dropReasonCode: undefined, lane: 'durable', preparedMessages: [] })
    });
    expect(
        await admissionStore.commitBundle({
            ...admission,
            mutations: [...admission.mutations, {
                kind: 'set-pending-ack',
                originPeerId: 'sender',
                snapshot: {
                    msgId: 'message',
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
            }],
            durableEffects: []
        })
    ).toBe('committed');
}

/** `receiver`'s ACK of `message` under one control identity; only its observation time differs between calls. */
function toAck(observedAtEpochMs: number): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: 'ack', senderId: 'receiver', ts: 1, traceId: 'trace-parked-control-gaps' },
        toTestALAckPayload({
            ackedMsgId: 'message',
            originPeerId: 'sender',
            logicalRecipientPeerId: 'receiver',
            fromPeerId: 'receiver',
            toPeerId: 'sender',
            status: 'delivered',
            observedAtEpochMs,
            carrier: 'ws'
        })
    );
}

/** The same control as a relay or the cluster outbox carries it: only its per-copy transport fields differ. */
function toRelayedCopy(control: ALMessage): ALMessage {
    return {
        ...control,
        forwarding: { overlayId: 'overlay-2', nextHopPeerIds: ['sender'] },
        constraints: { ...control.constraints, ttlHops: 3, expiresAtMs: Date.now() + 30_000 },
        diagnostics: { visitedPeerIds: ['relay'] }
    };
}

/** The owner's waiting work rows, as the queue holds them. */
async function readParkedRows(
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>,
    workQueue: QueueBoxResourceEntryRepository
): Promise<readonly ResourceEntry[]> {
    const page = await workQueue.readWorkPage({
        typeId: toALOutboundWorkType(admissionStore.namespace),
        status: EntityStatus.NEW,
        maxToRead: 10,
        order: 'key',
        cursor: null
    });
    return page.entries;
}

/** The controls the owner's parked `admit-control` rows hold, decoded the way its worker decodes them. */
async function readParkedControls(
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>,
    workQueue: QueueBoxResourceEntryRepository
): Promise<readonly ALMessage[]> {
    const payloads: ALOutboundDurableEffect<ALOutboundTransportMessage>[] = await Promise.all(
        (await readParkedRows(admissionStore, workQueue)).map(async (entry) => (await admissionStore.readWorkSnapshot(entry, undefined)).payload)
    );
    return payloads.flatMap((payload) => payload.kind === 'admit-control' ? [payload.msg] : []);
}

interface ParkedGapNackReplay {
    /** The `control-admission` outcomes stated for the gap NACK: its parked admission, then its replay. */
    readonly outcomes: readonly string[];
    /** What each `planRepairMessage` call answered, in call order. */
    readonly repairPlans: readonly ('authorized' | 'revoked')[];
    /** How each of those admissions ran. */
    readonly replayRuns: readonly Readonly<{ admission: string; run?: number; }>[];
    /** The owner's work rows still new or retrying once the batch ran. */
    readonly waitingRows: readonly string[];
}

/**
 * Two ordered room snapshots sent to `frozen-session`, whose gap NACK for the first passes the room's repair authority
 * and then loses every in-call commit. `while-parked` revokes the requester's authority as those commits are lost, so
 * only the replay runs after; `during-replay` revokes it as the replay loses all but its last in-call commit.
 */
async function replayParkedGapNack(input: Readonly<{ revokes: 'never' | 'while-parked' | 'during-replay'; }>): Promise<ParkedGapNackReplay> {
    const stores = createDefaultOutboundTestStores();
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const repairPlans: ('authorized' | 'revoked')[] = [];
    let revoked = false;
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        // An engine the runtime does not own never ticks: each batch here is the test's own.
        queueEngine: new InboxOutboxEngine(),
        diagnostics: (event) => diagnostics.push(event),
        planOutgoingMessage: toRoomPlan,
        planRepairMessage: async (msg) => {
            repairPlans.push(revoked ? 'revoked' : 'authorized');
            return revoked ? undefined : toRoomPlan(msg);
        },
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    const message = createOrderedRoomSnapshot(1);
    const revealing = createOrderedRoomSnapshot(2);
    expect((await runtime.enqueueIfAbsent(message)).verdict).toMatchObject({ kind: 'admitted' });
    expect((await runtime.enqueueIfAbsent(revealing)).verdict).toMatchObject({ kind: 'admitted' });
    await runOutboundWorkTask(runtime);

    const write = vi.spyOn(stores.backend, 'write');
    for (let attempt = 0; attempt < AL_OUTBOUND_COMMIT_ATTEMPTS; attempt += 1) {
        write.mockImplementationOnce(() => {
            revoked = input.revokes === 'while-parked';
            throw new ALAdmissionBackendConflictError('simulated concurrent commit');
        });
    }
    const nack = newALNackControlMessage(
        { v: 4, msgId: 'nack', senderId: 'frozen-session', ts: 1, traceId: 'trace-parked-control-gaps' },
        toTestALNackPayload({
            msgId: revealing.id.msgId,
            fromPeerId: 'frozen-session',
            toPeerId: 'self',
            reason: 'gap',
            orderingKey: toALOrderingTrackKey(revealing),
            expectedSeq: 1,
            missingRanges: [{ from: 1, to: 1 }],
            observedAtEpochMs: 1
        })
    );
    expect(await runtime.acceptControlMessage(nack, 'peer')).toEqual({ kind: 'pending-control' });
    if (input.revokes === 'during-replay') {
        for (let attempt = 1; attempt < AL_OUTBOUND_COMMIT_ATTEMPTS; attempt += 1) {
            write.mockImplementationOnce(() => {
                revoked = true;
                throw new ALAdmissionBackendConflictError('simulated concurrent commit');
            });
        }
    }
    await runOutboundWorkTask(runtime);
    // The replay is its batch's last claim, so the hint its commit wrote runs in the next batch (D1125 bound).
    await runOutboundWorkTask(runtime);

    const admissions = diagnostics.flatMap((event) => event.kind === 'control-admission' && event.msgId === nack.id.msgId ? [event] : []);
    return {
        outcomes: admissions.map((event) => event.outcome),
        repairPlans,
        replayRuns: admissions.map((event) => event.admission === 'direct' ? { admission: 'direct' } : { admission: event.admission, run: event.run }),
        waitingRows: await readWaitingAdmitControlRows(stores)
    };
}

/** A room snapshot on one ordered track, at `seq`. */
function createOrderedRoomSnapshot(seq: number): ALMessage {
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'self',
        route: { topicId: 'raw-snapshot', resourceId: `room-${seq}`, contextId: 'parked-control-gaps' },
        scope: 'room',
        typeId: 'snapshot.v1',
        resource: {},
        options: { ttlMs: 30_000, groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' } }
    });
    return { ...message, ordering: { orderingKey: 'snapshot', epoch: 0, seq } };
}

async function readWaitingAdmitControlRows(stores: ReturnType<typeof createDefaultOutboundTestStores>): Promise<readonly string[]> {
    const rows = await Promise.all((await stores.workQueue.getAllKeys()).map(async (key) => await stores.workQueue.getItem(key)));
    return rows.flatMap((row) =>
        row !== undefined && row !== null && row.resource.includes('"admit-control"') &&
            (row.status === EntityStatus.NEW || row.status === EntityStatus.RETRY)
            ? [JSON.stringify(row.key)]
            : []
    );
}

function toRoomPlan(msg: ALMessage): ALOutboundDispatchPlan<OutboundTestPayload> {
    return {
        msg,
        lane: 'durable',
        dropReasonCode: undefined,
        preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
        admittedAudience: ['frozen-session'],
        ackTracking: {
            enabled: true,
            timeoutMs: 60_000,
            maxAttempts: 1,
            expectedPeerIds: ['frozen-session'],
            nextHopPeerIds: ['frozen-session'],
            mode: 'receiver'
        },
        repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 2 }
    };
}
