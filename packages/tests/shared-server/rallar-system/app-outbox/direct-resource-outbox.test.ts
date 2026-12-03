import { Temporal } from '@js-temporal/polyfill';
import { decodeJsonWireText, type JsonWireObject, type JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import assert from 'node:assert/strict';
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import type {
    PSqlParameter,
    PSqlRows,
    PSqlSql
} from '@shared-server/postgres/p-sql-sql.ts';
import { runInPSqlTransaction } from '@shared-server/postgres/run-in-p-sql-transaction.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import type { ResourceInboxEntryInsertRow } from '@shared-server/queuebox/postgres/resource-inbox-entry-insert-values.ts';
import type { ResourceInboxRow } from '@shared-server/queuebox/postgres/resource-inbox-row-codec.ts';
import {
    computeAppOutboxInsert,
    computeWsOutboxInsert,
    writeAppOutboxInsert
} from '@shared-server/rallar-system/app-outbox/app-outbox-insert.ts';
import {
    writeCoalescedAppOutboxWork,
    type ComputedCoalescedAppOutboxWork
} from '@shared-server/rallar-system/app-outbox/coalesced-app-outbox-work.ts';
import {
    computeClientStateSyncEntries,
    computeGroupStateSyncEntries,
    type ComputedClientStateSync,
    type ComputedGroupStateSync
} from '@shared-server/rallar-system/state-sync/state-sync-entry-computation.ts';
import {
    computeRtcTopologyOutboxInsert,
    type ComputedRtcTopologyOutbox
} from '@shared-server/rallar-system/topology/mutation/rtc-topology-outbox-entry.ts';
import { computeCoalescedRtcTopologyGroupRevisionWork } from '@shared-server/rallar-system/topology/replay/work/rtc-topology-coalesced-group-revision-work.ts';
import { WsOutboxProvenanceReader } from '@shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts';
import type { ClientEvent, ClientSnapshot } from '@shared/api/client-types.ts';
import { toCanonicalGroupTopologyConfigPatch } from '@shared/api/group-topology-config-canonical.ts';
import {
    toCanonicalGroupRef,
    type AuditStamp,
    type GroupPresenceSession,
    type GroupSnapshot
} from '@shared/api/group-types.ts';
import {
    EnqueuedType,
    InMemoryQueueBox
} from '@shared/mod.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import type { WsOutboxDeliveryOutcome } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { JsonWebSocketServer, type EncodedJsonWebSocketMessage } from '@shared/websocket/json-web-socket-server.ts';

import { createTestGroup } from '../../../create-test-group.ts';
import { drainEngine } from '../../../shared/alm/outbound-runtime-test-fixture.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { isAppOutboxSidecarInsert } from '../app-inbox/test-support/create-app-inbox-test-database-sql.ts';
import { createGroupDeltaProducer, readCommittedGroupDelta } from '../group-state/presence/group-delta-producer-fixture.ts';
import { createDeltaEnvelopeFixture } from '../group-state/presence/group-state-delta-envelope-fixtures.ts';
import { createOpenTestWebSocket } from '../websocket/test-support/open-test-websocket.ts';
import { TRACK_INDEX_NAMESPACE } from './app-outbox-track-index-fixture.ts';

const CREATED_AT_EPOCH_MS = 1_800_000_000_000;
const EXPIRE_AT_EPOCH_MS = 1_800_000_060_000;

describe('direct resource outbox writes', () => {
    it('rejects an incomplete canonical client event payload before opening a transaction', () => {
        const incomplete = {
            ...createComputedClientEventStateSync(createClientEvent()),
            effects: [{
                effectKind: 'principal-state',
                payloadKind: 'event',
                payload: { ...createClientEvent(), eventType: undefined }
            }]
        };
        expect(() => assertUntrustedClientStateSync(incomplete)).toThrow();
    });

    it('rejects an incomplete canonical client snapshot payload before opening a transaction', () => {
        const snapshot = createClientSnapshot();
        const incompleteSnapshot = {
            ...snapshot,
            principal: { ...snapshot.principal, username: undefined }
        };
        const incomplete = {
            ...createComputedClientSnapshotStateSync(snapshot),
            effects: [{
                effectKind: 'principal-state',
                payloadKind: 'snapshot',
                payload: incompleteSnapshot
            }]
        };
        expect(() => assertUntrustedClientStateSync(incomplete)).toThrow();
    });

    it('rejects an incomplete canonical group event payload before opening a transaction', () => {
        const valid = createComputedGroupEventStateSync();
        const effect = valid.effects.find((candidate) => candidate.payloadKind === 'delta-envelope');
        if (effect === undefined || effect.payloadKind !== 'delta-envelope') {
            throw new Error('Expected a group delta-envelope effect');
        }
        const incomplete = {
            ...valid,
            effects: [{
                ...effect,
                payload: {
                    ...effect.payload,
                    event: { ...effect.payload.event, eventType: undefined }
                }
            }]
        };
        expect(() => assertUntrustedGroupStateSync(incomplete)).toThrow();
    });

    it('rejects an incomplete canonical group snapshot payload before opening a transaction', () => {
        const snapshot = createGroupSnapshot();
        const incompleteSnapshot = {
            ...snapshot,
            group: { ...snapshot.group, displayName: undefined }
        };
        const valid = createComputedGroupStateSync(snapshot);
        const incomplete = {
            ...valid,
            effects: valid.effects.map((effect) => ({ ...effect, payload: incompleteSnapshot }))
        };
        expect(() => assertUntrustedGroupStateSync(incomplete)).toThrow();
    });

    it('rejects a non-canonical state-sync effect kind', () => {
        const computed = createComputedClientEventStateSync(createClientEvent());
        const forged = {
            ...computed,
            effects: [{
                effectKind: 'forged-state',
                payloadKind: 'event',
                payload: createClientEvent()
            }]
        };

        expect(() => assertUntrustedClientStateSync(forged)).toThrow();
    });

    it('replays all canonical state-sync payload families identically', () => {
        const clientEvent = createComputedClientEventStateSync(createClientEvent());
        const clientSnapshot = createComputedClientSnapshotStateSync(createClientSnapshot());
        const groupEvent = createComputedGroupEventStateSync();
        const groupSnapshot = createComputedGroupStateSync(createGroupSnapshot());

        expect(computeClientStateSyncEntries(clientEvent, 'server-1')).toEqual(
            computeClientStateSyncEntries(clientEvent, 'server-1')
        );
        expect(computeClientStateSyncEntries(clientSnapshot, 'server-1')).toEqual(
            computeClientStateSyncEntries(clientSnapshot, 'server-1')
        );
        expect(computeGroupStateSyncEntries(groupEvent, 'server-1')).toEqual(
            computeGroupStateSyncEntries(groupEvent, 'server-1')
        );
        expect(computeGroupStateSyncEntries(groupSnapshot, 'server-1')).toEqual(
            computeGroupStateSyncEntries(groupSnapshot, 'server-1')
        );
    });

    it('rejects wrong audience and mandatory scalar facts before opening a transaction', () => {
        const valid = createComputedGroupStateSync(createGroupSnapshot());
        const wrongAudience: ComputedGroupStateSync = {
            ...valid,
            audience: { ...valid.audience, resourceId: 'wrong-group' }
        };
        const missingCommandId = {
            ...valid,
            commandId: undefined
        };
        expect(() => computeGroupStateSyncEntries(wrongAudience, 'server-1')).toThrow();
        expect(() => assertUntrustedGroupStateSync(missingCommandId)).toThrow();
    });

    it('rejects a client state sync whose audience contradicts its aggregate', () => {
        const computed = createComputedClientEventStateSync(createClientEvent());
        const forged: ComputedClientStateSync = {
            ...computed,
            audience: { ...computed.audience, applicationId: 'other-application' }
        };
        expect(() => computeClientStateSyncEntries(forged, 'server-1')).toThrow(
            'Computed state sync facts are invalid'
        );
    });

    it('rejects a group state sync whose audience contradicts its aggregate', () => {
        const computed = createComputedGroupStateSync(createGroupSnapshot());
        const forged: ComputedGroupStateSync = {
            ...computed,
            audience: { ...computed.audience, workspaceId: 'other-workspace' }
        };
        expect(() => computeGroupStateSyncEntries(forged, 'server-1')).toThrow(
            'Computed state sync facts are invalid'
        );
    });

    it('writes exact persistence-ready client and group state-sync entries', async () => {
        const database = createResourceInboxDatabase();
        const client = createComputedClientEventStateSync(createClientEvent());
        const group = createComputedGroupStateSync(createGroupSnapshot());
        const entries = [
            ...computeClientStateSyncEntries(client, 'server-1').map(({ entry }) => entry),
            ...computeGroupStateSyncEntries(group, 'server-1')
        ];
        const writes = entries.map((entry) => computeWsOutboxInsert({ entry, admissionNamespace: TRACK_INDEX_NAMESPACE, provenance: null }));
        await runInPSqlTransaction(database.sql, async (transaction) => {
            for (const write of writes) {
                await writeAppOutboxInsert(transaction, write);
            }
        });
        expect([...database.rows.values()].map((row) => row.ri_resource)).toEqual(
            entries.map((entry) => entry.resource)
        );
        expect(database.beginCalls).toBe(1);
        expect(database.nestedBeginCalls).toBe(0);
    });

    it('computes mandatory client WS_OUTBOX data without clocks, randomness, or routes', async () => {
        const event = createClientEvent();
        const computed: ComputedClientStateSync = {
            traceId: 'trace-direct-resource-outbox',
            commandId: 'client-command-1',
            aggregateRef: {
                applicationId: event.applicationId,
                workspaceId: event.workspaceId,
                principalId: event.principalId
            },
            acceptedCausalRevision: event.snapshotVersion,
            audience: {
                kind: 'principal',
                applicationId: event.applicationId,
                workspaceId: event.workspaceId,
                resourceId: event.principalId
            },
            createdAtEpochMs: CREATED_AT_EPOCH_MS,
            expireAtEpochMs: EXPIRE_AT_EPOCH_MS,
            effects: [
                {
                    effectKind: 'principal-state',
                    payloadKind: 'event',
                    payload: event
                }
            ]
        };

        const [{ entry }] = computeClientStateSyncEntries(computed, 'server-1');

        expect(entry.typeId).toBe(EnqueuedType.WS_OUTBOX);
        const message = decodePersistedALMessage(entry.resource);
        expect(message).toMatchObject({
            id: {
                msgId: expect.stringContaining('client-command-1'),
                ts: CREATED_AT_EPOCH_MS
            },
            route: entry.key,
            targets: {
                mode: 'broadcast',
                scope: 'principal',
                principalRef: {
                    applicationId: event.applicationId,
                    workspaceId: event.workspaceId,
                    principalId: event.principalId
                }
            },
            ordering: { epoch: 0, seq: event.snapshotVersion },
            payload: { typeId: 'client-state.event' }
        });
        const database = createResourceInboxDatabase();
        const write = computeWsOutboxInsert({ entry, admissionNamespace: TRACK_INDEX_NAMESPACE, provenance: null });
        await runInPSqlTransaction(database.sql, async (transaction) => {
            await writeAppOutboxInsert(transaction, write);
        });
        expect(database.rows.get(toRowKey(entry))?.ri_resource).toBe(entry.resource);
        expect(database.nestedBeginCalls).toBe(0);
    });

    it('writes final WS_OUTBOX entries and rejects an identical persistence collision', async () => {
        const database = createResourceInboxDatabase();
        const computed = createComputedGroupStateSync(createGroupSnapshot());

        const entries = computeGroupStateSyncEntries(computed, 'server-1');
        const writes = entries.map(computeAppOutboxInsert);
        expect(writes.every((write) => !('conflict' in write))).toBe(true);
        await runInPSqlTransaction(database.sql, async (transaction) => {
            for (const write of writes) {
                await writeAppOutboxInsert(transaction, write);
            }
        });

        expect(database.beginCalls).toBe(1);
        expect(database.nestedBeginCalls).toBe(0);
        expect(database.rows.size).toBe(entries.length);
        expect(
            [...database.rows.values()].every((row) => row.ri_type_id === EnqueuedType.WS_OUTBOX)
        ).toBe(true);

        await expect(
            runInPSqlTransaction(database.sql, async (transaction) => {
                for (const write of writes) {
                    await writeAppOutboxInsert(transaction, write);
                }
            })
        ).rejects.toMatchObject({ code: 'resource-inbox-invariant-corruption' });
        expect(database.rows.size).toBe(entries.length);

        const firstEntry = entries[0];
        assert.ok(firstEntry);
        await expect(
            runInPSqlTransaction(database.sql, async (transaction) => {
                await createPSqlResourceInboxRepository(transaction, () => new Date(CREATED_AT_EPOCH_MS)).entries.writeIfAbsentOrMatch({
                    ...firstEntry,
                    resource: JSON.stringify({ corrupt: true })
                });
            })
        ).rejects.toMatchObject({
            code: 'resource-inbox-invariant-corruption'
        });
        expect(database.rows.get(toRowKey(firstEntry))?.ri_resource).toBe(firstEntry.resource);
    });

    it('computes deterministic logical websocket work without a live local route', () => {
        const snapshot = createGroupSnapshot();
        const computed = createComputedGroupStateSync(snapshot);

        const first = computeGroupStateSyncEntries(computed, 'server-1');
        const replay = computeGroupStateSyncEntries(computed, 'server-1');

        expect(first).toEqual(replay);
        expect(first.length).toBeGreaterThanOrEqual(2);
        expect(first.every((entry) => entry.typeId === EnqueuedType.WS_OUTBOX)).toBe(true);
        expect(first.every((entry) => entry.audit.createdBy === 'server-1')).toBe(true);
        expect(
            first.every((entry) =>
                entry.audit.createdTs.equals(
                    Temporal.Instant.fromEpochMilliseconds(CREATED_AT_EPOCH_MS)
                        .toZonedDateTimeISO('UTC')
                        .toPlainDateTime()
                )
            )
        ).toBe(true);
        expect(
            first.every((entry) => entry.audit.expiryTs.equals(Temporal.Instant.fromEpochMilliseconds(EXPIRE_AT_EPOCH_MS)))
        ).toBe(true);

        const messages = first.map((entry) => decodePersistedALMessage(entry.resource));
        for (const message of messages) {
            expect(decodeJsonWireText(message.payload.resource, 'Group sync test payload')).toMatchObject({ revision: 'group=4;presence=3' });
        }
        expect([...new Set(messages.map((message) => message.payload.typeId))]).toEqual([
            'group-state.snapshot',
            'group-directory.snapshot'
        ]);
        for (const message of messages) {
            const targets = message.targets;
            if (
                targets === undefined || targets.mode !== 'broadcast' || targets.scope !== 'room' ||
                targets.groupRef === undefined || message.constraints === undefined
            ) {
                throw new TypeError('Group sync message requires room broadcast targets and constraints');
            }
            expect(targets.groupRef.applicationId).toBe('app-1');
            expect(message.ordering).toBeUndefined();
            expect(message.constraints.expiresAtMs).toBe(EXPIRE_AT_EPOCH_MS);
        }
    });

    it('computes immutable APP_OUTBOX topology work from accepted causal data', async () => {
        const groupSnapshot = createGroupSnapshot();
        const computed: ComputedRtcTopologyOutbox = {
            traceId: 'trace-direct-resource-outbox',
            commandId: 'group-command-1',
            aggregateRef: groupSnapshot.group,
            acceptedCausalRevision: groupSnapshot.causalRevision,
            groupSnapshot,
            effectKind: 'rtc-topology-recompute',
            payloadKind: 'group-revision',
            origin: 'automatic',
            senderId: 'server-1',
            resourceId: 'group-command-1:rtc-topology-recompute:group-revision:group=4;presence=3',
            requestOptions: toCanonicalGroupTopologyConfigPatch({}),
            publish: true,
            createdAtEpochMs: CREATED_AT_EPOCH_MS,
            expireAtEpochMs: EXPIRE_AT_EPOCH_MS
        };

        const first = computeRtcTopologyOutboxInsert(computed).entry;
        const replay = computeRtcTopologyOutboxInsert(computed).entry;

        expect(first).toEqual(replay);
        expect(first.typeId).toBe(EnqueuedType.APP_OUTBOX);
        const message = decodePersistedALMessage(first.resource);
        const envelope = decodeJsonWireText(message.payload.resource, 'Outbox test envelope');
        expect(envelope).toMatchObject({
            senderId: expect.any(String),
            data: {
                kind: 'group-revision',
                sourceGroupStateCausalRevision: groupSnapshot.causalRevision,
                groupRef: toCanonicalGroupRef(groupSnapshot.group),
                requestedAtEpochMs: CREATED_AT_EPOCH_MS
            }
        });
        expect(message.id.msgId).toContain('group-command-1');
        const database = createResourceInboxDatabase();
        const outboxWrite = computeAppOutboxInsert(first);
        await runInPSqlTransaction(database.sql, async (transaction) => {
            await writeAppOutboxInsert(transaction, outboxWrite);
        });
        expect(database.rows.get(toRowKey(first))?.ri_resource).toBe(first.resource);
        expect(database.nestedBeginCalls).toBe(0);
    });

    it('includes canonical RTC topology payload kind in deterministic identity', () => {
        const computed = createComputedRtcTopologyOutbox();

        const entry = computeRtcTopologyOutboxInsert(computed).entry;
        const message = decodePersistedALMessage(entry.resource);

        expect(message.id.msgId).toContain(':rtc-topology-recompute:group-revision:group=4;presence=3');
        expect(message.route).toEqual(entry.key);
    });

    it('writes RTC topology work computed before transaction entry', async () => {
        const computed = createComputedRtcTopologyOutbox();
        const database = createResourceInboxDatabase();
        const entry = computeRtcTopologyOutboxInsert(computed).entry;
        const outboxWrite = computeAppOutboxInsert(entry);

        await runInPSqlTransaction(database.sql, async (transaction) => {
            await writeAppOutboxInsert(transaction, outboxWrite);
        });

        expect(database.rows.get(toRowKey(entry))?.ri_resource).toBe(entry.resource);
        expect(database.nestedBeginCalls).toBe(0);
    });

    it('resolves logical websocket recipients only while consuming committed work', async () => {
        const producer = await createGroupDeltaProducer();
        await producer.worker.processReservedEntry(producer.message, producer.entry);
        const entry = await readCommittedGroupDelta(producer);
        const proofReader = new WsOutboxProvenanceReader({ repository: producer.repository, nowMs: Date.now, readPrincipalSessionIds: async () => [] });
        const outbox = new InMemoryQueueBox();
        const socket = createSocket();
        const resolveBroadcastRecipients = vi.fn(() => [
            {
                peerId: 'alice',
                connectionId: 'session-alice'
            }
        ]);
        const engine = new InboxOutboxEngine();
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: outbox,
            socket: socket,
            name: 'server-1',
            targetResolver: { requiresFrozenAudience: () => false, resolveBroadcastRecipients },
            readProducerProvenance: (message, row) => proofReader.readProducerProvenance(message, row),
            readAuthenticatedConnectionScope: () => ({ scope: producer.ref, expiresAtEpochMs: producer.now + 60_000 }),
            queueEngine: engine
        });
        onTestFinished(() => service.dispose());

        expect(socket.sent).toEqual([]);

        await outbox.enqueue(entry);
        const wake = vi.fn(() => {
            throw new Error('wake failed');
        });
        expect(wake).toThrow('wake failed');
        expect(await outbox.getItem(entry.key)).toBeDefined();
        expect(socket.sent).toEqual([]);

        await drainEngine(engine);
        await expect.poll(async () => {
            const status = (await outbox.getItem(entry.key))?.status;
            return status === EntityStatus.NEW || status === EntityStatus.RESERVED;
        }).toBe(false);

        expect(socket.sent).toEqual(['session-alice']);
    });

    it('treats no current websocket recipient as a post-commit delivery outcome', async () => {
        const producer = await createGroupDeltaProducer();
        await producer.worker.processReservedEntry(producer.message, producer.entry);
        const entry = await readCommittedGroupDelta(producer);
        const proofReader = new WsOutboxProvenanceReader({ repository: producer.repository, nowMs: Date.now, readPrincipalSessionIds: async () => [] });
        const outbox = new InMemoryQueueBox();
        const socket = createSocket();
        socket.connections.clear();
        const resolveBroadcastRecipients = vi.fn(() => []);
        const deliveryOutcomes: WsOutboxDeliveryOutcome[] = [];
        const engine = new InboxOutboxEngine();
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: outbox,
            socket: socket,
            name: 'server-1',
            targetResolver: { requiresFrozenAudience: () => false, resolveBroadcastRecipients },
            outboundDeliveryOutcome: (outcome) => deliveryOutcomes.push(outcome),
            readProducerProvenance: (message, row) => proofReader.readProducerProvenance(message, row),
            readAuthenticatedConnectionScope: () => ({ scope: producer.ref, expiresAtEpochMs: producer.now + 60_000 }),
            queueEngine: engine
        });
        onTestFinished(() => service.dispose());
        await outbox.enqueue(entry);
        await drainEngine(engine);
        await expect.poll(async () => {
            const status = (await outbox.getItem(entry.key))?.status;
            return status === EntityStatus.NEW || status === EntityStatus.RESERVED;
        }).toBe(false);
        expect(socket.sent).toEqual([]);
        expect(deliveryOutcomes).toEqual([
            {
                status: 'no-current-recipient',
                messageId: decodePersistedALMessage(entry.resource).id.msgId
            }
        ]);
    });

    it('reports a coalesced head another writer inserted after its read, and leaves that head as it is', async () => {
        const database = createResourceInboxDatabase();
        const computed = createCoalescedTopologyWork(null, CREATED_AT_EPOCH_MS);
        const first = computed.entryWrite.entry;
        await runInPSqlTransaction(database.sql, async (transaction) => {
            await writeAppOutboxInsert(transaction, computeAppOutboxInsert(first));
        });

        await expect(
            runInPSqlTransaction(
                database.sql,
                async (transaction) => await writeCoalescedAppOutboxWork(transaction, computed)
            )
        ).resolves.toBe('head-present');
        expect(database.rows.get(toRowKey(first))?.ri_resource).toBe(first.resource);
    });

    it('fences coalescing and inserts a deterministic successor instead of overwriting reserved work', async () => {
        const database = createResourceInboxDatabase();
        const firstWork = createCoalescedTopologyWork(null, CREATED_AT_EPOCH_MS);
        const first = firstWork.entryWrite.entry;
        const nextWork = createCoalescedTopologyWork(first, CREATED_AT_EPOCH_MS + 1);
        const next = nextWork.entryWrite.entry;
        const thirdWork = createCoalescedTopologyWork(next, CREATED_AT_EPOCH_MS + 2);
        const third = thirdWork.entryWrite.entry;
        const successor = thirdWork.successorWrite.entry;
        await runInPSqlTransaction(database.sql, async (transaction) => {
            await createPSqlResourceInboxRepository(transaction, () => new Date(CREATED_AT_EPOCH_MS)).entries.writeIfAbsentOrMatch(first);
        });
        await runInPSqlTransaction(
            database.sql,
            async (transaction) => await writeCoalescedAppOutboxWork(transaction, nextWork)
        );
        expect(database.rows.get(toRowKey(first))?.ri_resource).toBe(next.resource);

        database.reserve(next);
        await runInPSqlTransaction(
            database.sql,
            async (transaction) => await writeCoalescedAppOutboxWork(transaction, thirdWork)
        );

        expect(database.rows.get(toRowKey(next))?.ri_resource).toBe(next.resource);
        expect(database.rows.get(toRowKey(next))?.ri_status).toBe(EntityStatus.RESERVED);
        expect(database.rows.get(toRowKey(successor))?.ri_resource).toBe(successor.resource);
        expect(database.nestedBeginCalls).toBe(0);
    });
});

