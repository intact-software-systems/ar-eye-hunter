// SCRATCH (D1136 evidence): never for merge. Cases 1 and 2 over the real client-state connect (AppClientInboxService
// over the in-memory repository, as client-snapshot-provenance.test.ts builds it), the real committed snapshot rows and
// their real stored proofs, delivered through the scratch two-process fixture in each compare mode.
import { describe, expect, it } from 'vitest';

import { toDomain } from '@shared-server/queuebox/postgres/resource-inbox-row-codec.ts';
import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import type { ClientStateWritten } from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import { AppClientInboxService } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-service.ts';
import { computeAuthorisedWsConnectOperation } from '@shared-server/rallar-system/client-state/inbox/client-state-inbox-computation.ts';
import { computeClientMutation } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-mutation.ts';
import { CLIENT_STATE_SESSIONS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import {
    computeWsOutboxProvenanceDigest,
    computeWsOutboxProvenanceRecord,
    decodeWsOutboxProvenance,
    toWsOutboxProvenanceKey,
    WS_OUTBOX_PROVENANCE_NAMESPACE,
    WsOutboxProvenanceReader
} from '@shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts';
import { decodeALAdmissionRecord } from '@shared/alm/al-admission-value-validation.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { ClientSession, ClientSnapshot } from '@shared/api/client-types.ts';
import type { StateSnapshotPage } from '@shared/api/state-snapshot-page.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { scratchConnectionCompare } from '@shared/services/ws-queue-box-server/ws-queue-box-server-recipient-selection.ts';

import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { TestResourceInbox, TestResourceInboxResults } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { createAppInboxTestDatabase, type AppInboxTestDatabase } from '../app-inbox/test-support/app-inbox-test-database.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import {
    createScratchCluster,
    runInEachMode,
    type NamedConnection,
    type NamedConnections,
    type ScratchCluster
} from '../queue-pubsub/scratch-d1136-cluster-fixture.ts';
import { createAutoAuthorizingClientStateService, writeAppInbox } from './app-client-inbox-mutation-test-harness.ts';
import {
    authorisedConnectOperationInput,
    connectCommand,
    emptyRead,
    readAfterWrite,
    requireWrite
} from './client-mutation-compute-test-fixtures.ts';
import { TEST_WS_OUTBOUND_ADMISSION_NAMESPACE } from './client-state-test-runtime.ts';
import { LIVE_WS_CONNECTION_HOLDER_LEASES } from './connection-holder/test-support/test-ws-connection-holder.ts';
import { TEST_DISCONNECTED_SESSION_RETENTION_MS } from './test-disconnected-session-retention.ts';

const SCOPE = { applicationId: 'ar-eye-hunter', workspaceId: 'default' };
const NOW = Date.now();

