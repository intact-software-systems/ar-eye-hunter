import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { createPSqlALOutboundRuntimeStores } from '@shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts';
import { PSqlResourceInboxEntryReader } from '@shared-server/queuebox/postgres/p-sql-resource-inbox-entry-reader.ts';
import {
    computeWsOutboxProvenanceDigest,
    toWsOutboxProvenanceKey,
    WS_OUTBOX_PROVENANCE_NAMESPACE,
    WsOutboxProvenanceReader,
    type WsOutboxProvenance
} from '@shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts';
import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type {
    ALOutboundAdmissionStore,
    ALOutboundCommitBundle,
    ALOutboundPlanner
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import {
    ALOutboundMessageRuntime,
    type ALOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AL_OUTBOUND_COMMIT_ATTEMPTS } from '@shared/alm/outbound/control/al-outbound-control-admission.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { ALOutboundDequeuedAdmission } from '@shared/alm/outbound/lane/al-outbound-dequeued-admission.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { toKeyAsString, type Key, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { recordPGliteStatements, type RecordedPGliteStatements } from '../../../../../apps/api-v1/test/db/record-p-glite-statements.ts';
import { createOutboundTestDequeueDependencies } from '../../../shared/alm/create-outbound-test-dequeue-dependencies.ts';
import {
    createFirstServerReceipt,
    createOutboundMessage,
    createOutboundRuntimeWithWorkTask,
    OUTBOUND_TEST_SEND_PLANNER,
    runOutboundWorkTask
} from '../../../shared/alm/outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../../../shared/alm/outbound-test-payload.ts';
import { toTestALIdOfSender } from '../../../shared/to-test-al-id-of-sender.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';
import {
    createPSqlAdmissionTestStorage,
    type PSqlAdmissionTestStorage
} from './create-p-sql-admission-test-storage.ts';

interface PGliteStatementCounts {
    readonly autocommit: number;
    readonly transactions: number;
    readonly inTransaction: number;
}

afterEach(() => vi.restoreAllMocks());

describe('the PostgreSQL outbound lane on a dequeued row', () => {
    // Unbatched reads of one dequeued row with one prepared send cost 33 statements, 19 of them
    // autocommit reads (13 point reads of state rows, 6 queue rows, 2 of them the claimed row itself).
    it('reads each admission stage in one statement per store, and the claimed row never again', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const { runtime, sent, outbox } = createDequeueLane(storage);
        await runOutboundWorkTask(runtime);
        const row = QueueBoxUtilities.toResourceEntryFromMsg(createOutboundMessage('dequeued'), 'outbox', Temporal.Now.instant());
        await outbox.enqueue(row);
        const recorded = recordPGliteStatements(storage.sql.raw);
        onTestFinished(() => recorded.restore());
        const counts = () => toPGliteStatementCounts(recorded);
        const readKeys = recordQueueRowReads();

        await runOutboundWorkTask(runtime);

        expect(sent.map((message) => message.id.msgId)).toEqual([decodePersistedALMessage(row.resource).id.msgId]);
        expect(readKeys().filter((key) => key === toKeyAsString(row.key))).toEqual([]);
        // The dequeue of a row that reads nothing its sender's other messages share fences on its message version
        // alone, and writes it with its rows: no compare-and-set of the sender version before it.
        expect(counts()).toEqual({ autocommit: 8, transactions: 5, inTransaction: 7 });
    });

    // Committing every dequeued row alone costs ten admission transactions; rows that read nothing their sender's other
    // messages share leave the sender version unwritten.
    it('commits the dequeued rows of one sender in one batch as one admission transaction and no version bump', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const { runtime, sent, outbox, admissionStore } = createDequeueLane(storage);
        await runOutboundWorkTask(runtime);
        const rows = await enqueueRows(outbox, 10);
        const writes = recordAdmissionWrites(admissionStore);

        await runOutboundWorkTask(runtime);
        await runOutboundWorkTask(runtime);

        expect(sent.map((message) => message.id.msgId).sort()).toEqual(rows.map(toMsgId).sort());
        expect(writes.dequeueCommits()).toBe(1);
        expect(await readSenderVersion(storage)).toBeUndefined();
    });

    // Committing every sequenced row alone costs ten admission transactions and ten sender versions.
    it('commits the sequenced dequeued rows of one sender in one batch as one admission transaction and one version bump', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const { runtime, sent, outbox, admissionStore } = createDequeueLane(storage);
        await runOutboundWorkTask(runtime);
        const rows = await enqueueRows(outbox, 10, (message, index) => ({
            ...message,
            ordering: { orderingKey: `track-${index}`, epoch: 1, seq: 1 }
        }));
        const writes = recordAdmissionWrites(admissionStore);

        await runOutboundWorkTask(runtime);
        await runOutboundWorkTask(runtime);

        expect(sent.map((message) => message.id.msgId).sort()).toEqual(rows.map(toMsgId).sort());
        expect(writes.dequeueCommits()).toBe(1);
        expect(await readSenderVersion(storage)).toBe(1);
    });

    // A server's pool has five connections: a batch whose rows each read alone and at once would hold all of them and
    // starve the AppInbox and the presence summary on the same server. Reads issued in one turn share one statement per
    // store, so the batch reads every row's supersedence together and holds one connection for it.
    it('reads the supersedence of every dequeued row of one batch in one statement', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const { runtime, sent, outbox, admissionStore } = createDequeueLane(storage);
        await runOutboundWorkTask(runtime);
        const rows = await enqueueRows(outbox, 10);
        const supersedenceGroups: number[] = [];
        const readMessageSupersedence = admissionStore.readMessageSupersedence.bind(admissionStore);
        vi.spyOn(admissionStore, 'readMessageSupersedence').mockImplementation(async (messages) => {
            supersedenceGroups.push(messages.length);
            return await readMessageSupersedence(messages);
        });
        const recorded = recordPGliteStatements(storage.sql.raw);
        onTestFinished(() => recorded.restore());
        const counts = () => toPGliteStatementCounts(recorded);

        await runOutboundWorkTask(runtime);
        await runOutboundWorkTask(runtime);

        expect(sent.map((message) => message.id.msgId).sort()).toEqual(rows.map(toMsgId).sort());
        expect(supersedenceGroups).toEqual([10]);
        // Rows read two at a time cost 39 autocommit statements: five supersedence reads instead of one.
        // Serial decision reads cost 57 after the front reads were already paired, and serial commit
        // observations 47 before the group read them all at once. Commits that wrote one row per statement cost 56
        // statements inside their transactions. The group's commit writes each row's message version as a compare-and-set
        // of its own, in key order, and takes no lock: one statement per row more. Its rows read nothing their sender's
        // other messages share, so no compare-and-set of the sender version precedes the last fence.
        expect(counts()).toEqual({ autocommit: 27, transactions: 6, inTransaction: 17 });
    });

    // A batch that mixes rows that fence the sender with rows that fence their own message alone was refused as one
    // group and committed member by member: one refused write, then five transactions and two sender versions. As two
    // writes, each transaction is five statements. The receipts': two of the three message versions each a
    // compare-and-set of its own in key order, the third with every other row in one guarded batch, the hold on the
    // claimed rows and one insert of the queue rows. The frames': both message versions each a compare-and-set, the
    // sender version with every other row in the guarded batch, the hold and the queue insert.
    it('commits a dequeued batch that mixes receipt controls with sequenced rows as two transactions', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const { runtime, sent, outbox } = createDequeueLane(storage);
        await runOutboundWorkTask(runtime);
        const rows = await enqueueMixedServerRows(outbox);
        const recorded = recordPGliteStatements(storage.sql.raw);
        onTestFinished(() => recorded.restore());

        await runOutboundWorkTask(runtime);

        expect(sent.map((message) => message.id.msgId).sort()).toEqual(rows.map(toMsgId).sort());
        expect(await readSenderVersion(storage, 'server')).toBe(1);
        const commits = recorded.eachTransaction().filter((statements) => statements.some(({ params }) => JSON.stringify(params).includes(':msg-version:')));
        expect(commits.map((statements) => statements.length)).toEqual([5, 5]);
    });

    // Rows that read their admission, identity, proof and supersedence one after another, two rows at a time, cost
    // 39 statements for ten rows. Read together they cost one statement per store and round: the stored rows and the
    // identity rows, then the proofs.
    it('reads the WS authority and supersedence of a dequeued group in one statement per store and round', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const recorded = recordPGliteStatements(storage.sql.raw);
        onTestFinished(() => recorded.restore());
        const counts = () => toPGliteStatementCounts(recorded);
        const phases: Record<string, PGliteStatementCounts> = {};
        const lane = createWsDequeueLane(storage, (observation) => {
            if (observation.kind === 'admission-stage') {
                phases[observation.stage] ??= counts();
            }
        });
        const rows = await writeProvedWsRows(storage, 10);
        for (const row of rows) {
            await lane.stores.workQueue.enqueue(row);
        }

        await lane.engine.runOnce();

        await expect.poll(() => lane.native.sent.length).toBe(rows.length);
        const start = phases['authority-read-start']!;
        const end = phases['admission-commit-start']!;
        expect({
            autocommit: end.autocommit - start.autocommit,
            transactions: end.transactions - start.transactions
        }).toEqual({ autocommit: 3, transactions: 0 });
    });

    // Written one row per statement, the group's transaction costs 96 statements for 16 rows: 48 state rows (an owner,
    // a sent row and a version per message), 16 holds on the claimed rows and 32 queue rows (an identity row and an
    // own-work row per message). The rows read nothing their sender's other messages share, so the group fences no
    // sender version. Every message version but the last is first written alone, a compare-and-set in key order, so no
    // row is locked explicitly.
    it('commits a dequeued WS group in one statement per kind of write', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const recorded = recordPGliteStatements(storage.sql.raw);
        onTestFinished(() => recorded.restore());
        const counts = () => toPGliteStatementCounts(recorded);
        const phases: Record<string, PGliteStatementCounts> = {};
        const lane = createWsDequeueLane(storage, (observation) => {
            if (observation.kind === 'admission-stage') {
                phases[observation.stage] ??= counts();
            }
        });
        const rows = await writeProvedWsRows(storage, 16);
        for (const row of rows) {
            await lane.stores.workQueue.enqueue(row);
        }

        // A single pass can read the clock a millisecond before the readiness probe does and then schedule a
        // wake nobody serves; the running engine serves it, as in production.
        lane.engine.start();

        await expect.poll(() => lane.native.sent.length).toBe(rows.length);
        const start = phases['admission-commit-start']!;
        const end = phases['admission-commit-end']!;
        expect({
            transactions: end.transactions - start.transactions,
            inTransaction: end.inTransaction - start.inTransaction
        }).toEqual({ transactions: 1, inTransaction: 18 });
    });

    it('commits each row alone when two rows of the group write one supersedence track', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const { runtime, outbox, admissionStore } = createDequeueLane(storage, SUPERSEDING_PLANNER);
        await runOutboundWorkTask(runtime);
        await enqueueRows(outbox, 2);
        const writes = recordAdmissionWrites(admissionStore);

        await runOutboundWorkTask(runtime);

        // The group's one snapshot finds the shared write and writes nothing; then each row commits alone.
        expect(writes.dequeueCommits()).toBe(3);
        expect(await readSenderVersion(storage)).toBe(2);
    });

    it('conflicts the group on a claim that moved before its commit, then commits every other row alone', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const { runtime, sent, outbox, admissionStore } = createDequeueLane(storage);
        await runOutboundWorkTask(runtime);
        const [moved, ...others] = await enqueueRows(outbox, 4);
        const writes = recordAdmissionWrites(admissionStore, async () => {
            // Another owner's claim after a lease expiry moves exactly the attempt columns of one row.
            await storage.sql`update resource_inbox set ri_attempts = ri_attempts + 1 where ri_resource_id = ${moved!.key.resourceId}`;
        });

        await runOutboundWorkTask(runtime);
        await runOutboundWorkTask(runtime);

        // The group's one write, then each row alone: the moved row makes every attempt, since its claim stays moved.
        // The three rows that commit read nothing their sender's other messages share, so none writes the sender version.
        expect(writes.dequeueCommits()).toBe(1 + AL_OUTBOUND_COMMIT_ATTEMPTS + others.length);
        expect(sent.map((message) => message.id.msgId).sort()).toEqual(others.map(toMsgId).sort());
        expect(await readSenderVersion(storage)).toBeUndefined();
    });
});