function createComputedGroupStateSync(snapshot: GroupSnapshot): ComputedGroupStateSync {
    return {
        traceId: 'trace-direct-resource-outbox',
        commandId: 'group-command-1',
        aggregateRef: snapshot.group,
        acceptedCausalRevision: snapshot.causalRevision,
        audience: {
            kind: 'group',
            applicationId: snapshot.group.applicationId,
            workspaceId: snapshot.group.workspaceId,
            resourceId: snapshot.group.groupId
        },
        createdAtEpochMs: CREATED_AT_EPOCH_MS,
        expireAtEpochMs: EXPIRE_AT_EPOCH_MS,
        effects: [
            {
                effectKind: 'member-state',
                payloadKind: 'snapshot',
                payload: snapshot
            },
            {
                effectKind: 'scope-directory',
                payloadKind: 'snapshot',
                payload: snapshot
            }
        ]
    };
}

function createComputedClientEventStateSync(event: ClientEvent): ComputedClientStateSync {
    return {
        traceId: 'trace-direct-resource-outbox',
        commandId: 'client-command-1',
        aggregateRef: {
            applicationId: event.applicationId,
            workspaceId: event.workspaceId,
            principalId: event.principalId
        },
        acceptedCausalRevision: event.snapshotVersion,
        audience: {
            kind: 'principal',
            applicationId: event.applicationId,
            workspaceId: event.workspaceId,
            resourceId: event.principalId
        },
        createdAtEpochMs: CREATED_AT_EPOCH_MS,
        expireAtEpochMs: EXPIRE_AT_EPOCH_MS,
        effects: [
            {
                effectKind: 'principal-state',
                payloadKind: 'event',
                payload: event
            }
        ]
    };
}