describe('SCRATCH D1136 cases 1 and 2 over the real client-state connect', () => {
    it('CASE 2: a snapshot row committed while G1 was current is dequeued after G2 connected; G2\'s own connect row follows', async () => {
        const G1: NamedConnection = { generationId: 'generation-1', order: NOW - 2_000 };
        const G2: NamedConnection = { generationId: 'generation-2', order: NOW - 1_000 };
        const observed = await runInEachMode(async () => {
            const producer = createProducer();
            await seedClient(producer);
            const g1Connect = await connect(producer, G1);
            const rowsOfG1 = takeNewSnapshotRows(producer);
            const g2Connect = await connect(producer, G2);
            const rowsOfG2 = takeNewSnapshotRows(producer);
            const cluster = await createClientCluster(producer);
            const g2Socket = cluster.surviving.connect('alice-session', G2);
            for (const row of [...rowsOfG1, ...rowsOfG2]) {
                cluster.nameTargets(row, toProducerRecordedTargets(row));
                await cluster.deliver(row, cluster.surviving, cluster.frozen);
            }
            return {
                connects: [toOutcome(g1Connect), toOutcome(g2Connect)],
                storedSession: await readStoredSession(producer),
                rowsCommittedByG1Connect: rowsOfG1.map(toRowNames),
                rowsCommittedByG2Connect: rowsOfG2.map(toRowNames),
                g2SocketFrames: g2Socket.sent.map(toFrameNames),
                refused: [...scratchConnectionCompare.refused]
            };
        });
        expect(observed).toMatchInlineSnapshot(`
          {
            "equality": {
              "connects": [
                "right: activeSessions=["generation-1"]",
                "right: activeSessions=["generation-2"]",
              ],
              "g2SocketFrames": [
                "alice-session:generation-2",
              ],
              "refused": [
                "alice-session:row=generation-1:socket=generation-2",
              ],
              "rowsCommittedByG1Connect": [
                "to=alice-session names=alice-session:generation-1",
              ],
              "rowsCommittedByG2Connect": [
                "to=alice-session names=alice-session:generation-2",
              ],
              "storedSession": [
                "alice-session:generation-2:status=active",
              ],
            },
            "off": {
              "connects": [
                "right: activeSessions=["generation-1"]",
                "right: activeSessions=["generation-2"]",
              ],
              "g2SocketFrames": [
                "alice-session:generation-1",
                "alice-session:generation-2",
              ],
              "refused": [],
              "rowsCommittedByG1Connect": [
                "to=alice-session names=alice-session:generation-1",
              ],
              "rowsCommittedByG2Connect": [
                "to=alice-session names=alice-session:generation-2",
              ],
              "storedSession": [
                "alice-session:generation-2:status=active",
              ],
            },
            "older-than": {
              "connects": [
                "right: activeSessions=["generation-1"]",
                "right: activeSessions=["generation-2"]",
              ],
              "g2SocketFrames": [
                "alice-session:generation-1",
                "alice-session:generation-2",
              ],
              "refused": [],
              "rowsCommittedByG1Connect": [
                "to=alice-session names=alice-session:generation-1",
              ],
              "rowsCommittedByG2Connect": [
                "to=alice-session names=alice-session:generation-2",
              ],
              "storedSession": [
                "alice-session:generation-2:status=active",
              ],
            },
          }
        `);
    }, 60_000);

    it('CASE 1: a connect G2 that loses the (start, id) order to stored G1 still succeeds; a later row names G1, only socket is G2', async () => {
        const G1: NamedConnection = { generationId: 'generation-1', order: NOW - 1_000 };
        // G2 is the later connect, but its server-stamped start is earlier than G1's: it loses the order.
        const G2: NamedConnection = { generationId: 'generation-2', order: NOW - 2_000 };
        const observed = await runInEachMode(async () => {
            const producer = createProducer();
            await seedClient(producer);
            const g1Connect = await connect(producer, G1);
            takeNewSnapshotRows(producer);
            const g2Connect = await connect(producer, G2);
            const rowsOfG2 = takeNewSnapshotRows(producer);
            // A later client-state mutation of the principal: its snapshot row is proof-backed and names the stored G1.
            await upsertAliceProfile(producer, 'profile-after-g2', 'Alice After');
            const laterRows = takeNewSnapshotRows(producer);
            const cluster = await createClientCluster(producer);
            const g2Socket = cluster.surviving.connect('alice-session', G2);
            for (const row of laterRows) {
                cluster.nameTargets(row, toProducerRecordedTargets(row));
                await cluster.deliver(row, cluster.surviving, cluster.frozen);
            }
            return {
                connects: [toOutcome(g1Connect), toOutcome(g2Connect)],
                storedSessionAfterG2Connect: await readStoredSession(producer),
                rowsCommittedByG2Connect: rowsOfG2.map(toRowNames),
                laterRows: laterRows.map(toRowNames),
                g2SocketFrames: g2Socket.sent.map(toFrameNames),
                refused: [...scratchConnectionCompare.refused]
            };
        });
        expect(observed).toMatchInlineSnapshot(`
          {
            "equality": {
              "connects": [
                "right: activeSessions=["generation-1"]",
                "right: activeSessions=["generation-1"]",
              ],
              "g2SocketFrames": [],
              "laterRows": [
                "to=alice-session names=alice-session:generation-1",
              ],
              "refused": [
                "alice-session:row=generation-1:socket=generation-2",
              ],
              "rowsCommittedByG2Connect": [],
              "storedSessionAfterG2Connect": [
                "alice-session:generation-1:status=active",
              ],
            },
            "off": {
              "connects": [
                "right: activeSessions=["generation-1"]",
                "right: activeSessions=["generation-1"]",
              ],
              "g2SocketFrames": [
                "alice-session:generation-1",
              ],
              "laterRows": [
                "to=alice-session names=alice-session:generation-1",
              ],
              "refused": [],
              "rowsCommittedByG2Connect": [],
              "storedSessionAfterG2Connect": [
                "alice-session:generation-1:status=active",
              ],
            },
            "older-than": {
              "connects": [
                "right: activeSessions=["generation-1"]",
                "right: activeSessions=["generation-1"]",
              ],
              "g2SocketFrames": [],
              "laterRows": [
                "to=alice-session names=alice-session:generation-1",
              ],
              "refused": [
                "alice-session:row=generation-1:socket=generation-2",
              ],
              "rowsCommittedByG2Connect": [],
              "storedSessionAfterG2Connect": [
                "alice-session:generation-1:status=active",
              ],
            },
          }
        `);
    }, 60_000);

    it('CASE 1 (WS path, pure): computeAuthorisedWsConnectOperation completes for a generation that loses the order', () => {
        const input = authorisedConnectOperationInput();
        const stored = connectCommand('connect-stored', 'generation-0-stored-newer', 3_000);
        const storedWrite = requireWrite(computeClientMutation({ command: stored, read: emptyRead(stored) }));
        const computed = computeAuthorisedWsConnectOperation({ ...input, read: readAfterWrite(input.command, storedWrite) });
        expect({
            connecting: {
                generationId: input.connection.generationId,
                generationStartedAtEpochMs: input.connection.generationStartedAtEpochMs
            },
            outcome: computed.outcome,
            mutationOutcome: computed.outcome === 'completed' ? computed.mutation.outcome : null,
            durableStatus: 'durableResult' in computed ? Object.keys(computed.durableResult) : null,
            writes: computed.outcome === 'completed' ? computed.writes.length : null,
            sessionsInReturnedSnapshot: computed.outcome === 'completed'
                ? computed.mutation.snapshot.activeSessions.map((session) =>
                    `${session.sessionId}:${session.generationId}@${session.connectedAtEpochMs}`
                )
                : null
        }).toMatchInlineSnapshot(`
          {
            "connecting": {
              "generationId": "generation-1",
              "generationStartedAtEpochMs": 2000,
            },
            "durableStatus": [
              "status",
              "result",
            ],
            "mutationOutcome": "no-op",
            "outcome": "completed",
            "sessionsInReturnedSnapshot": [
              "session-1:generation-0-stored-newer@3000",
            ],
            "writes": 0,
          }
        `);
    });

    it('ROLLING DEPLOY: a proof with a per-session field against the unmodified decoder, and the reverse', async () => {
        const G1: NamedConnection = { generationId: 'generation-1', order: NOW - 2_000 };
        const producer = createProducer();
        await seedClient(producer);
        await connect(producer, G1);
        const [row] = takeNewSnapshotRows(producer);
        const message = decodePersistedALMessage(row!.resource);
        const key = toWsOutboxProvenanceKey(row!.key);
        const stored = (await producer.repository.findEntry(WS_OUTBOX_PROVENANCE_NAMESPACE, key))!;
        const oldProof = JSON.parse(stored.value);
        const redact = (text: string): string => text.replaceAll(key, '<proof-key>');
        const describeError = (error: unknown): string => {
            const failure = error as Error & { cause?: Error; };
            return redact(`${failure.name}: ${failure.message} | cause: ${failure.cause?.name}: ${failure.cause?.message}`);
        };
        const newReader = (): WsOutboxProvenanceReader =>
            new WsOutboxProvenanceReader({ repository: producer.repository, nowMs: () => Date.now(), readPrincipalSessionIds: async () => [] });

        // Control: the unmodified reader accepts the proof the unmodified producer committed.
        const control = await newReader().readProducerProvenance(message, row!).then(() => 'accepted', describeError);

        // (i) A new writer: the real record computation over the same row, with a scratch per-session field on the target.
        const newTarget = { ...oldProof.target, admittedConnections: { 'alice-session': G1 } };
        const newRecord = computeWsOutboxProvenanceRecord({
            entry: row!,
            message,
            producerKind: oldProof.producerKind,
            target: newTarget,
            expiresAtMs: oldProof.expiresAtMs
        });
        const newProof = JSON.parse(newRecord.value);
        const decodeNewWithOldDecoder = (() => {
            try {
                decodeWsOutboxProvenance(newProof);
                return 'accepted';
            }
            catch (error) {
                return `${(error as Error).name}: ${(error as Error).message}`;
            }
        })();
        await producer.repository.upsert({
            namespace: WS_OUTBOX_PROVENANCE_NAMESPACE,
            key: newRecord.key,
            value: newRecord.value,
            expireAtTimestamp: stored.expireAtTimestamp
        });
        const oldReaderReadsNewProof = await newReader().readProducerProvenance(message, row!).then(() => 'accepted', describeError);
        // An old reader that tolerated the unknown key but decoded without it would still fail the digest.
        const digestIfUnknownKeyWereDropped = computeWsOutboxProvenanceDigest(row!, { ...newProof, target: oldProof.target }) === newProof.digest
            ? 'digest matches'
            : 'digest differs';

        // What the WS outbox worker does with the row whose proof read throws.
        const cluster = await createClientCluster(producer);
        const socket = cluster.surviving.connect('alice-session', G1);
        await cluster.stores.workQueue.enqueue(row!);
        await cluster.surviving.engine.runOnce();
        await expect.poll(async () => await cluster.readStatus(row!)).not.toBe('NEW');
        await new Promise((resolve) => setTimeout(resolve, 100));
        const statusAfterFirstRun = await cluster.readStatus(row!);
        await cluster.surviving.engine.runOnce();
        await cluster.frozen.engine.runOnce();
        await new Promise((resolve) => setTimeout(resolve, 100));
        const worker = {
            statusAfterFirstRun,
            statusAfterMoreRuns: await cluster.readStatus(row!),
            attempts: (await cluster.stores.workQueue.getItem(row!.key))?.dequeueAudit?.attempts,
            framesToSocket: socket.sent.length,
            clusterNoticesPublished: cluster.surviving.bridge.published.length
        };

        // (ii) The reverse: the old-shape target under the real record validator with the two candidate key lists.
        const tryDecode = (required: readonly string[], optional: readonly string[]): string => {
            try {
                decodeALAdmissionRecord(oldProof.target, required, optional);
                return 'accepted';
            }
            catch (error) {
                return `${(error as Error).name}: ${(error as Error).message}`;
            }
        };
        const oldKeys = Object.keys(oldProof.target);
        expect({
            targetKind: oldProof.target.kind,
            oldTargetKeys: oldKeys,
            control,
            newWriterOldReader: { decodeNewWithOldDecoder, oldReaderReadsNewProof, digestIfUnknownKeyWereDropped, worker },
            oldWriterNewReader: {
                fieldRequired: tryDecode([...oldKeys, 'admittedConnections'], []),
                fieldOptional: tryDecode(oldKeys, ['admittedConnections']),
                oldDigestStillVerifies: computeWsOutboxProvenanceDigest(row!, oldProof) === oldProof.digest
            }
        }).toMatchInlineSnapshot(`
          {
            "control": "accepted",
            "newWriterOldReader": {
              "decodeNewWithOldDecoder": "TypeError: Persisted AL section has unknown fields",
              "digestIfUnknownKeyWereDropped": "digest differs",
              "oldReaderReadsNewProof": "ALAdmissionCorruptionError: Stored AL admission record is invalid at <proof-key> | cause: TypeError: Persisted AL section has unknown fields",
              "worker": {
                "attempts": 1,
                "clusterNoticesPublished": 0,
                "framesToSocket": 0,
                "statusAfterFirstRun": "NON_RETRYABLE",
                "statusAfterMoreRuns": "NON_RETRYABLE",
              },
            },
            "oldTargetKeys": [
              "kind",
              "peerId",
              "scope",
              "admittedAudience",
            ],
            "oldWriterNewReader": {
              "fieldOptional": "accepted",
              "fieldRequired": "TypeError: Persisted AL section is missing mandatory fields",
              "oldDigestStillVerifies": true,
            },
            "targetKind": "scoped-unicast",
          }
        `);
    }, 60_000);
});

