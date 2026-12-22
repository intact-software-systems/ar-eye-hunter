// SCRATCH (D1136 evidence): never for merge. Each test runs its scenario in the three compare modes of the scratch
// prototype in ws-queue-box-server-recipient-selection.ts and snapshots what every socket received.
import { describe, expect, it } from 'vitest';

import { SESSIONS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { computeClientStateSyncEntries } from '@shared-server/rallar-system/state-sync/state-sync-entry-computation.ts';
import { WsOutboxProvenanceReader } from '@shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ClientSnapshot } from '@shared/api/client-types.ts';
import type { AuditStamp, GroupPresenceSession } from '@shared/api/group-types.ts';
import type { StateSnapshotPage } from '@shared/api/state-snapshot-page.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { scratchConnectionCompare } from '@shared/services/ws-queue-box-server/ws-queue-box-server-recipient-selection.ts';

import { createGroupDeltaProducer, readCommittedGroupDelta } from '../group-state/presence/group-delta-producer-fixture.ts';
import { createScratchCluster, runInEachMode, toUnicastAuthority, type NamedConnection } from './scratch-d1136-cluster-fixture.ts';

const SCOPE: StateScope = { applicationId: 'app-1', workspaceId: 'workspace-1' };
const NOW = Date.now();
const G_OLD: NamedConnection = { generationId: 'generation-1-old', order: NOW - 2_000 };
const G_NEW: NamedConnection = { generationId: 'generation-1-new', order: NOW - 1_000 };
const G_OTHER: NamedConnection = { generationId: 'generation-2', order: NOW - 1_500 };

async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 60));
}

