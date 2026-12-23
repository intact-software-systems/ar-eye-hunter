import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import {
    describe,
    expect,
    it
} from 'vitest';

import { createWsServerTargetResolver } from '@shared-server/rallar-system/websocket/targets/create-ws-server-target-resolver.ts';
import type { RallarCrdtPrincipalSnapshotRef } from '@shared-server/rallar-system/websocket/targets/ws-server-target-resolution-options.ts';
import type { ClientSnapshot } from '@shared/api/client-types.ts';
import { RALLAR_CRDT_UPDATE_TYPE_ID } from '@shared/crdt/mod.ts';
import {
    ConnectionContext,
    JsonWebSocketServer,
    newALRoute,
    newALUnicastMessage
} from '@shared/mod.ts';

import { attachTestWebSocket } from '../../../../shared/websocket/attach-test-web-socket.ts';
import { createOpenTestWebSocket } from '../test-support/open-test-websocket.ts';

describe('CRDT principal post-commit routing', () => {
    it.each(['applicationId', 'workspaceId', 'principalId'] as const)('rejects a principal lookup returning another %s', (field) => {
        const server = new JsonWebSocketServer();
        attachTestWebSocket(server, new ConnectionContext({ id: 'session-a', socket: createOpenTestWebSocket() }));
        const snapshot = createPrincipalSnapshot('workspace-a', 10_000);
        const resolver = createWsServerTargetResolver(server, {
            grantedTopics: new WsGrantedTopicSet(),
            now: () => 10_000,
            findClientSnapshotByRef: () => ({ ...snapshot, principal: { ...snapshot.principal, [field]: 'another' } })
        });

        expect(resolver.resolvePeerRecipients?.('alice', principalMessage('workspace-a'))).toEqual([]);
    });

    it('finds a session\'s socket by its session id, whatever connection id its presence records', () => {
        const server = new JsonWebSocketServer();
        attachTestWebSocket(server, new ConnectionContext({ id: 'session-a', socket: createOpenTestWebSocket() }));
        const snapshot = createPrincipalSnapshot('workspace-a', 10_000);
        const resolver = createWsServerTargetResolver(server, {
            grantedTopics: new WsGrantedTopicSet(),
            now: () => 10_000,
            findClientSnapshotByRef: () => ({
                ...snapshot,
                activeSessions: snapshot.activeSessions.map((session) => ({
                    ...session,
                    connectionId: `${session.sessionId}-connection`
                }))
            })
        });

        expect(resolver.resolvePeerRecipients?.('alice', principalMessage('workspace-a'))).toEqual([
            { peerId: 'session-a', connectionId: 'session-a' }
        ]);
    });

    it('resolves a logical principal target to every active session', () => {
        const { resolver } = principalResolver({
            openConnectionIds: ['session-a', 'session-b'],
            workspaceId: 'workspace-a'
        });

        expect(resolver.resolvePeerRecipients?.('alice', principalMessage('workspace-a'))).toEqual([
            { peerId: 'session-a', connectionId: 'session-a' },
            { peerId: 'session-b', connectionId: 'session-b' }
        ]);
    });

    it('expands a logical principal before interpreting a colliding direct session ID', () => {
        const { resolver } = principalResolver({
            openConnectionIds: ['alice', 'session-a', 'session-b'],
            workspaceId: 'workspace-a'
        });

        expect(resolver.resolvePeerRecipients?.('alice', principalMessage('workspace-a'))).toEqual([
            { peerId: 'session-a', connectionId: 'session-a' },
            { peerId: 'session-b', connectionId: 'session-b' }
        ]);
    });

    it('resolves a principal broadcast by its principalRef to every open session of that principal', () => {
        const seen: RallarCrdtPrincipalSnapshotRef[] = [];
        const { resolver } = principalResolver({
            openConnectionIds: ['alice', 'session-a', 'stranger'],
            workspaceId: 'workspace-a',
            onRef: (ref) => seen.push(ref)
        });
        const principalRef = { applicationId: 'app-1', workspaceId: 'workspace-a', principalId: 'alice' };
        const message = {
            ...principalMessage('workspace-a'),
            targets: { mode: 'broadcast' as const, scope: 'principal' as const, principalRef }
        };

        expect(resolver.resolveBroadcastRecipients?.('principal', message)).toEqual([
            { peerId: 'session-a', connectionId: 'session-a' }
        ]);
        expect(seen).toEqual([principalRef]);
    });

    it('passes an absent workspace through the exact principal reference', () => {
        const seen: RallarCrdtPrincipalSnapshotRef[] = [];
        const { resolver } = principalResolver({
            openConnectionIds: ['session-a', 'session-b'],
            workspaceId: undefined,
            onRef: (ref) => seen.push(ref)
        });

        expect(resolver.resolvePeerRecipients?.('alice', principalMessage(undefined))).toHaveLength(2);
        expect(seen).toEqual([{
            applicationId: 'app-1',
            principalId: 'alice'
        }]);
    });

    it('fails closed for a cold snapshot and uses only the current live snapshot', () => {
        let current = false;
        const { resolver } = principalResolver({
            openConnectionIds: ['session-a', 'session-b'],
            workspaceId: 'workspace-a',
            isCurrent: () => current
        });
        const message = principalMessage('workspace-a');

        expect(resolver.resolvePeerRecipients?.('alice', message)).toEqual([]);
        current = true;
        expect(resolver.resolvePeerRecipients?.('alice', message)).toEqual([
            { peerId: 'session-a', connectionId: 'session-a' },
            { peerId: 'session-b', connectionId: 'session-b' }
        ]);
    });
});