interface Producer {
    readonly repository: FakeRuntimeStateRepository;
    readonly database: AppInboxTestDatabase;
    readonly service: AppClientInboxService;
    readonly reader: InboxQueueReader;
    readonly seenRowKeys: Set<string>;
}

function createProducer(): Producer {
    const queue = new TestResourceInbox();
    const results = new TestResourceInboxResults();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const repository = new FakeRuntimeStateRepository();
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository: repository });
    const service = new AppClientInboxService({
        inboxQueueReader: reader,
        resourceInboxRepository: queue,
        resourceInboxResultsRepository: results,
        database,
        clientStateService: createAutoAuthorizingClientStateService(repository, database, {}),
        holderLeases: LIVE_WS_CONNECTION_HOLDER_LEASES
    }, {
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        serviceId: 'producer-server',
        wsOutboundAdmissionNamespace: TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
        disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS
    });
    return { repository, database, service, reader, seenRowKeys: new Set() };
}

async function seedClient(producer: Producer): Promise<void> {
    await upsertAliceProfile(producer, 'principal-alice', 'alice');
    await writeAppInbox(producer.service, producer.reader, {
        type: AppInboxType.CLIENT_INSTANCE_UPSERT,
        senderId: 'alice',
        data: {
            scope: SCOPE,
            principalId: 'alice',
            clientInstanceId: 'browser',
            request: { platform: 'web', capabilities: ['ws'], actorPrincipalId: 'alice', requestId: 'instance-alice' }
        }
    });
    takeNewSnapshotRows(producer);
}