describe('SCRATCH D1136 compare at the send: off / equality / older-than', () => {
    it('PIN: a row naming G_new reaches a frozen process that holds the session\'s G_old socket', async () => {
        const observed = await runInEachMode(async () => {
            const cluster = await createScratchCluster({ scope: SCOPE, readAuthority: toUnicastAuthority(SCOPE) });
            const staleSocket = cluster.frozen.connect('session-1', G_OLD);
            const reconnectedSocket = cluster.surviving.connect('session-1', G_NEW);
            const otherSessionSocket = cluster.frozen.connect('session-2', G_OTHER);
            const row1 = toClientSnapshotRow({ sessionId: 'session-1', generationId: G_NEW.generationId }, NOW);
            const row2 = toClientSnapshotRow({ sessionId: 'session-2', generationId: G_OTHER.generationId }, NOW);
            cluster.nameTargets(row1, { 'session-1': G_NEW });
            cluster.nameTargets(row2, { 'session-2': G_OTHER });
            await cluster.deliver(row1, cluster.surviving, cluster.frozen);
            await cluster.deliver(row2, cluster.surviving, cluster.frozen);
            return {
                staleSocket_Gold: staleSocket.sent.map(toNamedGenerations),
                reconnectedSocket_Gnew: reconnectedSocket.sent.map(toNamedGenerations),
                otherSessionSocket: otherSessionSocket.sent.map(toNamedGenerations)
            };
        });
        expect(observed).toMatchInlineSnapshot(`
          {
            "equality": {
              "otherSessionSocket": [
                [
                  "session-2:generation-2",
                ],
              ],
              "reconnectedSocket_Gnew": [
                [
                  "session-1:generation-1-new",
                ],
              ],
              "staleSocket_Gold": [],
            },
            "off": {
              "otherSessionSocket": [
                [
                  "session-2:generation-2",
                ],
              ],
              "reconnectedSocket_Gnew": [
                [
                  "session-1:generation-1-new",
                ],
              ],
              "staleSocket_Gold": [
                [
                  "session-1:generation-1-new",
                ],
              ],
            },
            "older-than": {
              "otherSessionSocket": [
                [
                  "session-2:generation-2",
                ],
              ],
              "reconnectedSocket_Gnew": [
                [
                  "session-1:generation-1-new",
                ],
              ],
              "staleSocket_Gold": [],
            },
          }
        `);
    });

    it('CASE 4: same process, G1 socket open, G2 expected but not open; a row naming G2 arrives, then G2 opens', async () => {
        const observed = await runInEachMode(async () => {
            const cluster = await createScratchCluster({ scope: SCOPE, readAuthority: toUnicastAuthority(SCOPE) });
            const process = cluster.surviving;
            const g1Socket = process.connect('session-1', G_OLD);
            process.socketServer.expectedConnections.expect({
                id: 'session-1',
                generationId: G_NEW.generationId,
                expiresAtEpochMs: Date.now() + 60_000
            });
            const row = toClientSnapshotRow({ sessionId: 'session-1', generationId: G_NEW.generationId }, NOW);
            cluster.nameTargets(row, { 'session-1': G_NEW });
            const isAwaitingAtSend = process.socketServer.expectedConnections.isAwaiting('session-1');
            await cluster.deliver(row, process, undefined);
            await settle();
            const g1FramesBeforeG2Opens = g1Socket.sent.length;
            const rowStatusBeforeG2Opens = await cluster.readStatus(row);
            const g2Socket = process.connect('session-1', G_NEW, { open: false });
            g2Socket.open();
            await settle();
            await process.engine.runOnce();
            await settle();
            return {
                isAwaitingAtSend,
                g1FramesBeforeG2Opens,
                rowStatusBeforeG2Opens,
                g1FramesTotal: g1Socket.sent.length,
                g2FramesAfterOpen: g2Socket.sent.length,
                refused: [...scratchConnectionCompare.refused]
            };
        });
        expect(observed).toMatchInlineSnapshot(`
          {
            "equality": {
              "g1FramesBeforeG2Opens": 0,
              "g1FramesTotal": 0,
              "g2FramesAfterOpen": 0,
              "isAwaitingAtSend": false,
              "refused": [
                "session-1:row=generation-1-new:socket=generation-1-old",
              ],
              "rowStatusBeforeG2Opens": "COMPLETED",
            },
            "off": {
              "g1FramesBeforeG2Opens": 1,
              "g1FramesTotal": 1,
              "g2FramesAfterOpen": 0,
              "isAwaitingAtSend": false,
              "refused": [],
              "rowStatusBeforeG2Opens": "COMPLETED",
            },
            "older-than": {
              "g1FramesBeforeG2Opens": 0,
              "g1FramesTotal": 0,
              "g2FramesAfterOpen": 0,
              "isAwaitingAtSend": false,
              "refused": [
                "session-1:row=generation-1-new:socket=generation-1-old",
              ],
              "rowStatusBeforeG2Opens": "COMPLETED",
            },
          }
        `);
    });

    it('CASE 4 control: no G1 socket, G2 expected but not open; the row is held and sent when G2 opens', async () => {
        const observed = await runInEachMode(async () => {
            const cluster = await createScratchCluster({ scope: SCOPE, readAuthority: toUnicastAuthority(SCOPE) });
            const process = cluster.surviving;
            process.socketServer.expectedConnections.expect({
                id: 'session-1',
                generationId: G_NEW.generationId,
                expiresAtEpochMs: Date.now() + 60_000
            });
            const row = toClientSnapshotRow({ sessionId: 'session-1', generationId: G_NEW.generationId }, NOW);
            cluster.nameTargets(row, { 'session-1': G_NEW });
            const isAwaitingAtSend = process.socketServer.expectedConnections.isAwaiting('session-1');
            await cluster.deliver(row, process, undefined);
            await settle();
            const g2Socket = process.connect('session-1', G_NEW, { open: false });
            g2Socket.open();
            await settle();
            return { isAwaitingAtSend, g2FramesAfterOpen: g2Socket.sent.length };
        });
        expect(observed).toMatchInlineSnapshot(`
          {
            "equality": {
              "g2FramesAfterOpen": 1,
              "isAwaitingAtSend": true,
            },
            "off": {
              "g2FramesAfterOpen": 1,
              "isAwaitingAtSend": true,
            },
            "older-than": {
              "g2FramesAfterOpen": 1,
              "isAwaitingAtSend": true,
            },
          }
        `);
    });

    it('CASE 3: a real group-delta row whose audience comes from a presence row on connection G1, socket is G2', async () => {
        const observed = await runInEachMode(async () => {
            const producer = await createGroupDeltaProducer();
            await producer.worker.writeReservedEntry(producer.message, producer.entry);
            const row = await readCommittedGroupDelta(producer);
            const presence = (await producer.repository.findAllEntries(SESSIONS_NAMESPACE))
                .map((entry) => JSON.parse(entry.value) as GroupPresenceSession);
            const reader = new WsOutboxProvenanceReader({
                repository: producer.repository,
                nowMs: () => producer.now,
                readPrincipalSessionIds: async () => []
            });
            const cluster = await createScratchCluster({
                scope: producer.ref,
                readAuthority: async (message, entry) => await reader.readProducerProvenance(message, entry)
            });
            // What a group producer can record for the session: its presence row's connection (stand-in order).
            const presenceConnection = presence.map((session) => `${session.sessionId}:${session.connectionGenerationId}`);
            cluster.nameTargets(row, {
                'session-alice': { generationId: presence[0]!.connectionGenerationId!, order: G_OLD.order }
            });
            // The session reconnected: its only socket is a newer connection the presence row does not name yet.
            const socket = cluster.surviving.connect('session-alice', { generationId: 'ws-generation-alice-2', order: G_NEW.order });
            await cluster.deliver(row, cluster.surviving, cluster.frozen);
            await settle();
            return {
                presenceConnection,
                topic: decodePersistedALMessage(row.resource).route.topicId,
                targets: decodePersistedALMessage(row.resource).targets?.mode,
                newSocketFrames: socket.sent.length,
                rowStatus: await cluster.readStatus(row),
                refused: [...scratchConnectionCompare.refused]
            };
        });
        expect(observed).toMatchInlineSnapshot(`
          {
            "equality": {
              "newSocketFrames": 0,
              "presenceConnection": [
                "session-alice:ws-generation-alice",
              ],
              "refused": [
                "session-alice:row=ws-generation-alice:socket=ws-generation-alice-2",
              ],
              "rowStatus": "COMPLETED",
              "targets": "broadcast",
              "topic": "group-state.event",
            },
            "off": {
              "newSocketFrames": 1,
              "presenceConnection": [
                "session-alice:ws-generation-alice",
              ],
              "refused": [],
              "rowStatus": "COMPLETED",
              "targets": "broadcast",
              "topic": "group-state.event",
            },
            "older-than": {
              "newSocketFrames": 1,
              "presenceConnection": [
                "session-alice:ws-generation-alice",
              ],
              "refused": [],
              "rowStatus": "COMPLETED",
              "targets": "broadcast",
              "topic": "group-state.event",
            },
          }
        `);
    });
});