const NAMESPACE = 'dequeue-statements:outbound:admission';
const WS_SCOPE = { applicationId: 'app', workspaceId: 'workspace' };

interface WsDequeueLane {
    readonly stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
    readonly engine: InboxOutboxEngine;
    readonly native: TestWebSocket;
}

/** A WS server whose outbound lane and producer proofs both live in the PGlite store. */
function createWsDequeueLane(
    storage: PSqlAdmissionTestStorage,
    dequeueTiming: ALOutboundDequeuedAdmission.TimingSink
): WsDequeueLane {
    const stores = createPSqlALOutboundRuntimeStores({
        repository: storage.repository,
        namespace: 'ws-dequeue-statements',
        nowMs: Date.now,
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: undefined,
        decodePrepared: decodeWsQueueBoxServerPreparedMessage
    });
    const proofs = new WsOutboxProvenanceReader({ repository: storage.repository, nowMs: Date.now, readPrincipalSessionIds: async () => [] });
    const socket = new JsonWebSocketServer();
    const native = new TestWebSocket('ws://peer');
    native.open();
    attachTestWebSocket(socket, new ConnectionContext({ id: 'peer', socket: native }));
    const engine = new InboxOutboxEngine();
    const service = createDefaultWsQueueBoxServerService({
        name: 'server',
        inboundVolatileStores: undefined,
        socket,
        outbox: stores.workQueue,
        outboundStores: stores,
        queueEngine: engine,
        dequeueTiming,
        targetResolver: { requiresFrozenAudience: () => false, resolveBroadcastRecipients: () => [{ peerId: 'peer', connectionId: 'peer' }] },
        readAuthenticatedConnectionScope: () => ({ scope: WS_SCOPE, expiresAtEpochMs: Date.now() + 30_000 }),
        readProducerProvenance: (message, entry) => proofs.readProducerProvenance(message, entry)
    });
    onTestFinished(async () => {
        await Promise.all([service.dispose(), engine.stop()]);
    });
    return { stores, engine, native };
}

