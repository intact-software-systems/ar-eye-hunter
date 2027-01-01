import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import {
    hashRoomInvitationSecret,
    isRoomGuestAccess,
    type RoomGuestAccess
} from '@shared/api/room-guests/invitation.ts';
import { isTemporaryRoomAdmission } from '@shared/api/room-guests/temporary-room.ts';
import {
    RALLAR_CRDT_ROOM_TOPIC_ID,
    RALLAR_CRDT_UPDATE_TYPE_ID,
    type RallarCrdtDocumentRef
} from '@shared/crdt/mod.ts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import {
    ApiV1RtcTopologyProofApi,
    requestJson,
    type ProofSession
} from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import {
    CLUSTER_PROOF_TIMEOUT_MS,
    ClusterProofSocket,
    writeClusterProofSocketTarget
} from '../cluster-proof-socket.mts';

export const PROOF_SCOPE = { applicationId: 'grumpy-town', workspaceId: 'room-retirement' } as const;
export const PROOF_DOCUMENT_TYPE = 'shared-drawing';

const PROOF_API = new ApiV1RtcTopologyProofApi({
    alice: { username: 'alice', password: 'secret' },
    bob: { username: 'bob', password: 'secret' },
    admin: { username: 'admin', password: 'admin' }
});
const SCOPE_PATH = `/api/state/apps/${PROOF_SCOPE.applicationId}/workspaces/${PROOF_SCOPE.workspaceId}`;

/** A player in a room, on a socket that sends what the player draws. */
export interface ConnectedPlayer {
    readonly session: ProofSession;
    readonly socket: PlayerSocket;
}

export interface PlayedRoom {
    readonly roomRef: GroupRef;
    readonly players: readonly [ConnectedPlayer, ConnectedPlayer];
}

export class PlayerSocket extends ClusterProofSocket {
    static async open(session: ProofSession): Promise<PlayerSocket> {
        const target = await writeClusterProofSocketTarget({ api: PROOF_API, session, scope: PROOF_SCOPE });
        return await new PlayerSocket(target, {
            label: `room-retirement ${session.label}`,
            closeReason: 'room-retirement-player-left',
            timeoutMs: CLUSTER_PROOF_TIMEOUT_MS,
            now: () => Date.now()
        }).start();
    }
}

/** One guest makes a temporary room as the games do, and a second one enters it by its invitation. */
export async function openGuestRoom(baseUrl: string): Promise<PlayedRoom> {
    const invitationSecret = toSecret();
    const created = await requestJson(baseUrl, toMutationPath(`${SCOPE_PATH}/temporary-rooms`), {
        method: 'POST',
        body: {
            guestSecret: toSecret(),
            invitationVerifier: await hashRoomInvitationSecret(invitationSecret),
            capacity: 2
        }
    });
    assert.ok(isTemporaryRoomAdmission(created));
    const roomRef = created.room;
    const arrived = await requestJson(baseUrl, toMutationPath(`${toRoomPath(roomRef)}/guests`), {
        method: 'POST',
        body: { invitationSecret, guestSecret: toSecret() }
    });
    assert.ok(isRoomGuestAccess(arrived));
    return {
        roomRef,
        players: [
            await enterRoom(roomRef, toGuestSession(baseUrl, created.access, 'guest-host')),
            await enterRoom(roomRef, toGuestSession(baseUrl, arrived, 'guest-friend'))
        ]
    };
}

/** A temporary room of two signed-in players: guests do not edit shared documents, so these two do. */
export async function openMemberRoom(baseUrl: string): Promise<PlayedRoom> {
    const roomRef = { ...PROOF_SCOPE, groupId: 'drawing-room' };
    const [alice, bob] = [await signIn(baseUrl, 'alice'), await signIn(baseUrl, 'bob')];
    await requestJson(baseUrl, toMutationPath(`${SCOPE_PATH}/groups`), {
        method: 'POST',
        session: alice,
        body: {
            groupId: roomRef.groupId,
            displayName: 'Drawing room',
            kind: 'room',
            joinMode: 'open',
            createdByPrincipalId: alice.clientId,
            retention: { mode: 'temporary', reconnectGraceMs: 1_000 }
        },
        expectedStatus: 201
    });
    await requestJson(baseUrl, toMutationPath(`${toRoomPath(roomRef)}/join`), {
        method: 'POST',
        session: bob,
        body: {}
    });
    return { roomRef, players: [await enterRoom(roomRef, alice), await enterRoom(roomRef, bob)] };
}