interface SessionGeneration {
    readonly sessionId: string;
    readonly generationId: string;
}

/** The connect's own `client-state.snapshot` row, unicast to the session it names, as the connect commits it. */
function toClientSnapshotRow(session: SessionGeneration, nowEpochMs: number, commandId?: string): ResourceEntry {
    const snapshot = createClientSnapshot(session, nowEpochMs);
    const [row] = computeClientStateSyncEntries({
        commandId: commandId ?? `connect-${session.sessionId}-${session.generationId}`,
        aggregateRef: snapshot.principal,
        acceptedCausalRevision: snapshot.stateRevision,
        audience: {
            kind: 'principal',
            applicationId: snapshot.principal.applicationId,
            workspaceId: snapshot.principal.workspaceId,
            resourceId: snapshot.principal.principalId
        },
        createdAtEpochMs: nowEpochMs,
        expireAtEpochMs: nowEpochMs + 60_000,
        traceId: 'trace-fenced-process-stale-socket',
        effects: [{ effectKind: 'principal-state', payloadKind: 'snapshot', payload: snapshot }]
    }, 'surviving-process');
    return row!.entry;
}

/** The session generations a written frame's client snapshot names; the row is one snapshot page. */
function toNamedGenerations(frame: string): readonly string[] {
    const page = JSON.parse(decodePersistedALMessage(frame).payload.resource) as StateSnapshotPage;
    const snapshot = JSON.parse(page.chunk) as ClientSnapshot;
    return snapshot.activeSessions.map((session) => `${session.sessionId}:${session.generationId}`);
}

function createClientSnapshot(session: SessionGeneration, nowEpochMs: number): ClientSnapshot {
    const audit: AuditStamp = { atEpochMs: nowEpochMs, actor: { kind: 'service', serviceId: 'test' }, reason: null, traceId: null, requestId: null };
    const principalId = `principal-of-${session.sessionId}`;
    return {
        stateRevision: 2,
        principal: {
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            principalId,
            username: principalId,
            displayName: principalId,
            avatarUrl: null,
            authProvider: null,
            externalSubjectId: null,
            status: 'active',
            disabled: null,
            deleted: null,
            roles: [],
            metadata: {},
            snapshotVersion: 2,
            profileVersion: 1,
            presenceVersion: 1,
            created: audit,
            updated: audit,
            lastSeenAtEpochMs: nowEpochMs
        },
        instances: [{
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            principalId,
            clientInstanceId: 'browser',
            platform: 'web',
            deviceLabel: null,
            appVersion: null,
            userAgent: null,
            capabilities: [],
            registered: audit,
            updated: audit,
            status: 'active',
            revoked: null
        }],
        activeSessions: [{
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            principalId,
            clientInstanceId: 'browser',
            sessionId: session.sessionId,
            generationId: session.generationId,
            generationVersion: 1,
            status: 'active',
            disconnectedAtEpochMs: null,
            disconnectReason: null,
            presenceState: 'online',
            transport: 'ws',
            connectionId: session.sessionId,
            authenticatedAtEpochMs: nowEpochMs,
            connectedAtEpochMs: nowEpochMs,
            lastHeartbeatAtEpochMs: nowEpochMs,
            expiresAtEpochMs: nowEpochMs + 60_000
        }],
        isOnline: true,
        activeSessionCount: 1,
        lastSeenAtEpochMs: nowEpochMs
    };
}
