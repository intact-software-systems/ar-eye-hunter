import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createTestALOutboundControlAdmission } from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import { ALAdmissionBackendConflictError } from '@shared/alm/ALAdmissionBackendConflictError.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import {
    createALOutboundAdmissionStore,
    type ALOutboundAdmissionStore
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { toALOutboundPendingControlId } from '@shared/alm/outbound/al-outbound-pending-admission.ts';
import { computeALOutboundWorkEntry, toALOutboundWorkKey } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { AL_OUTBOUND_COMMIT_ATTEMPTS } from '@shared/alm/outbound/control/al-outbound-control-admission.ts';

import { createOutboundMessage, readOutboundTestAdmission } from '../../../shared/alm/outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../../../shared/alm/outbound-test-payload.ts';
import { createResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';

import { toTestALAckPayload } from '../../../al-control-test-payloads.ts';
import { toTestALOutboundControlAdmission } from '../../../shared/alm/to-test-al-outbound-control-admission.ts';

const runsOnPostgres = process.env.RALLAR_POSTGRES_INTEGRATION === '1';
const postgresIt = runsOnPostgres ? it : it.skip;

const NAMESPACE = 'parked-control-slot';

afterEach(() => vi.restoreAllMocks());

describe('Postgres: a second, differing control for a parked control\'s slot (gap 1)', () => {
    postgresIt('refuses a differing control whose slot a parked control holds, keeping the parked one', async () => {
        await withParkedAck(async ({ store, control, message, loseNextAdmission }) => {
            loseNextAdmission();

            expect(await control.admit(toTestALOutboundControlAdmission(toDeliveredAck(message, 2), 'peer', undefined))).toMatchObject({
                kind: 'rejected',
                senderNack: 'identity-conflict'
            });
            expect(await readParkedControl(store, message)).toEqual(toDeliveredAck(message, 1));
        });
    }, 60_000);

    postgresIt('answers a repeat of the parked control pending-control and keeps the parked row', async () => {
        await withParkedAck(async ({ store, control, message, loseNextAdmission }) => {
            const key = toALOutboundWorkKey(NAMESPACE, toALOutboundPendingControlId(toDeliveredAck(message, 1)));
            const parked = await store.backend.workQueue.getItem(key);
            loseNextAdmission();

            expect(await control.admit(toTestALOutboundControlAdmission(toDeliveredAck(message, 1), 'peer', undefined))).toEqual({ kind: 'pending-control' });
            expect((await store.backend.workQueue.getItem(key))?.resource).toBe(parked?.resource);
        });
    }, 60_000);

    // The queue answer the admission reads: the row already under the key, with nothing of the candidate written.
    postgresIt('answers enqueueIfAbsent of a differing admit-control row with the parked row and writes nothing', async () => {
        await withParkedAck(async ({ store, message }) => {
            const key = toALOutboundWorkKey(NAMESPACE, toALOutboundPendingControlId(toDeliveredAck(message, 2)));
            const parked = await store.backend.workQueue.getItem(key);
            const nowMs = Date.now();
            const differing = computeALOutboundWorkEntry({
                namespace: NAMESPACE,
                effectId: toALOutboundPendingControlId(toDeliveredAck(message, 2)),
                payload: { kind: 'admit-control', msg: toDeliveredAck(message, 2), source: 'peer', expiresAtMs: nowMs + 60_000 },
                observedAtMs: nowMs,
                retryAtMs: nowMs,
                expireAtTimestamp: nowMs + 60_000
            });
            expect(differing.resource).not.toBe(parked?.resource);

            expect((await store.backend.workQueue.enqueueIfAbsent(differing)).resource).toBe(parked?.resource);
            expect((await store.backend.workQueue.getItem(key))?.resource).toBe(parked?.resource);
        });
    }, 60_000);
});

interface ParkedControlSlotStore extends ALOutboundAdmissionStore<OutboundTestPayload> {
    readonly backend: PSqlAdmissionWorkBackend;
}

interface ParkedAck {
    readonly store: ParkedControlSlotStore;
    readonly control: ReturnType<typeof createTestALOutboundControlAdmission<OutboundTestPayload>>;
    readonly message: ALMessage;
    /** Every commit of the next control admission loses to a concurrent writer, as receipts of the same send would. */
    loseNextAdmission(): void;
}

/** A sent message `peer-1` owes an ACK for, and `peer-1`'s first ACK (observed at 1) parked by a lost commit. */
async function withParkedAck(run: (parked: ParkedAck) => Promise<void>): Promise<void> {
    const storage = await createResourceInboxTestStorage('parked_control_slot', 2);
    try {
        const store = createStore(storage.sql);
        const message = await seedObligation(store);
        const control = createTestALOutboundControlAdmission({
            admissionStore: store,
            workQueue: store.backend.workQueue,
            nowMs: Date.now,
            carrier: 'ws',
            recipientAuthentication: { kind: 'carrier' }
        });
        const loseNextAdmission = () => {
            const write = vi.spyOn(store.backend, 'write');
            for (let attempt = 0; attempt < AL_OUTBOUND_COMMIT_ATTEMPTS; attempt += 1) {
                write.mockImplementationOnce(() => {
                    throw new ALAdmissionBackendConflictError('simulated concurrent commit');
                });
            }
        };
        loseNextAdmission();
        expect(await control.admit(toTestALOutboundControlAdmission(toDeliveredAck(message, 1), 'peer', undefined))).toEqual({ kind: 'pending-control' });
        await run({ store, control, message, loseNextAdmission });
    }
    finally {
        await storage.close();
    }
}

function createStore(sql: PSqlSql): ParkedControlSlotStore {
    const backend = new PSqlAdmissionWorkBackend({ sql, namespace: NAMESPACE, nowMs: Date.now });
    const store = createALOutboundAdmissionStore({
        nowMs: Date.now,
        canonicalScope: NAMESPACE,
        namespace: NAMESPACE,
        decodePrepared: decodeOutboundTestPayload,
        backend,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention()
    });
    return Object.assign(store, { backend });
}

async function seedObligation(store: ParkedControlSlotStore): Promise<ALMessage> {
    const message = createOutboundMessage('parked-control-slot');
    const admission = await readOutboundTestAdmission({
        store,
        message,
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() }
    });
    const pendingAck = {
        kind: 'set-pending-ack' as const,
        originPeerId: message.id.senderId,
        snapshot: {
            msgId: message.id.msgId,
            mode: 'hop' as const,
            expectedPeerIds: ['peer-1'],
            ackedPeerIds: [],
            outsideAudiencePeerIds: [],
            refusedPeers: [],
            timeoutMs: 2_000,
            maxAttempts: 3,
            attempts: 0,
            deadlineAtMs: Date.now() + 2_000,
            firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' as const }
        },
        expireAtTimestamp: Date.now() + 30_000
    };
    expect(await store.commitBundle({ ...admission, mutations: [...admission.mutations, pendingAck] })).toBe('committed');
    return message;
}

/** The control the parked `admit-control` row of `peer-1`'s ACK holds. */
async function readParkedControl(store: ParkedControlSlotStore, message: ALMessage): Promise<ALMessage | undefined> {
    const key = toALOutboundWorkKey(NAMESPACE, toALOutboundPendingControlId(toDeliveredAck(message, 1)));
    const entry = await store.backend.workQueue.getItem(key);
    const payload = entry === undefined ? undefined : (await store.readWorkSnapshot(entry, undefined)).payload;
    return payload?.kind === 'admit-control' ? payload.msg : undefined;
}

/** `peer-1`'s ACK of `message` under one control identity; only its observation time differs between calls. */
function toDeliveredAck(message: ALMessage, observedAtEpochMs: number): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: `${message.id.msgId}-ack`, senderId: 'peer-1', ts: 1, traceId: 'trace-al-outbound-parked-control-slot' },
        toTestALAckPayload({
            fromPeerId: 'peer-1',
            toPeerId: message.id.senderId,
            ackedMsgId: message.id.msgId,
            originPeerId: message.id.senderId,
            logicalRecipientPeerId: 'peer-1',
            status: 'delivered',
            observedAtEpochMs,
            carrier: 'ws'
        })
    );
}