interface PrincipalResolverInput {
    readonly openConnectionIds: readonly string[];
    readonly workspaceId: string | undefined;
    readonly onRef?: (ref: RallarCrdtPrincipalSnapshotRef) => void;
    readonly isCurrent?: () => boolean;
}

function principalResolver(input: PrincipalResolverInput) {
    const now = 10_000;
    const server = new JsonWebSocketServer();
    for (const connectionId of input.openConnectionIds) {
        attachTestWebSocket(server, new ConnectionContext({ id: connectionId, socket: createOpenTestWebSocket() }));
    }
    const resolver = createWsServerTargetResolver(server, {
        grantedTopics: new WsGrantedTopicSet(),
        findClientSnapshotByRef: (ref) => {
            input.onRef?.(ref);
            if (input.isCurrent && !input.isCurrent()) {
                return undefined;
            }
            return createPrincipalSnapshot(input.workspaceId ?? 'workspace-a', now);
        },
        now: () => now
    });
    return { resolver };
}

function principalMessage(workspaceId: string | undefined) {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'server-1',
            route: newALRoute('rallar.crdt', 'alice', 'message-1'),
            toPeerId: 'alice',
            typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
            resource: {
                document: {
                    applicationId: 'app-1',
                    ...(workspaceId === undefined ? {} : { workspaceId }),
                    scope: 'principal',
                    principalId: 'alice'
                }
            }
        }
    );
}

function createPrincipalSnapshot(workspaceId: string, nowEpochMs: number): ClientSnapshot {
    const audit = {
        atEpochMs: 1,
        actor: { kind: 'service' as const, serviceId: 'test' },
        reason: null,
        traceId: null,
        requestId: null
    };
    const session = (sessionId: string) => ({
        applicationId: 'app-1',
        workspaceId,
        principalId: 'alice',
        clientInstanceId: `${sessionId}-instance`,
        sessionId,
        generationId: `generation-${sessionId}`,
        generationVersion: 1,
        presenceState: 'online' as const,
        transport: 'ws' as const,
        connectionId: sessionId,
        authenticatedAtEpochMs: 1,
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: nowEpochMs,
        expiresAtEpochMs: nowEpochMs + 60_000,
        status: 'active' as const,
        disconnectedAtEpochMs: null,
        disconnectReason: null
    });
    return {
        stateRevision: 1,
        principal: {
            applicationId: 'app-1',
            workspaceId,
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
            snapshotVersion: 1,
            profileVersion: 1,
            presenceVersion: 1,
            created: audit,
            updated: audit,
            lastSeenAtEpochMs: nowEpochMs
        },
        instances: [],
        activeSessions: [session('session-a'), session('session-b')],
        isOnline: true,
        activeSessionCount: 2,
        lastSeenAtEpochMs: nowEpochMs
    };
}
