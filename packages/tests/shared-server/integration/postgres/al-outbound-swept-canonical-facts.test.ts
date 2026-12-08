import { Temporal } from '@js-temporal/polyfill';
import {
    afterAll,
    beforeAll,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import { PSqlResourceInboxMaintenance } from '@shared-server/queuebox/postgres/resource-inbox-maintenance.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import {
    normalizeALRuntimeStoreRetention,
    type NormalizedALRuntimeStoreRetentionConfig
} from '@shared/alm/ALStoreRetention.ts';
import { toALOutboundSentMessageKey } from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
import {
    createALOutboundAdmissionStore,
    type ALOutboundAdmissionStore,
    type ALOutboundPlanner
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import {
    readALOutboundCanonicalFactSlots,
    readALOutboundCanonicalWrites,
    writeALOutboundCanonicalFacts
} from '@shared/alm/outbound/admission/al-outbound-canonical-fact-writes.ts';
import {
    captureALOutboundCreationExpiry,
    toALOutboundCanonicalKey,
    toALOutboundIdentityKey
} from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import { computeALOutboundDispatch } from '@shared/alm/outbound/compute-al-outbound-dispatch.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import type { Key, ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { createOutboundMessage } from '../../../shared/alm/outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../../../shared/alm/outbound-test-payload.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type PostgresSql
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { deleteALOutboundNamespaceRows } from './delete-al-outbound-namespace-rows.ts';
import { NO_POSTGRES_RUN_ROWS, readPostgresRunRowCounts } from './test-support/delete-postgres-run-rows.ts';
import {
    recordPostgresStatements,
    toRecordedPostgresStatementShape,
    type PostgresStatementLog,
    type RecordedPostgresStatement,
    type RecordedPostgresStatementShape
} from './test-support/record-postgres-statements.ts';

const RUN_ID = `al-outbound-swept-canonical-facts-${crypto.randomUUID()}`;
/** The instance's clock stands this far behind the database's, which the expiry sweep reads. */
const INSTANCE_CLOCK_BEHIND_MS = 10_000;
/** The short-lived message's life on the instance's clock, so its facts expired 8 s ago on the database's. */
const SHORT_LIVED_MS = 2_000;
/** Still live on the database's clock however slowly the case runs, so no sweep deletes its rows. */
const LONG_LIVED_MS = 10 * 60_000;
/** No retention beyond the message's own deadline, so its sent admission expires exactly with it. */
const ADMISSION_ENDS_AT_DEADLINE = normalizeALRuntimeStoreRetention({ ephemeralTtlMs: 0, repositoryTtlMs: 0 });
const AUTOCOMMIT_READ: RecordedPostgresStatementShape = { verb: 'select', transaction: null };

const DURABLE_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
    msg,
    dropReasonCode: undefined,
    lane: 'durable',
    preparedMessages: [{ text: msg.id.msgId }]
});

/** One namespace's admitted WS outbox message over a client that records every statement its store runs. */
interface AdmittedOutbound {
    readonly store: ALOutboundAdmissionStore<OutboundTestPayload>;
    readonly backend: PSqlAdmissionWorkBackend;
    readonly log: PostgresStatementLog;
    readonly message: ALMessage;
    /** The canonical WS outbox row as admitted, the row a dequeue or a claim hands its reader. */
    readonly canonical: ResourceEntry;
    /** The canonical row as read back from the database before any sweep, as a claim returns it. */
    readonly claimed: ResourceEntry;
}