function createComputedClientSnapshotStateSync(snapshot: ClientSnapshot): ComputedClientStateSync {
    return {
        traceId: 'trace-direct-resource-outbox',
        commandId: 'client-command-1',
        aggregateRef: {
            applicationId: snapshot.principal.applicationId,
            workspaceId: snapshot.principal.workspaceId,
            principalId: snapshot.principal.principalId
        },
        acceptedCausalRevision: snapshot.stateRevision,
        audience: {
            kind: 'principal',
            applicationId: snapshot.principal.applicationId,
            workspaceId: snapshot.principal.workspaceId,
            resourceId: snapshot.principal.principalId
        },
        createdAtEpochMs: CREATED_AT_EPOCH_MS,
        expireAtEpochMs: EXPIRE_AT_EPOCH_MS,
        effects: [
            {
                effectKind: 'principal-state',
                payloadKind: 'snapshot',
                payload: snapshot
            }
        ]
    };
}

function createComputedGroupEventStateSync(): ComputedGroupStateSync {
    const envelope = createDeltaEnvelopeFixture({ audienceSessionIds: [] });
    const event = envelope.event;
    return {
        traceId: 'trace-direct-resource-outbox',
        commandId: 'group-command-1',
        aggregateRef: {
            applicationId: event.applicationId,
            workspaceId: event.workspaceId,
            groupId: event.groupId
        },
        acceptedCausalRevision: event.causalRevision,
        audience: {
            kind: 'group',
            applicationId: event.applicationId,
            workspaceId: event.workspaceId,
            resourceId: event.groupId
        },
        createdAtEpochMs: CREATED_AT_EPOCH_MS,
        expireAtEpochMs: EXPIRE_AT_EPOCH_MS,
        effects: [
            {
                effectKind: 'member-state',
                payloadKind: 'delta-envelope',
                payload: envelope
            }
        ]
    };
}