/** Raw WS rows to one connected peer, each with the producer proof its dequeue verifies. */
async function writeProvedWsRows(storage: PSqlAdmissionTestStorage, count: number): Promise<ResourceEntry[]> {
    const rows: ResourceEntry[] = [];
    for (let index = 0; index < count; index += 1) {
        const message = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server',
                route: { topicId: 'snapshot', resourceId: `page-${index}`, contextId: 'request' },
                toPeerId: 'peer',
                typeId: 'snapshot.v1',
                resource: {},
                options: { ttlMs: 30_000, qos: { durability: { algo: 'local-outbox' } } }
            }
        );
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
        const facts: Omit<WsOutboxProvenance, 'digest'> = {
            version: 1,
            producerKind: 'state-sync',
            queueKey: entry.key,
            typeId: entry.typeId,
            messageId: message.id.msgId,
            senderId: message.id.senderId,
            expiresAtMs: entry.audit.expiryTs.epochMilliseconds,
            target: { kind: 'scoped-unicast', peerId: 'peer', scope: WS_SCOPE, admittedAudience: ['peer'] }
        };
        const proof = { ...facts, digest: computeWsOutboxProvenanceDigest(entry, facts) };
        await storage.repository.upsert(
            {
                namespace: WS_OUTBOX_PROVENANCE_NAMESPACE,
                key: toWsOutboxProvenanceKey(entry.key),
                value: JSON.stringify(proof),
                expireAtTimestamp: proof.expiresAtMs
            }
        );
        rows.push(entry);
    }
    return rows;
}

