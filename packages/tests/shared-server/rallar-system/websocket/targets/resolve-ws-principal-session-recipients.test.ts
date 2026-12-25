import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import {
    describe,
    expect,
    it
} from 'vitest';

import { createWsServerTargetResolver } from '@shared-server/rallar-system/websocket/targets/create-ws-server-target-resolver.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ClientPrincipalRef, ClientSnapshot } from '@shared/api/client-types.ts';
import { RALLAR_CRDT_UPDATE_TYPE_ID } from '@shared/crdt/mod.ts';
import {
    ConnectionContext,
    JsonWebSocketServer,
    newALRoute,
    newALUnicastMessage
} from '@shared/mod.ts';

import { attachTestWebSocket } from '../../../../shared/websocket/attach-test-web-socket.ts';
import { createOpenTestWebSocket } from '../test-support/open-test-websocket.ts';

const PRINCIPAL_REF = { applicationId: 'app-1', workspaceId: 'workspace-a', principalId: 'alice' };

describe('principal broadcast recipients', () => {
    it.each(['applicationId', 'workspaceId', 'principalId'] as const)('rejects a principal lookup returning another %s', (field) => {
        const server = new JsonWebSocketServer();
        attachTestWebSocket(server, new ConnectionContext({ id: 'session-a', socket: createOpenTestWebSocket() }));
        const snapshot = createPrincipalSnapshot('workspace-a', 10_000);
        const resolver = createWsServerTargetResolver(server, {
            grantedTopics: new WsGrantedTopicSet(),
            now: () => 10_000,
            findClientSnapshotByRef: () => ({ ...snapshot, principal: { ...snapshot.principal, [field]: 'another' } })
        });

        expect(resolver.resolveBroadcastRecipients?.('principal', principalMessage())).toEqual([]);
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

        expect(resolver.resolveBroadcastRecipients?.('principal', principalMessage())).toEqual([
            { peerId: 'session-a', connectionId: 'session-a' }
        ]);
    });

    it('reaches every open session of the principal and not a session whose id is the principal\'s', () => {
        const { resolver } = principalResolver({
            openConnectionIds: ['alice', 'session-a', 'session-b']
        });

        expect(resolver.resolveBroadcastRecipients?.('principal', principalMessage())).toEqual([
            { peerId: 'session-a', connectionId: 'session-a' },
            { peerId: 'session-b', connectionId: 'session-b' }
        ]);
    });

    it('resolves a principal broadcast by its principalRef to every open session of that principal', () => {
        const seen: ClientPrincipalRef[] = [];
        const { resolver } = principalResolver({
            openConnectionIds: ['alice', 'session-a', 'stranger'],
            onRef: (ref) => seen.push(ref)
        });

        expect(resolver.resolveBroadcastRecipients?.('principal', principalMessage())).toEqual([
            { peerId: 'session-a', connectionId: 'session-a' }
        ]);
        expect(seen).toEqual([PRINCIPAL_REF]);
    });

    it('fails closed for a cold snapshot and uses only the current live snapshot', () => {
        let current = false;
        const { resolver } = principalResolver({
            openConnectionIds: ['session-a', 'session-b'],
            isCurrent: () => current
        });
        const message = principalMessage();

        expect(resolver.resolveBroadcastRecipients?.('principal', message)).toEqual([]);
        current = true;
        expect(resolver.resolveBroadcastRecipients?.('principal', message)).toEqual([
            { peerId: 'session-a', connectionId: 'session-a' },
            { peerId: 'session-b', connectionId: 'session-b' }
        ]);
    });
});

interface PrincipalResolverInput {
    readonly openConnectionIds: readonly string[];
    readonly onRef?: (ref: ClientPrincipalRef) => void;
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
            return createPrincipalSnapshot('workspace-a', now);
        },
        now: () => now
    });
    return { resolver };
}

function principalMessage(): ALMessage {
    return {
        ...newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'server-1',
            route: newALRoute('app.crdt', 'alice', 'message-1'),
            toPeerId: 'alice',
            typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
            resource: {}
        }),
        targets: { mode: 'broadcast', scope: 'principal', principalRef: PRINCIPAL_REF }
    };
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