function createComputedRtcTopologyOutbox(): ComputedRtcTopologyOutbox {
    const groupSnapshot = createGroupSnapshot();
    return {
        traceId: 'trace-direct-resource-outbox',
        commandId: 'group-command-1',
        aggregateRef: groupSnapshot.group,
        acceptedCausalRevision: groupSnapshot.causalRevision,
        groupSnapshot,
        effectKind: 'rtc-topology-recompute',
        payloadKind: 'group-revision',
        origin: 'automatic',
        senderId: 'server-1',
        resourceId: 'group-command-1:rtc-topology-recompute:group-revision:group=4;presence=3',
        requestOptions: toCanonicalGroupTopologyConfigPatch({}),
        publish: true,
        createdAtEpochMs: CREATED_AT_EPOCH_MS,
        expireAtEpochMs: EXPIRE_AT_EPOCH_MS
    };
}

function createCoalescedTopologyWork(
    previousEntry: ResourceEntry | null,
    requestedAtEpochMs: number
): ComputedCoalescedAppOutboxWork {
    const groupSnapshot = createGroupSnapshot();
    const topologyWork = computeCoalescedRtcTopologyGroupRevisionWork({
        traceId: 'trace-direct-resource-outbox',
        aggregateRef: groupSnapshot.group,
        groupSnapshot,
        requestedAtEpochMs,
        expireAtEpochMs: EXPIRE_AT_EPOCH_MS,
        timing: {
            window: { debounceMs: 0, maxWaitMs: 0 },
            replanNotBeforeEpochMs: null,
            expectedMembersArrived: false,
            sessionDrainStarted: false
        },
        senderId: 'server-1',
        origin: 'automatic',
        previousEntry
    });
    return topologyWork;
}