function upsertAliceProfile(
    producer: Producer,
    requestId: string,
    displayName: string
): Promise<Either<AppInboxFailure, ClientStateWritten>> {
    return writeAppInbox(producer.service, producer.reader, {
        type: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
        senderId: 'alice',
        data: { scope: SCOPE, principalId: 'alice', request: { username: 'alice', displayName, actorPrincipalId: 'alice', requestId } }
    });
}

/** The connect as client-snapshot-provenance.test.ts sends it; `connectedAtEpochMs` is the generation's start, as ws-routes.ts stamps it. */
function connect(producer: Producer, connection: NamedConnection): Promise<Either<AppInboxFailure, ClientStateWritten>> {
    return writeAppInbox(producer.service, producer.reader, {
        type: AppInboxType.CLIENT_SESSION_CONNECT,
        senderId: 'alice',
        data: {
            scope: SCOPE,
            principalId: 'alice',
            clientInstanceId: 'browser',
            sessionId: 'alice-session',
            request: {
                generationId: connection.generationId,
                presenceState: 'online',
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                connectedAtEpochMs: connection.order,
                lastHeartbeatAtEpochMs: connection.order,
                expiresAtEpochMs: NOW + 60_000,
                requestId: `connect-${connection.generationId}`
            }
        }
    });
}