const SUPERSEDING_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
    ...OUTBOUND_TEST_SEND_PLANNER(msg, undefined),
    supersedenceTracking: { enabled: true, algo: 'latest-wins', key: 'shared-topic' }
});

async function enqueueRows(
    outbox: QueueBoxResourceEntryRepository,
    count: number,
    toRowMessage: (message: ALMessage, index: number) => ALMessage = (message) => message
): Promise<ResourceEntry[]> {
    const rows: ResourceEntry[] = [];
    for (let index = 0; index < count; index += 1) {
        const message = toRowMessage(createOutboundMessage(`dequeued-${index}`), index);
        const row = QueueBoxUtilities.toResourceEntryFromMsg(message, 'outbox', Temporal.Now.instant());
        await outbox.enqueue(row);
        rows.push(row);
    }
    return rows;
}

/** The server's page: three receipt controls, each of its own message, among two frames each on a track of its own. */
async function enqueueMixedServerRows(outbox: QueueBoxResourceEntryRepository): Promise<ResourceEntry[]> {
    const receipts = ['1', '2', '3'].map((index): ALMessage => ({
        ...createFirstServerReceipt({ message: createOutboundMessage(`subject-${index}`), phase: 'admitted', expectedRecipientPeerIds: ['peer-1'] }),
        constraints: { expiresAtMs: Date.now() + 30_000 }
    }));
    const frames = ['1', '2'].map((index): ALMessage => {
        const message = createOutboundMessage(`frame-${index}`);
        return { ...message, id: toTestALIdOfSender(message.id, 'server'), ordering: { orderingKey: `track-${index}`, epoch: 1, seq: 1 } };
    });
    const rows: ResourceEntry[] = [];
    for (const message of [receipts[0]!, frames[0]!, receipts[1]!, frames[1]!, receipts[2]!]) {
        const row = QueueBoxUtilities.toResourceEntryFromMsg(message, 'outbox', Temporal.Now.instant());
        await outbox.enqueue(row);
        rows.push(row);
    }
    return rows;
}

function toMsgId(row: ResourceEntry): string {
    return decodePersistedALMessage(row.resource).id.msgId;
}