function createSocket(): RecordingJsonWebSocketServer {
    const socket = new RecordingJsonWebSocketServer();
    attachTestWebSocket(
        socket,
        socket.createConnectionContext(
            { id: 'session-alice', socket: createOpenTestWebSocket(), generationId: 'generation-alice', observedAtEpochMs: CREATED_AT_EPOCH_MS }
        )
    );
    return socket;
}

class RecordingJsonWebSocketServer extends JsonWebSocketServer {
    readonly sent: string[] = [];

    override sendEncoded(
        connectionId: string,
        _encoded: EncodedJsonWebSocketMessage
    ): void {
        this.sent.push(connectionId);
    }
}

function createGroupSnapshot(): GroupSnapshot {
    const audit = createAuditStamp();
    return {
        causalRevision: { groupRevision: 4, presenceRevision: 3 },
        group: createTestGroup({
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            groupId: 'room-1',
            displayName: 'Room 1',
            activeMemberCount: 1,
            ownerPrincipalId: 'alice',
            snapshotVersion: 4,
            metadataVersion: 4,
            rosterVersion: 4,
            presenceVersion: 3,
            created: audit,
            updated: audit
        }),
        members: [
            {
                applicationId: 'app-1',
                workspaceId: 'workspace-1',
                groupId: 'room-1',
                principalId: 'alice',
                role: 'owner',
                status: 'active',
                joined: audit,
                updated: audit,
                invitedByPrincipalId: null,
                invitationExpiresAtEpochMs: null,
                left: null,
                removed: null,
                banned: null
            }
        ],
        activeSessions: [createGroupPresenceSession()],
        memberCount: 1,
        onlineMemberCount: 1,
        publicationGrants: []
    };
}