function toOutcome(result: Either<AppInboxFailure, ClientStateWritten>): string {
    return result.right
        ? `right: activeSessions=${JSON.stringify(result.right.result.snapshot.activeSessions.map((session) => session.generationId))}`
        : `left: ${result.left?.message}`;
}

async function readStoredSession(producer: Producer): Promise<readonly string[]> {
    return (await producer.repository.findAllEntries(CLIENT_STATE_SESSIONS_NAMESPACE))
        .map((entry) => JSON.parse(entry.value) as ClientSession)
        .map((session) => `${session.sessionId}:${session.generationId}:status=${session.status}`);
}

/** The own-session `client-state.snapshot` unicast rows committed since the last call. */
function takeNewSnapshotRows(producer: Producer): ResourceEntry[] {
    const rows = [...producer.database.outboxEntries].filter(([key]) => !producer.seenRowKeys.has(key));
    for (const [key] of rows) {
        producer.seenRowKeys.add(key);
    }
    return rows.map(([, entry]) => toStoredEntry(entry)).filter((entry) => {
        const message = decodePersistedALMessage(entry.resource);
        return message.route.topicId === AppTopics.clientStateSnapshot && message.targets?.mode === 'unicast';
    });
}

async function createClientCluster(producer: Producer): Promise<ScratchCluster> {
    const reader = new WsOutboxProvenanceReader({
        repository: producer.repository,
        nowMs: () => Date.now(),
        readPrincipalSessionIds: async () => []
    });
    return await createScratchCluster({
        scope: SCOPE,
        readAuthority: async (message, entry) => await reader.readProducerProvenance(message, entry)
    });
}