async function readSenderVersion(storage: PSqlAdmissionTestStorage, senderId = 'self'): Promise<number | undefined> {
    const entry = await storage.repository.findEntry(NAMESPACE, `${NAMESPACE}:version:${senderId}`);
    return entry === undefined ? undefined : (JSON.parse(entry.value) as { version: number; }).version;
}

/** Every admission commit that admits a dequeued row, alone or as a group, counted as it reaches the store. */
function recordAdmissionWrites(
    store: ALOutboundAdmissionStore<OutboundTestPayload>,
    beforeFirstDequeueCommit?: () => Promise<void>
): { dequeueCommits(): number; } {
    let dequeueCommits = 0;
    const commitBundles = store.commitBundles.bind(store);
    const commitBundle = store.commitBundle.bind(store);
    const count = async (bundles: readonly ALOutboundCommitBundle<OutboundTestPayload>[]) => {
        if (bundles.some((bundle) => bundle.canonicalEntry?.typeId === 'outbox')) {
            if (dequeueCommits === 0) {
                await beforeFirstDequeueCommit?.();
            }
            dequeueCommits += 1;
        }
    };
    vi.spyOn(store, 'commitBundles').mockImplementation(async (bundles) => {
        await count(bundles);
        return await commitBundles(bundles);
    });
    vi.spyOn(store, 'commitBundle').mockImplementation(async (bundle, observation) => {
        await count([bundle]);
        return await commitBundle(bundle, observation);
    });
    return { dequeueCommits: () => dequeueCommits };
}

interface DequeueLane {
    readonly runtime: ALOutboundMessageRuntime<OutboundTestPayload>;
    readonly sent: ALMessage[];
    readonly outbox: ALOutboundRuntimeStores<OutboundTestPayload>['workQueue'];
    readonly admissionStore: ALOutboundAdmissionStore<OutboundTestPayload>;
}

function createDequeueLane(
    storage: PSqlAdmissionTestStorage,
    planner: ALOutboundPlanner<OutboundTestPayload> = OUTBOUND_TEST_SEND_PLANNER
): DequeueLane {
    const stores = createPSqlALOutboundRuntimeStores({
        repository: storage.repository,
        namespace: 'dequeue-statements',
        nowMs: Date.now,
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: undefined,
        decodePrepared: decodeOutboundTestPayload
    });
    const sent: ALMessage[] = [];
    const runtime = createOutboundRuntimeWithWorkTask(() =>
        new ALOutboundMessageRuntime({
            ...createDefaultALOutboundRuntimeResources({
                stores,
                nowMs: Date.now,
                decodePrepared: decodeOutboundTestPayload
            }),
            ...createOutboundTestDequeueDependencies(planner),
            decodePreparedMessage: decodeOutboundTestPayload,
            dequeue: { types: new Set(['outbox']), resilience: createDefaultALOutboundDequeueResilience() },
            carrier: 'ws',
            recipientAuthentication: { kind: 'carrier' },
            toOutboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', Temporal.Now.instant()),
            readMessageFromEntry: (entry) => decodePersistedALMessage(entry.resource),
            planOutgoingMessage: planner,
            sendPreparedMessage: async (_prepared, _phase, lifecycle) => {
                sent.push(lifecycle.canonicalMessage);
                return { status: 'sent', submissionAttempted: true };
            }
        })
    );
    return { runtime, sent, outbox: stores.workQueue, admissionStore: stores.admissionStore };
}

/** Every queue-row key read by key, one-key and batched reads alike. */
function recordQueueRowReads(): () => readonly string[] {
    const keys: string[] = [];
    const findByKey = PSqlResourceInboxEntryReader.prototype.findByKey;
    const findByKeys = PSqlResourceInboxEntryReader.prototype.findByKeys;
    vi.spyOn(PSqlResourceInboxEntryReader.prototype, 'findByKey').mockImplementation(function (
        this: PSqlResourceInboxEntryReader,
        key: Key
    ) {
        keys.push(toKeyAsString(key));
        return findByKey.call(this, key);
    });
    vi.spyOn(PSqlResourceInboxEntryReader.prototype, 'findByKeys').mockImplementation(function (
        this: PSqlResourceInboxEntryReader,
        requested: readonly Key[]
    ) {
        keys.push(...requested.map(toKeyAsString));
        return findByKeys.call(this, requested);
    });
    return () => keys;
}

function toPGliteStatementCounts(recorded: RecordedPGliteStatements): PGliteStatementCounts {
    const statements = recorded.statements();
    return {
        autocommit: statements.filter(({ scope }) => scope === 'autocommit').length,
        transactions: recorded.transactions(),
        inTransaction: recorded.inTransaction().length
    };
}