function createGroupPresenceSession(): GroupPresenceSession {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId: 'room-1',
        principalId: 'alice',
        sessionId: 'session-alice',
        generationId: 'generation-alice',
        connectionGenerationId: 'ws-generation-alice',
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: 1,
        status: 'active',
        disconnectedAtEpochMs: null,
        disconnectReason: null,
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: 1,
        expiresAtEpochMs: EXPIRE_AT_EPOCH_MS
    };
}

function createClientSnapshot(): ClientSnapshot {
    const audit = createAuditStamp();
    return {
        stateRevision: 5,
        principal: {
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            principalId: 'alice',
            username: 'alice',
            displayName: 'Alice',
            avatarUrl: null,
            authProvider: null,
            externalSubjectId: null,
            status: 'active',
            disabled: null,
            deleted: null,
            roles: [],
            metadata: {},
            snapshotVersion: 5,
            profileVersion: 5,
            presenceVersion: 1,
            created: audit,
            updated: audit,
            lastSeenAtEpochMs: null
        },
        instances: [],
        activeSessions: [],
        isOnline: false,
        activeSessionCount: 0,
        lastSeenAtEpochMs: null
    };
}

function createAuditStamp(): AuditStamp {
    return {
        atEpochMs: 1,
        actor: { kind: 'service', serviceId: 'test' },
        reason: null,
        traceId: null,
        requestId: null
    };
}

function createClientEvent(): ClientEvent {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        principalId: 'alice',
        eventId: 'client-event-1',
        eventType: 'principal-updated',
        snapshotVersion: 5,
        clientInstanceId: null,
        sessionId: null,
        occurredAtEpochMs: CREATED_AT_EPOCH_MS,
        actor: { kind: 'service', serviceId: 'test' },
        reason: null,
        traceId: null,
        requestId: 'client-command-1',
        payload: {}
    };
}

function assertUntrustedClientStateSync(computed: object): void {
    Reflect.apply(computeClientStateSyncEntries, undefined, [computed, 'server-1']);
}

