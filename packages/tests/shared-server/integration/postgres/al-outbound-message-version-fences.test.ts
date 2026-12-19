import { Temporal } from '@js-temporal/polyfill';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createTestALOutboundControlAdmission } from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { toALOutboundRepairAttemptKey } from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
import {
    createALOutboundAdmissionStore,
    type ALOutboundAdmissionStore,
    type ALOutboundCommitBundle,
    type ALOutboundPlanner
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { toALOutboundReadCommitFences } from '@shared/alm/outbound/message-end/to-al-outbound-message-end-bundle.ts';

import { createOutboundMessage, readOutboundTestAdmission } from '../../../shared/alm/outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../../../shared/alm/outbound-test-payload.ts';
import { createResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';

import { toTestALAckPayload } from '../../../al-control-test-payloads.ts';
import { toTestALOutboundControlAdmission } from '../../../shared/alm/to-test-al-outbound-control-admission.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

const NAMESPACE = 'message-version-fences';
const WAIT_POLL = { timeout: 20_000, interval: 25 };

interface WaitingCount {
    readonly waiting: number;
}

interface GateHolder {
    readonly pid: number;
}

afterEach(() => vi.restoreAllMocks());

describe('Postgres outbound message version fences under concurrent transactions', () => {
    // A bundle that rewrites a message's pending acknowledgement fences on the message's version and the sender version;
    // a control of the message fences on the message's version alone. No row is locked explicitly: the bundle writes
    // the message's version as its own compare-and-set before its other rows. Were it a key-ordered effect of the
    // bundle's last statement, the bundle could lock the pending acknowledgement first: each then waited on the other's
    // row, and Postgres aborted one with an untyped deadlock.
    postgresIt('serializes a pending-ack bundle and a late acknowledgement on the message version as a typed conflict', async () => {
        const storage = await createResourceInboxTestStorage('message_version_fences', 6);
        try {
            await installRowGate(storage.sql);
            const store = createStore(storage.sql);
            const message = await seedTwoPeerObligation(store);
            const bundle = await readPendingAckBundle(store, message);
            const control = createTestALOutboundControlAdmission({
                admissionStore: store,
                workQueue: store.backend.workQueue,
                nowMs: Date.now,
                carrier: 'ws',
                recipientAuthentication: { kind: 'carrier' }
            });

            const gate = holdRowGate(storage.sql);
            await gate.held;
            const writeOutcomes: string[] = [];
            const write = store.backend.write.bind(store.backend);
            vi.spyOn(store.backend, 'write').mockImplementation(async (operation, executionExpiresAtMs) => {
                try {
                    const committed = await write(operation, executionExpiresAtMs);
                    writeOutcomes.push('committed');
                    return committed;
                }
                catch (error) {
                    writeOutcomes.push('lost');
                    throw error;
                }
            });
            const committing = settle(store.commitBundle(bundle));
            await expect.poll(() => readWaitingBehindGate(storage.sql, gate), WAIT_POLL).toBe(1);
            const acknowledging = settle(control.admit(toTestALOutboundControlAdmission(toDeliveredAck(message, 'peer-1'), 'peer', undefined)));
            await expect.poll(() => readWaitingBehindGate(storage.sql, gate), WAIT_POLL).toBe(2);
            gate.release();
            await gate.closed;

            expect(await committing).toEqual({ status: 'fulfilled', value: 'committed' });
            // The acknowledgement's first write lost the version to the bundle as a typed conflict; its next in-call
            // attempt read the new version and committed: the bundle's write, then the lost one, then that one.
            expect(await acknowledging).toEqual({ status: 'fulfilled', value: { kind: 'committed' } });
            expect([...writeOutcomes].sort()).toEqual(['committed', 'committed', 'lost']);
        }
        finally {
            await storage.close();
        }
    }, 60_000);

    // A bundle of the message decided before an acknowledgement of it commits, and writes no row the acknowledgement
    // writes: only the compare-and-set of the message's version tells the two apart, so the bundle loses it.
    postgresIt('conflicts a bundle decided before a concurrent acknowledgement of its message, losing no update', async () => {
        const storage = await createResourceInboxTestStorage('message_version_fences', 6);
        try {
            await installRowGate(storage.sql);
            const store = createStore(storage.sql);
            const message = await seedTwoPeerObligation(store);
            const bundle = await readRepairAttemptBundle(store, message);
            const control = createTestALOutboundControlAdmission({
                admissionStore: store,
                workQueue: store.backend.workQueue,
                nowMs: Date.now,
                carrier: 'ws',
                recipientAuthentication: { kind: 'carrier' }
            });

            const gate = holdRowGate(storage.sql);
            await gate.held;
            const acknowledging = settle(control.admit(toTestALOutboundControlAdmission(toDeliveredAck(message, 'peer-1'), 'peer', undefined)));
            await expect.poll(() => readWaitingBehindGate(storage.sql, gate), WAIT_POLL).toBe(1);
            const committing = settle(store.commitBundle(bundle));
            await expect.poll(() => readWaitingBehindGate(storage.sql, gate), WAIT_POLL).toBe(2);
            gate.release();
            await gate.closed;

            expect(await acknowledging).toEqual({ status: 'fulfilled', value: { kind: 'committed' } });
            expect(await committing).toEqual({ status: 'fulfilled', value: 'conflict' });
            const receipt = { originPeerId: message.id.senderId, msgId: message.id.msgId };
            expect((await store.readReceiptState(receipt))?.ackedPeerIds).toEqual(['peer-1']);
            expect(await store.backend.read(toALOutboundRepairAttemptKey(NAMESPACE, message.id.msgId), (value) => value))
                .toBeUndefined();
        }
        finally {
            await storage.close();
        }
    }, 60_000);
});

interface MessageVersionFenceStore extends ALOutboundAdmissionStore<OutboundTestPayload> {
    readonly backend: PSqlAdmissionWorkBackend;
}

function createStore(sql: PSqlSql): MessageVersionFenceStore {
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

/**
 * Every update of a sender version or pending-ack row waits, with the row already locked, until the gate opens:
 * whichever commit reaches its first such row holds it there. The gate is keyed on the test's own schema, so no
 * other test on the database shares it.
 */
async function installRowGate(sql: PSqlSql): Promise<void> {
    await sql`
        create function gate_admission_row() returns trigger language plpgsql as $gate$
        begin
            if new.store_key like '%:version:%' or new.store_key like '%:pending-ack:%' then
                perform pg_advisory_xact_lock_shared(hashtext(tg_table_schema));
            end if;
            return new;
        end
        $gate$
    `;
    await sql`
        create trigger gate_admission_row before update on runtime_state_store
        for each row execute function gate_admission_row()
    `;
}

interface RowGate {
    readonly held: Promise<number>;
    readonly closed: Promise<void>;
    release(): void;
}

/** Held by its own backend, whose process id `held` answers. */
function holdRowGate(sql: PSqlSql): RowGate {
    const { promise: held, resolve: markHeld } = Promise.withResolvers<number>();
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    const closed = sql.begin(async (transaction) => {
        await transaction`select pg_advisory_xact_lock(hashtext(current_schema()))`;
        const [gate] = await transaction<GateHolder[]>`select pg_backend_pid() as pid`;
        markHeld(gate!.pid);
        await released;
    });
    return { held, closed, release: () => release() };
}

/** The backends waiting on the gate, directly or behind a backend that waits on it; other tests' waits are not. */
async function readWaitingBehindGate(sql: PSqlSql, gate: RowGate): Promise<number> {
    const gatePid = await gate.held;
    const [row] = await sql<WaitingCount[]>`
        with recursive waiting(pid) as (
            select pid from pg_stat_activity where ${gatePid}::int = any(pg_blocking_pids(pid))
            union
            select activity.pid
            from pg_stat_activity activity
            join waiting on waiting.pid = any(pg_blocking_pids(activity.pid))
        )
        select count(*)::int as waiting from waiting
    `;
    return row?.waiting ?? 0;
}

function settle<T>(promise: Promise<T>): Promise<PromiseSettledResult<T>> {
    return Promise.allSettled([promise]).then(([result]) => result!);
}

/** A committed message two peers owe an acknowledgement for, so one acknowledgement rewrites the pending row. */
async function seedTwoPeerObligation(store: MessageVersionFenceStore): Promise<ALMessage> {
    const message = createOutboundMessage('message-version-fences');
    const admission = await readOutboundTestAdmission({
        store,
        message,
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() }
    });
    expect(await store.commitBundle({ ...admission, mutations: [...admission.mutations, toPendingAck(message, 0)] }))
        .toBe('committed');
    return message;
}

const NO_COPY_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (planned) => ({
    msg: planned,
    dropReasonCode: undefined,
    lane: 'durable',
    preparedMessages: []
});

/** A later commit of the message that rewrites its obligation, as a receipt's next window does. */
async function readPendingAckBundle(
    store: MessageVersionFenceStore,
    message: ALMessage
): Promise<ALOutboundCommitBundle<OutboundTestPayload>> {
    const read = await store.readRepairMessage(message.id.msgId, NO_COPY_PLANNER);
    return {
        senderId: message.id.senderId,
        ...toALOutboundReadCommitFences({ originPeerId: message.id.senderId, msgId: message.id.msgId }, read),
        mutations: [toPendingAck(message, 1)],
        durableEffects: [],
        endedTimeoutEffectIds: [],
        endedSends: []
    };
}

/** A commit of the message that charges its repair budget on the receipt it read, touching no row an ACK writes. */
async function readRepairAttemptBundle(
    store: MessageVersionFenceStore,
    message: ALMessage
): Promise<ALOutboundCommitBundle<OutboundTestPayload>> {
    const read = await store.readRepairMessage(message.id.msgId, NO_COPY_PLANNER);
    return {
        senderId: message.id.senderId,
        ...toALOutboundReadCommitFences({ originPeerId: message.id.senderId, msgId: message.id.msgId }, read),
        mutations: [{
            kind: 'set-repair-attempt',
            snapshot: { msgId: message.id.msgId, attemptsByRequester: { 'peer-2': 1 } },
            expireAtTimestamp: Date.now() + 30_000
        }],
        durableEffects: [],
        endedTimeoutEffectIds: [],
        endedSends: []
    };
}

function toPendingAck(
    message: ALMessage,
    attempts: number
): ALOutboundCommitBundle<OutboundTestPayload>['mutations'][number] {
    return {
        kind: 'set-pending-ack',
        originPeerId: message.id.senderId,
        snapshot: {
            msgId: message.id.msgId,
            mode: 'hop',
            expectedPeerIds: ['peer-1', 'peer-2'],
            ackedPeerIds: [],
            outsideAudiencePeerIds: [],
            refusedPeers: [],
            timeoutMs: 2_000,
            maxAttempts: 3,
            attempts,
            deadlineAtMs: Date.now() + 2_000,
            firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
        },
        expireAtTimestamp: Date.now() + 30_000
    };
}

function toDeliveredAck(message: ALMessage, peerId: string): ALMessage {
    const observedAtMs = Date.now();
    return newALAckControlMessage(
        {
            v: 4,
            msgId: `${message.id.msgId}-ack`,
            senderId: peerId,
            ts: observedAtMs,
            traceId: 'trace-al-outbound-message-version-fences'
        },
        toTestALAckPayload({
            fromPeerId: peerId,
            toPeerId: message.id.senderId,
            ackedMsgId: message.id.msgId,
            originPeerId: message.id.senderId,
            logicalRecipientPeerId: peerId,
            status: 'delivered',
            observedAtEpochMs: observedAtMs,
            carrier: 'ws'
        })
    );
}