async function signIn(baseUrl: string, principal: 'alice' | 'bob'): Promise<ProofSession> {
    return await PROOF_API.login({ principal, label: principal, apiBaseUrl: baseUrl, wsBaseUrl: toWsBaseUrl(baseUrl) });
}

/** Only a sign-in reads the principal, and a guest never signs in. */
function toGuestSession(baseUrl: string, access: RoomGuestAccess, label: string): ProofSession {
    return {
        label,
        principal: 'alice',
        clientId: access.clientId,
        sessionId: access.sessionId,
        accessToken: access.accessToken,
        apiBaseUrl: baseUrl,
        wsBaseUrl: toWsBaseUrl(baseUrl)
    };
}

function toWsBaseUrl(baseUrl: string): string {
    return baseUrl.replace(/^http/u, 'ws');
}

function toRoomPath(roomRef: GroupRef): string {
    return `${SCOPE_PATH}/groups/${roomRef.groupId}`;
}

function toSecret(): string {
    return randomBytes(32).toString('hex');
}

function toMutationPath(path: string): string {
    return toApiMutationRequestPath(path, crypto.randomUUID());
}

async function enterRoom(roomRef: GroupRef, session: ProofSession): Promise<ConnectedPlayer> {
    const socket = await PlayerSocket.open(session);
    await requestJson(session.apiBaseUrl, toMutationPath(`${toRoomPath(roomRef)}/sessions/${session.sessionId}`), {
        method: 'PUT',
        session,
        body: {
            principalId: session.clientId,
            generationId: `presence-${session.label}`,
            connectionGenerationId: await readConnectionGeneration(session),
            publicationKey: null
        }
    });
    return { session, socket };
}

/** The server stores the player's connection after it opened the socket, and answers 403 until then. */
async function readConnectionGeneration(session: ProofSession): Promise<string> {
    const deadlineEpochMs = Date.now() + CLUSTER_PROOF_TIMEOUT_MS;
    while (Date.now() < deadlineEpochMs) {
        const response = await fetch(`${session.apiBaseUrl}${SCOPE_PATH}/clients/${session.clientId}`, {
            headers: { authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId }
        });
        const generationId = response.ok ? (await response.json()).activeSessions[0]?.generationId : undefined;
        if (typeof generationId === 'string') {
            return generationId;
        }
        await delay(100);
    }
    throw new Error(`The connection of ${session.label} was not stored`);
}

export function toRoomDocument(roomRef: GroupRef, documentId: string): RallarCrdtDocumentRef {
    return { ...PROOF_SCOPE, scope: 'room', documentType: PROOF_DOCUMENT_TYPE, documentId, roomRef };
}

/** Sends one edit of a room's document as the browser does, and returns the id of its message. */
export function sendDocumentEdit(player: ConnectedPlayer, document: RallarCrdtDocumentRef, text: string): string {
    const { session, socket } = player;
    const groupRef = document.roomRef;
    assert.ok(groupRef);
    const updateId = `edit-${crypto.randomUUID()}`;
    const message: ALMessage = {
        id: {
            v: 4,
            msgId: updateId,
            ts: 0,
            senderId: session.sessionId,
            sessionId: session.sessionId,
            traceId: updateId
        },
        route: { topicId: RALLAR_CRDT_ROOM_TOPIC_ID, resourceId: updateId, contextId: groupRef.groupId },
        targets: { mode: 'broadcast', scope: 'room', groupRef },
        delivery: { reliability: 'best-effort', ack: 'none' },
        payload: {
            typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
            contentType: 'application/json',
            resource: JSON.stringify({
                protocolVersion: 1,
                document,
                updateId,
                replicaId: `replica-${session.label}`,
                actorId: session.clientId,
                sessionId: session.sessionId,
                lamport: 1,
                parents: [],
                schemaVersion: 1,
                operationVersion: 1,
                createdAtEpochMs: Date.now(),
                payload: {
                    kind: 'batch',
                    operations: [{ kind: 'register.set', path: ['title'], policy: 'lww', value: text }]
                }
            })
        }
    };
    socket.send(message);
    return updateId;
}