function readSnapshot(resource: string): { readonly toPeerId: string | undefined; readonly snapshot: ClientSnapshot; } {
    const message = decodePersistedALMessage(resource);
    const page = JSON.parse(message.payload.resource) as StateSnapshotPage;
    return {
        toPeerId: message.targets?.mode === 'unicast' ? message.targets.toPeerId : undefined,
        snapshot: JSON.parse(page.chunk) as ClientSnapshot
    };
}

/** Stand-in for the producer's record: the connection the session row names in the snapshot the row itself carries. */
function toProducerRecordedTargets(row: ResourceEntry): NamedConnections {
    const { toPeerId, snapshot } = readSnapshot(row.resource);
    const session = snapshot.activeSessions.find((candidate) => candidate.sessionId === toPeerId);
    if (toPeerId === undefined || session === undefined) {
        throw new Error('Expected a snapshot row for an active session');
    }
    return { [toPeerId]: { generationId: session.generationId, order: session.connectedAtEpochMs } };
}

function toRowNames(row: ResourceEntry): string {
    const { toPeerId, snapshot } = readSnapshot(row.resource);
    return `to=${toPeerId} names=${snapshot.activeSessions.map((session) => `${session.sessionId}:${session.generationId}`).join(',')}`;
}

function toFrameNames(frame: string): string {
    return readSnapshot(frame).snapshot.activeSessions.map((session) => `${session.sessionId}:${session.generationId}`).join(',');
}

function toStoredEntry(entry: ResourceEntry): ResourceEntry {
    return toDomain({
        ri_row_id: 1n,
        ri_resource_id: entry.key.resourceId,
        ri_topic_id: entry.key.topicId,
        ri_resource: entry.resource,
        ri_type_id: entry.typeId,
        ri_status: entry.status,
        fk_ext_bank_id: entry.key.contextId,
        system_date: entry.audit.createdTs.toPlainDate().toString(),
        created_by: entry.audit.createdBy,
        created_ts: entry.audit.createdTs.toString(),
        expire_ts: entry.audit.expiryTs.toZonedDateTimeISO('UTC').toPlainDateTime().toString(),
        start_ts: null,
        end_ts: null,
        next_ts: null,
        ri_attempts: 0n
    });
}