function assertUntrustedGroupStateSync(computed: object): void {
    Reflect.apply(computeGroupStateSyncEntries, undefined, [computed, 'server-1']);
}

interface ResourceInboxTestDatabase {
    readonly sql: PSqlSql;
    readonly rows: Map<string, ResourceInboxRow>;
    readonly beginCalls: number;
    readonly nestedBeginCalls: number;
    reserve(entry: ResourceEntry): void;
}

function createResourceInboxDatabase(): ResourceInboxTestDatabase {
    let rows = new Map<string, ResourceInboxRow>();
    let beginCalls = 0;
    let nestedBeginCalls = 0;
    function rootSql(values: readonly PSqlParameter[]): object;
    function rootSql<Result>(
        _strings: TemplateStringsArray,
        ..._values: readonly PSqlParameter[]
    ): Promise<Result>;
    function rootSql(
        stringsOrValues: TemplateStringsArray | readonly PSqlParameter[]
    ): object | Promise<never> {
        if (!('raw' in stringsOrValues)) {
            return { values: stringsOrValues };
        }
        throw new Error('Resource inbox SQL must use the received transaction');
    }
    const sql = Object.assign(rootSql, {
        begin: async <T>(write: (transaction: PSqlSql) => Promise<T>): Promise<T> => {
            beginCalls += 1;
            const pending = new Map([...rows].map(([key, row]) => [key, { ...row }]));
            const transaction = createResourceInboxTransaction(pending, () => {
                nestedBeginCalls += 1;
            });
            const result = await write(transaction);
            rows = pending;
            return result;
        }
    });

    return {
        sql,
        get rows() {
            return rows;
        },
        get beginCalls() {
            return beginCalls;
        },
        get nestedBeginCalls() {
            return nestedBeginCalls;
        },
        reserve(entry: ResourceEntry) {
            const row = rows.get(toRowKey(entry));
            if (!row) {
                throw new Error('Cannot reserve missing test row');
            }
            row.ri_status = EntityStatus.RESERVED;
            row.start_ts = row.created_ts;
            row.ri_attempts = 1n;
        }
    };
}

function createResourceInboxTransaction(
    rows: Map<string, ResourceInboxRow>,
    onNestedBegin: () => void
): PSqlSql {
    function transaction(values: readonly PSqlParameter[]): object;
    function transaction<Result extends PSqlRows>(
        strings: TemplateStringsArray,
        ...values: readonly PSqlParameter[]
    ): Promise<Result>;
    function transaction<Result extends PSqlRows>(
        stringsOrValues: TemplateStringsArray | readonly PSqlParameter[],
        ...values: readonly PSqlParameter[]
    ): object | Promise<Result> {
        if (!('raw' in stringsOrValues)) {
            return { values: stringsOrValues };
        }
        const query = stringsOrValues
            .join('?')
            .replace(/\s+/gu, ' ')
            .trim()
            .toLowerCase();
        const result = executeResourceInboxQuery(rows, query, values);
        return Promise.resolve(result) as Promise<Result>;
    }
    return Object.assign(transaction, {
        begin: async <T>(_write: (sql: PSqlSql) => Promise<T>): Promise<T> => {
            onNestedBegin();
            throw new Error('Nested resource inbox transaction');
        }
    });
}

function executeResourceInboxQuery(
    rows: Map<string, ResourceInboxRow>,
    query: string,
    values: readonly PSqlParameter[]
): PSqlRows {
    if (isAppOutboxSidecarInsert(query)) {
        const outbox = insertResourceInboxTestRows(rows, readInsertRowsParameter(values[0]))
            .map((row) => ({ ...row, store_namespace: null, store_key: null }));
        const indexed = (values[1] as readonly { readonly namespace: string; readonly key: string; }[])
            .map(({ namespace, key }) => ({
                ri_resource_id: null,
                ri_topic_id: null,
                fk_ext_bank_id: null,
                store_namespace: namespace,
                store_key: key
            }));
        return [...outbox, ...indexed];
    }
    if (query.startsWith('insert into resource_inbox') && query.includes('jsonb_to_recordset')) {
        return insertResourceInboxTestRows(rows, readInsertRowsParameter(values[0]));
    }
    if (query.startsWith('insert into resource_inbox')) {
        return insertResourceInboxTestRows(rows, [toPositionalInsertRow(values)]);
    }
    if (query.startsWith('select ri_row_id')) {
        return readResourceInboxTestRow(rows, values);
    }
    if (query.startsWith('update resource_inbox')) {
        return updateResourceInboxTestRow(rows, values);
    }
    throw new Error(`Unexpected resource inbox SQL: ${query}`);
}

function insertResourceInboxTestRows(
    rows: Map<string, ResourceInboxRow>,
    inserts: readonly ResourceInboxEntryInsertRow[]
): PSqlRows {
    const inserted: ResourceInboxRow[] = [];
    for (const insert of inserts) {
        const row = toTestRow(insert, BigInt(rows.size + 1));
        const key = toRowKey(row);
        if (!rows.has(key)) {
            rows.set(key, row);
            inserted.push(row);
        }
    }
    return inserted;
}

function readResourceInboxTestRow(
    rows: Map<string, ResourceInboxRow>,
    values: readonly PSqlParameter[]
): PSqlRows {
    const topicId = readStringParameter(values[0], 'topic id');
    const resourceId = readStringParameter(values[1], 'resource id');
    const contextId = readStringParameter(values[2], 'context id');
    const row = rows.get(`${contextId}::${topicId}::${resourceId}`);
    return row ? [{ ...row }] : [];
}