// The expiry sweep deletes every resource_inbox row expired by the database's clock in one statement, and a message's
// identity fact expires at the message's own deadline. An instance whose clock is behind the database's still reads
// the message's stored reference as live, so each read that then reads the canonical row or the identity fact finds
// it gone.
describe.skipIf(process.env.RALLAR_POSTGRES_INTEGRATION !== '1')('PostgreSQL outbound reads across the expiry sweep', () => {
    let sql: PostgresSql | undefined;
    const namespaces: { readonly namespace: string; readonly canonicalKey: Key; }[] = [];

    beforeAll(async () => {
        sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
    });

    afterAll(async () => {
        if (sql !== undefined) {
            try {
                for (const { namespace, canonicalKey } of namespaces) {
                    await deleteALOutboundNamespaceRows(sql, namespace, canonicalKey);
                }
                expect(await readPostgresRunRowCounts(sql, RUN_ID)).toEqual(NO_POSTGRES_RUN_ROWS);
            }
            finally {
                await sql.end();
            }
        }
    });

    async function admit(
        name: string,
        ttlMs: number,
        retention: NormalizedALRuntimeStoreRetentionConfig = normalizeALRuntimeStoreRetention()
    ): Promise<AdmittedOutbound> {
        const namespace = `${RUN_ID}-${name}`;
        const log: PostgresStatementLog = { statements: [], transactions: 0 };
        const backend = new PSqlAdmissionWorkBackend({
            sql: recordPostgresStatements(sql!, log, null),
            namespace,
            nowMs: Date.now
        });
        const store = createALOutboundAdmissionStore({
            nowMs: Date.now,
            namespace,
            canonicalScope: namespace,
            decodePrepared: decodeOutboundTestPayload,
            supersedenceTrackTtlMs: 60_000,
            retention,
            backend
        });
        // Named by its namespace, so the run's row count finds its canonical row too.
        const message = createOutboundMessage(namespace, { ttlMs });
        namespaces.push({ namespace, canonicalKey: toALOutboundCanonicalKey(namespace, message) });
        const read = await readRepeatedAdmission({ store, message });
        const computed = computeReplayedDispatch({ store }, read);
        expect(await store.commitBundle(computed.bundle!)).toBe('committed');
        const canonical = computed.bundle!.canonicalEntry!;
        const claimed = await backend.readWork(canonical.key);
        expect(claimed).toBeDefined();
        return { store, backend, log, message: read.msg, canonical, claimed: claimed! };
    }

    /** The sweep's own statement, run after the admission and before every read. */
    async function sweep(admitted: AdmittedOutbound): Promise<void> {
        await new PSqlResourceInboxMaintenance(sql!).deleteExpired();
        expect(await readStoredRowCount(sql!, admitted.canonical.key)).toBe(0);
        expect(await readStoredRowCount(sql!, toALOutboundIdentityKey(admitted.canonical.key))).toBe(0);
    }

    it('answers each read of a message whose canonical facts the sweep deleted as expired while the database\'s clock is ahead of the instance\'s', async () => {
        freezeInstanceClockBehindDatabase();
        const swept = await admit('swept', SHORT_LIVED_MS);
        await sweep(swept);

        await expect(swept.store.readCapturedPolicy(swept.message, swept.canonical)).resolves
            .toMatchObject({ persist: true });
        expect(await swept.store.readSentMessage(swept.message.id.msgId)).toBeUndefined();
        expect(await readRepeatedAdmission(swept)).toMatchObject({ canonicalEntry: undefined, sentSnapshot: undefined });
        expect((await readClaimedCanonicalWrites(swept)).map((write) => write.entry.key.topicId))
            .toEqual(['AL_OUTBOUND_MESSAGE', 'AL_OUTBOUND_IDENTITY']);
    });

    it('answers the dequeue facts and captured policy of a message whose sent admission the sweep deleted at its deadline as expired while the database\'s clock is ahead of the instance\'s', async () => {
        freezeInstanceClockBehindDatabase();
        const swept = await admit('sent-swept', SHORT_LIVED_MS, ADMISSION_ENDS_AT_DEADLINE);
        await sweep(swept);
        await new PSqlRuntimeStateRepository(sql!).deleteExpired(swept.store.namespace);
        expect(await readSentAdmissionCount(sql!, swept)).toBe(0);

        await expect(swept.store.readDequeueAdmissionFacts(swept.message, swept.canonical)).resolves
            .toEqual({ sentAdmission: 'expired', namesCanonicalIdentity: true });
        await expect(swept.store.readCapturedPolicy(swept.message, swept.canonical)).resolves.toBeUndefined();
    });

    it('still reads a sent admission lost while the database\'s clock is before the message\'s deadline as corrupt', async () => {
        freezeInstanceClockBehindDatabase();
        const lost = await admit('sent-lost', LONG_LIVED_MS, ADMISSION_ENDS_AT_DEADLINE);
        await sql!`
            delete from runtime_state_store
            where store_namespace = ${lost.store.namespace}
              and store_key = ${toALOutboundSentMessageKey(lost.store.namespace, lost.message.id.msgId)}
        `;

        await expect(lost.store.readDequeueAdmissionFacts(lost.message, lost.canonical)).resolves
            .toEqual({ sentAdmission: 'absent', namesCanonicalIdentity: true });
        await expect(lost.store.readCapturedPolicy(lost.message, lost.canonical)).rejects
            .toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('answers a replayed admission of a message whose canonical facts the sweep deleted as expired', async () => {
        freezeInstanceClockBehindDatabase();
        const swept = await admit('replayed', SHORT_LIVED_MS);
        await sweep(swept);

        expect(computeReplayedDispatch(swept, await readRepeatedAdmission(swept)).verdict.kind).toBe('expired');
    });

    it('answers the canonical fact write of a claimed row whose identity fact the sweep deleted as expired, and writes none', async () => {
        freezeInstanceClockBehindDatabase();
        const swept = await admit('claimed-write', SHORT_LIVED_MS);
        await sweep(swept);
        const writes = await readClaimedCanonicalWrites(swept);

        expect(
            await swept.backend.write(async (tx) => writeALOutboundCanonicalFacts(tx, await readALOutboundCanonicalFactSlots(tx, writes), Date.now))
        ).toBe('expired');
        expect(await readStoredRowCount(sql!, toALOutboundIdentityKey(swept.canonical.key))).toBe(0);
    });

    it('still reads an identity fact lost while the database\'s clock is before the message\'s deadline as corrupt', async () => {
        freezeInstanceClockBehindDatabase();
        const lost = await admit('lost', LONG_LIVED_MS);
        await deleteStoredRow(sql!, toALOutboundIdentityKey(lost.canonical.key));

        await expect(lost.store.readCapturedPolicy(lost.message, lost.canonical)).rejects
            .toBeInstanceOf(ALAdmissionCorruptionError);
        await expect(lost.store.readSentMessage(lost.message.id.msgId)).rejects
            .toBeInstanceOf(ALAdmissionCorruptionError);
        await expect(readRepeatedAdmission(lost)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        await expect(readClaimedCanonicalWrites(lost)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('spends one autocommit read of the database\'s clock, and no transaction, on a torn captured-policy read and none on its twin', async () => {
        freezeInstanceClockBehindDatabase();
        const torn = await admit('policy-cost-torn', SHORT_LIVED_MS);
        // Live on the database's clock too, so neither this sweep nor any other deletes its rows.
        const twin = await admit('policy-cost-twin', LONG_LIVED_MS);
        await sweep(torn);
        expect(await readStoredRowCount(sql!, toALOutboundIdentityKey(twin.canonical.key))).toBe(1);

        const tornStatements = await readRecorded(torn, () => torn.store.readCapturedPolicy(torn.message, torn.canonical));
        const twinStatements = await readRecorded(twin, () => twin.store.readCapturedPolicy(twin.message, twin.canonical));

        expect(tornStatements.transactions).toBe(0);
        expect(twinStatements.transactions).toBe(0);
        expect(toShapes(tornStatements.statements)).toEqual([...toShapes(twinStatements.statements), AUTOCOMMIT_READ]);
        expect(tornStatements.statements.at(-1)?.text).toContain('now() at time zone \'utc\'');
    });

    it('spends one autocommit read of the database\'s clock, and no transaction, on a torn sent-message read and none on its twin', async () => {
        freezeInstanceClockBehindDatabase();
        const torn = await admit('sent-cost-torn', SHORT_LIVED_MS);
        // Live on the database's clock too, so neither this sweep nor any other deletes its rows.
        const twin = await admit('sent-cost-twin', LONG_LIVED_MS);
        await sweep(torn);
        expect(await readStoredRowCount(sql!, toALOutboundIdentityKey(twin.canonical.key))).toBe(1);

        const tornStatements = await readRecorded(torn, () => torn.store.readSentMessage(torn.message.id.msgId));
        const twinStatements = await readRecorded(twin, () => twin.store.readSentMessage(twin.message.id.msgId));

        expect(tornStatements.transactions).toBe(0);
        expect(twinStatements.transactions).toBe(0);
        expect(toShapes(tornStatements.statements)).toEqual([...toShapes(twinStatements.statements), AUTOCOMMIT_READ]);
        expect(tornStatements.statements.at(-1)?.text).toContain('now() at time zone \'utc\'');
    });
});

/** Frozen, so every read reaches the message while it is still live on this clock however slowly the case runs. */
function freezeInstanceClockBehindDatabase(): void {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - INSTANCE_CLOCK_BEHIND_MS);
    onTestFinished(() => now.mockRestore());
}

function computeReplayedDispatch(
    admitted: Pick<AdmittedOutbound, 'store'>,
    read: Awaited<ReturnType<typeof readRepeatedAdmission>>
) {
    return computeALOutboundDispatch({
        read,
        outboxEntry: {
            ...QueueBoxUtilities.toResourceEntryFromMsg(
                read.msg,
                EnqueuedType.WS_OUTBOX,
                Temporal.Instant.fromEpochMilliseconds(Date.now())
            ),
            key: toALOutboundCanonicalKey(admitted.store.canonicalScope, read.msg)
        },
        dispatchAtMs: Date.now(),
        intent: 'enqueue',
        phase: 'immediate',
        options: {}
    });
}

async function readRepeatedAdmission(admitted: Pick<AdmittedOutbound, 'store' | 'message'>) {
    return await admitted.store.readOutgoingMessage({
        msg: admitted.message,
        planner: DURABLE_PLANNER,
        observedCanonicalEntry: undefined,
        intent: 'enqueue',
        stampsAppliedSupersedence: true
    });
}

/** The canonical row as a claim returned it before the sweep, so only its identity fact is read after. */
async function readClaimedCanonicalWrites(admitted: AdmittedOutbound) {
    return await readALOutboundCanonicalWrites({
        queue: admitted.backend.workQueue,
        workQueue: admitted.backend.workQueue,
        scope: admitted.store.canonicalScope,
        entry: admitted.canonical,
        claimed: admitted.claimed,
        creationExpiry: captureALOutboundCreationExpiry(admitted.message),
        activatePendingCanonical: false,
        nowMs: Date.now
    });
}

/** The read's statements alone in the log, and the transactions it opened. */
async function readRecorded<T>(
    admitted: AdmittedOutbound,
    read: () => Promise<T>
): Promise<{ readonly statements: readonly RecordedPostgresStatement[]; readonly transactions: number; }> {
    admitted.log.statements.length = 0;
    const transactionsBefore = admitted.log.transactions;
    await read();
    return { statements: [...admitted.log.statements], transactions: admitted.log.transactions - transactionsBefore };
}

function toShapes(statements: readonly RecordedPostgresStatement[]): readonly RecordedPostgresStatementShape[] {
    return statements.map(toRecordedPostgresStatementShape);
}

/** Counts the key's row whether or not it has expired. */
async function readStoredRowCount(sql: PostgresSql, key: Key): Promise<number> {
    const [row] = await sql<{ count: number; }[]>`
        select count(*)::int as count
        from resource_inbox
        where ri_topic_id = ${key.topicId} and ri_resource_id = ${key.resourceId} and fk_ext_bank_id = ${key.contextId}
    `;
    return row?.count ?? 0;
}

/** Counts the message's sent admission row whether or not it has expired. */
async function readSentAdmissionCount(sql: PostgresSql, admitted: AdmittedOutbound): Promise<number> {
    const [row] = await sql<{ count: number; }[]>`
        select count(*)::int as count
        from runtime_state_store
        where store_namespace = ${admitted.store.namespace}
          and store_key = ${toALOutboundSentMessageKey(admitted.store.namespace, admitted.message.id.msgId)}
    `;
    return row?.count ?? 0;
}

async function deleteStoredRow(sql: PostgresSql, key: Key): Promise<void> {
    await sql`
        delete from resource_inbox
        where ri_topic_id = ${key.topicId} and ri_resource_id = ${key.resourceId} and fk_ext_bank_id = ${key.contextId}
    `;
}
