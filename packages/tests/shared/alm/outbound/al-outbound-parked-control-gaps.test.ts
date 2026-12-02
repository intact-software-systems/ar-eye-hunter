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
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import { ALAdmissionBackendConflictError } from '@shared/alm/ALAdmissionBackendConflictError.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { toALIdentityConflictNack } from '@shared/alm/delivery/al-control-identity-conflict.ts';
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

afterEach(() => vi.restoreAllMocks());

describe('a second, differing control for a parked control\'s slot (gap 1)', () => {
    it('refuses a differing control whose slot a parked control holds, keeping the parked one', async () => {
        const { admissionStore, workQueue, control, loseNextCommit } = await createParkedAckFixture();
        const parkedRows = await readParkedRows(admissionStore, workQueue);
        loseNextCommit();

        expect(await control.admit(toAck(2), 'peer')).toEqual({
            kind: 'rejected',
            reason: 'Another control holds the identity of control ack from receiver',
            senderNack: 'identity-conflict'
        });
        expect(await readParkedControls(admissionStore, workQueue)).toEqual([toAck(1)]);
        expect(await readParkedRows(admissionStore, workQueue)).toEqual(parkedRows);
    });

    it('answers a repeat of the parked control pending-control and writes nothing', async () => {
        const { admissionStore, workQueue, control, loseNextCommit } = await createParkedAckFixture();
        const parkedRows = await readParkedRows(admissionStore, workQueue);
        loseNextCommit();

        expect(await control.admit(toAck(1), 'peer')).toEqual({ kind: 'pending-control' });
        expect(await readParkedRows(admissionStore, workQueue)).toEqual(parkedRows);
    });

    it('fails closed on a parked control slot whose row does not decode', async () => {
        const { admissionStore, workQueue, control, loseNextCommit } = await createParkedAckFixture();
        const [parked] = await readParkedRows(admissionStore, workQueue);
        await workQueue.enqueue({ ...parked!, resource: '{"namespace":"parked-control-gaps"}' });
        loseNextCommit();

        await expect(control.admit(toAck(2), 'peer')).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });
});

describe('the sender of a refused control', () => {
    it('refuses the identity-conflict NACK about it as about no message it owns, settling and writing nothing', async () => {
        const stores = createDefaultOutboundTestStores();
        const settlements: unknown[] = [];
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
    // Pins gap 2: `acceptControlMessage` reads the room's repair authority (`planRepairMessage`) before admitting, but
    // `replayControlAdmission` admits the parked control without reading it again. The fix flips this to `it`.
    it.fails('does not commit the replay of a gap NACK whose requester lost its repair authority', async () => {
        const { outcomes } = await replayGapNackAfterRevocation();

        expect(outcomes).toEqual(['pending-control', expect.not.stringMatching(/^committed$/)]);
    });

    it('today commits that replay under the authority its first admission read', async () => {
        const { outcomes, repairPlans } = await replayGapNackAfterRevocation();

        expect(outcomes).toEqual(['pending-control', 'committed']);
        // Only the first admission asked the room; the replay never did.
        expect(repairPlans).toEqual(['authorized']);
    });
});

interface ParkedAckFixture {
    readonly admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>;
    readonly workQueue: QueueBoxResourceEntryRepository;
    readonly control: ReturnType<typeof createTestALOutboundControlAdmission<ALOutboundTransportMessage>>;
    /** The next control commit loses to a concurrent writer, as a receipt of the same send committing would. */
    loseNextCommit(): void;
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
    const loseNextCommit = () =>
        vi.spyOn(backend, 'write').mockImplementationOnce(() => {
            throw new ALAdmissionBackendConflictError('simulated concurrent commit');
        });
    loseNextCommit();
    expect(await control.admit(toAck(1), 'peer')).toEqual({ kind: 'pending-control' });
    return { admissionStore, workQueue: state.workQueue, control, loseNextCommit };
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
                    timeoutMs: 2_000,
                    maxAttempts: 3,
                    attempts: 0,
                    deadlineAtMs: Date.now() + 2_000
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

interface RevokedReplay {
    /** The `control-admission` outcomes stated for the gap NACK: its parked admission, then its replay. */
    readonly outcomes: readonly string[];
    /** What each `planRepairMessage` call answered, in call order. */
    readonly repairPlans: readonly ('authorized' | 'revoked')[];
}

/**
 * A room broadcast sent to `frozen-session`, whose gap NACK passes the room's repair authority and then loses its
 * commit; the requester's authority is revoked as the commit is lost, so only the replay runs after the revocation.
 */
async function replayGapNackAfterRevocation(): Promise<RevokedReplay> {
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
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'self',
        route: { topicId: 'raw-snapshot', resourceId: 'room', contextId: 'parked-control-gaps' },
        scope: 'room',
        typeId: 'snapshot.v1',
        resource: {},
        options: { ttlMs: 30_000, groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' } }
    });
    expect((await runtime.enqueueIfAbsent(message)).verdict).toMatchObject({ kind: 'admitted' });
    await runOutboundWorkTask(runtime);

    vi.spyOn(stores.backend, 'write').mockImplementationOnce(() => {
        revoked = true;
        throw new ALAdmissionBackendConflictError('simulated concurrent commit');
    });
    const nack = newALNackControlMessage(
        { v: 4, msgId: 'nack', senderId: 'frozen-session', ts: 1, traceId: 'trace-parked-control-gaps' },
        toTestALNackPayload({
            msgId: message.id.msgId,
            fromPeerId: 'frozen-session',
            toPeerId: 'self',
            reason: 'gap',
            observedAtEpochMs: 1
        })
    );
    expect(await runtime.acceptControlMessage(nack, 'peer')).toEqual({ kind: 'pending-control' });
    await runOutboundWorkTask(runtime);

    const outcomes = diagnostics.flatMap((event) => event.kind === 'control-admission' && event.msgId === nack.id.msgId ? [event.outcome] : []);
    return { outcomes, repairPlans };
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