function updateResourceInboxTestRow(
    rows: Map<string, ResourceInboxRow>,
    values: readonly PSqlParameter[]
): PSqlRows {
    const resource = readStringParameter(values[0], 'resource');
    const status = readStringParameter(values[1], 'status');
    const nextTimestamp = values[2];
    const expiresAt = readStringParameter(values[3], 'expires at');
    const topicId = readStringParameter(values[4], 'topic id');
    const resourceId = readStringParameter(values[5], 'resource id');
    const contextId = readStringParameter(values[6], 'context id');
    const typeId = readStringParameter(values[7], 'type id');
    const expectedStatus = readStringParameter(values[8], 'expected status');
    const expectedResource = readStringParameter(values[9], 'expected resource');
    const expectedGeneration = readNumberParameter(values[10], 'expected generation');
    const attempts = readBigIntParameter(values[11], 'attempts');
    const row = rows.get(`${contextId}::${topicId}::${resourceId}`);
    if (
        !row ||
        row.ri_type_id !== typeId ||
        row.ri_status !== expectedStatus ||
        row.ri_resource !== expectedResource ||
        readCoalescedGeneration(row.ri_resource) !== expectedGeneration ||
        row.ri_attempts !== attempts
    ) {
        return [];
    }
    row.ri_resource = resource;
    row.ri_status = status;
    row.next_ts = nextTimestamp === null ? null : withoutZone(String(nextTimestamp));
    row.expire_ts = withoutZone(expiresAt);
    return [{ ...row }];
}

/** The outbox insert passes its rows as one recordset parameter. */
function readInsertRowsParameter(value: PSqlParameter): readonly ResourceInboxEntryInsertRow[] {
    if (!Array.isArray(value)) {
        throw new TypeError('Expected the outbox insert rows SQL parameter to be an array');
    }
    return value as readonly ResourceInboxEntryInsertRow[];
}

/** The repository's single-row insert passes its columns as positional parameters. */
function toPositionalInsertRow(values: readonly PSqlParameter[]): ResourceInboxEntryInsertRow {
    const toTimestamp = (value: PSqlParameter) => (value === null ? null : String(value));
    return {
        resourceId: readStringParameter(values[0], 'resource id'),
        topicId: readStringParameter(values[1], 'topic id'),
        resource: readStringParameter(values[2], 'resource'),
        typeId: readStringParameter(values[3], 'type id'),
        status: readStringParameter(values[4], 'status'),
        contextId: readStringParameter(values[5], 'context id'),
        systemDate: readStringParameter(values[6], 'system date'),
        createdBy: readStringParameter(values[7], 'created by'),
        createdAt: String(values[8]),
        expiresAt: String(values[9]),
        startedAt: toTimestamp(values[10]),
        finishedAt: toTimestamp(values[11]),
        nextAt: toTimestamp(values[12]),
        attempts: Number(readBigIntParameter(values[13], 'attempts'))
    };
}

function toTestRow(insert: ResourceInboxEntryInsertRow, rowId: bigint): ResourceInboxRow {
    return {
        ri_row_id: rowId,
        ri_resource_id: insert.resourceId,
        ri_topic_id: insert.topicId,
        ri_resource: insert.resource,
        ri_type_id: insert.typeId,
        ri_status: insert.status,
        fk_ext_bank_id: insert.contextId,
        system_date: insert.systemDate,
        created_by: insert.createdBy,
        created_ts: withoutZone(insert.createdAt),
        expire_ts: withoutZone(insert.expiresAt),
        start_ts: insert.startedAt === null ? null : withoutZone(insert.startedAt),
        end_ts: insert.finishedAt === null ? null : withoutZone(insert.finishedAt),
        next_ts: insert.nextAt === null ? null : withoutZone(insert.nextAt),
        ri_attempts: BigInt(insert.attempts)
    };
}

function readStringParameter(value: PSqlParameter, label: string): string {
    if (typeof value !== 'string') {
        throw new TypeError(`Expected ${label} SQL parameter to be a string`);
    }
    return value;
}

function readNumberParameter(value: PSqlParameter, label: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new TypeError(`Expected ${label} SQL parameter to be a finite number`);
    }
    return value;
}

function readBigIntParameter(value: PSqlParameter, label: string): bigint {
    if (typeof value === 'bigint') {
        return value;
    }
    if (typeof value === 'number' && Number.isSafeInteger(value)) {
        return BigInt(value);
    }
    throw new TypeError(`Expected ${label} SQL parameter to be an integer`);
}

function withoutZone(value: string): string {
    return value.replace(/Z$/u, '');
}

function readCoalescedGeneration(resource: string): number {
    const message = decodePersistedALMessage(resource);
    const envelope = decodeJsonWireText(message.payload.resource, 'Coalesced SQL guard envelope');
    const metadata = isJsonWireObject(envelope) && isJsonWireObject(envelope.data)
        ? envelope.data.__rallarCoalescedWork
        : undefined;
    if (!isJsonWireObject(metadata) || typeof metadata.generation !== 'number') {
        throw new TypeError('Coalesced SQL guard requires a generation');
    }
    return metadata.generation;
}

function isJsonWireObject(value: JsonWireValue | undefined): value is JsonWireObject {
    return value !== undefined && value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toRowKey(value: ResourceEntry | ResourceInboxRow): string {
    if ('key' in value) {
        return `${value.key.contextId}::${value.key.topicId}::${value.key.resourceId}`;
    }
    return `${value.fk_ext_bank_id}::${value.ri_topic_id}::${value.ri_resource_id}`;
}
