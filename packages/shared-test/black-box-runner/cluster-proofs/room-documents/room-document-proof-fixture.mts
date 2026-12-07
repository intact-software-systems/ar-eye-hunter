import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { newALBroadcastMessage, newALEventRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { hashRoomInvitationSecret, type RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { isTemporaryRoomAdmission } from '@shared/api/room-guests/temporary-room.ts';
import {
    createRallarCrdtDocument,
    RALLAR_CRDT_APPEND_RESPONSE_TYPE_ID,
    RALLAR_CRDT_ROOM_TOPIC_ID,
    RALLAR_CRDT_UPDATE_TYPE_ID,
    type RallarCrdtDocumentRef,
    type RallarCrdtJsonValue
} from '@shared/crdt/mod.ts';
import { roomGuestDocumentId } from '@shared/crdt/room-guest-document.ts';
import { API_CREATE_WS_PATH, toApiWsUrl } from '@shared/websocket/to-api-ws-url.ts';

import { requestJson, requireRecord, type ProofJsonObject } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import { ClusterProofSocket, waitForProofCondition } from '../cluster-proof-socket.mts';

export function credentialHeaders(access: RoomGuestAccess): Readonly<Record<string, string>> {
    return { authorization: 'Bearer ' + access.accessToken, 'x-client-id': access.clientId };
}

export class RoomDocumentProofSocket extends ClusterProofSocket {
    prepareUpdate({ access, document, value, expectedDirectorEpoch }: Omit<RoomDocumentUpdate, 'socket'>): PreparedRoomDocumentUpdate {
        const room = document.roomRef;
        assert.ok(room, 'Document append targets a scoped room');
        const engine = createRallarCrdtDocument({ ref: document, replicaId: crypto.randomUUID() });
        const update = engine.createLocalUpdate({
            kind: 'batch',
            operations: [{ kind: 'register.set', path: ['entry'], policy: 'lww', value }]
        }, { expectedDirectorEpoch });
        const frame = newALBroadcastMessage({
            createdAtEpochMs: Date.now(), senderId: access.sessionId, scope: 'room',
            route: newALEventRoute(RALLAR_CRDT_ROOM_TOPIC_ID, room.groupId, update.updateId),
            typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
            resource: update,
            options: { groupRef: room, ttlMs: 15_000, reliability: 'at-least-once', ack: 'none' }
        });
        return { frame, updateId: update.updateId };
    }

    static async open(origin: string, room: GroupRef, access: RoomGuestAccess): Promise<RoomDocumentProofSocket> {
        const ticket = await requestJson(origin, toApiMutationRequestPath('/api/auth/ws-ticket', crypto.randomUUID()), {
            method: 'POST',
            headers: credentialHeaders(access)
        });
        assert.ok(typeof ticket.ticket === 'string');
        assert.equal(ticket.sessionId, access.sessionId);
        const socket = new RoomDocumentProofSocket(new WebSocket(toApiWsUrl({
            wsBaseUrl: origin.replace(/^http/, 'ws'),
            createWsPath: API_CREATE_WS_PATH,
            sessionId: access.sessionId,
            ticket: ticket.ticket,
            scope: { applicationId: room.applicationId, workspaceId: room.workspaceId ?? 'default' }
        })), { frame: 'room document append result', failure: 'room document socket failed', closeReason: 'room document proof finished' });
        await socket.waitForOpen();
        return socket;
    }
}

interface RoomPresenceAdmission {
    readonly origin: string;
    readonly scope: string;
    readonly groupPath: string;
    readonly access: RoomGuestAccess;
    readonly previousGeneration?: string;
    readonly presenceGeneration?: string;
}

export async function activatePresence({ origin, scope, groupPath, access, previousGeneration, presenceGeneration = crypto.randomUUID() }: RoomPresenceAdmission): Promise<string> {
    const client = await requestJson(origin, scope + '/clients/' + access.clientId, {
        method: 'GET', headers: credentialHeaders(access)
    });
    assert.ok(Array.isArray(client.activeSessions));
    const current = client.activeSessions.map(session => requireRecord(session, 'client connection'))
        .find(session => session.sessionId === access.sessionId && session.generationId !== previousGeneration);
    assert.ok(typeof current?.generationId === 'string', 'The guest room presence names its canonical socket generation');
    await requestJson(origin, toApiMutationRequestPath(groupPath + '/sessions/' + access.sessionId, crypto.randomUUID()), {
        method: 'PUT',
        headers: credentialHeaders(access),
        body: {
            generationId: presenceGeneration, connectionGenerationId: current.generationId,
            publicationKey: null, principalId: access.clientId
        }
    });
    return current.generationId;
}

interface RoomDocumentObservation {
    readonly origin: string;
    readonly groupPath: string;
    readonly access: RoomGuestAccess;
    readonly generation: number;
    readonly expectedGenerations: Readonly<Record<string, string>>;
    readonly expectedPresenceGenerations?: Readonly<Record<string, string>>;
}

export async function waitForRoomDocuments({
    origin, groupPath, access, generation, expectedGenerations, expectedPresenceGenerations = {}
}: RoomDocumentObservation): Promise<void> {
    // The presence receipt commits the session row. The room exposes its generation only after the summary catches up.
    await waitForProofCondition(async () => {
        const snapshot = await requestJson(origin, groupPath, { method: 'GET', headers: credentialHeaders(access) });
        const group = requireRecord(snapshot.group, 'room document scope');
        const metadata = requireRecord(group.metadata, 'room document metadata');
        assert.ok(Array.isArray(snapshot.activeSessions));
        const sessions = snapshot.activeSessions.map(session => requireRecord(session, 'room document presence'));
        return (metadata.roomDocumentGeneration ?? 0) === generation && Object.entries(expectedGenerations)
            .every(([sessionId, generation]) => sessions.some(session =>
                session.sessionId === sessionId && session.connectionGenerationId === generation &&
                (expectedPresenceGenerations[sessionId] === undefined || session.generationId === expectedPresenceGenerations[sessionId])
            ));
    }, `room document generation ${generation} and the admitted connections on the guest API`);
}

export interface RoomDocumentProofEndpoints {
    readonly applicationId: string;
    readonly ownerOrigin: string;
    readonly guestOrigin: string;
    readonly replacementOrigin: string;
}

interface TemporaryRoomFixture {
    readonly origin: string;
    readonly scope: string;
    readonly invitationSecret: string;
    readonly capacity?: number;
}

export async function createTemporaryRoom({ origin, scope, invitationSecret, capacity = 2 }: TemporaryRoomFixture) {
    const admission = await requestJson(origin, toApiMutationRequestPath(scope + '/temporary-rooms', crypto.randomUUID()), {
        method: 'POST',
        body: { capacity, guestSecret: randomBytes(32).toString('hex'),
            invitationVerifier: await hashRoomInvitationSecret(invitationSecret) }
    });
    assert.ok(isTemporaryRoomAdmission(admission));
    return admission;
}

export const ROOM_GUEST_DOCUMENT_TYPES = { owner: 'published-register', contributor: 'participant-register', director: 'director-register' };

export function roomDocument(room: GroupRef, generation: number, principalId?: string): RallarCrdtDocumentRef {
    return {
        applicationId: room.applicationId, workspaceId: room.workspaceId, scope: 'room', roomRef: room,
        documentType: principalId === undefined ? ROOM_GUEST_DOCUMENT_TYPES.owner : ROOM_GUEST_DOCUMENT_TYPES.contributor,
        documentId: roomGuestDocumentId(generation, principalId)
    };
}

interface CommittedRegisterEntry {
    readonly sequence: number;
    readonly principalId: string;
    readonly sessionId: string;
    readonly value: string;
}

export function readCommittedRecords(response: ProofJsonObject): readonly CommittedRegisterEntry[] {
    const page = requireRecord(requireRecord(response.result, 'accepted document history').page, 'committed page');
    assert.equal(page.hasMore, false);
    assert.ok(Array.isArray(page.records));
    return page.records.map(row => {
        const record = requireRecord(row, 'committed document record');
        const append = requireRecord(record.append, 'append authority');
        const payload = requireRecord(requireRecord(record.update, 'document update').payload, 'operation batch');
        assert.ok(Array.isArray(payload.operations));
        const operation = requireRecord(payload.operations[0], 'accepted register update');
        assert.equal(operation.kind, 'register.set');
        assert.deepEqual(operation.path, ['entry']);
        assert.ok(typeof append.appendSequence === 'number' && Number.isSafeInteger(append.appendSequence));
        assert.ok(typeof append.principalId === 'string' && typeof append.sessionId === 'string');
        assert.ok(typeof operation.value === 'string');
        return { sequence: append.appendSequence, principalId: append.principalId, sessionId: append.sessionId, value: operation.value };
    });
}

export function carriesRoomUpdate(frame: ALMessage, updateId: string): boolean {
    return frame.payload.typeId === RALLAR_CRDT_UPDATE_TYPE_ID && JSON.parse(frame.payload.resource).updateId === updateId;
}

interface RoomDocumentUpdate {
    readonly socket: RoomDocumentProofSocket;
    readonly access: RoomGuestAccess;
    readonly document: RallarCrdtDocumentRef;
    readonly value: RallarCrdtJsonValue;
    readonly expectedDirectorEpoch?: number;
}

interface RoomDocumentAppend extends RoomDocumentUpdate {
    readonly expectedSequence: number;
}

export function sendRoomDocument(input: RoomDocumentUpdate): string {
    const message = input.socket.prepareUpdate(input);
    input.socket.send(message.frame);
    return message.updateId;
}

interface PreparedRoomDocumentUpdate {
    readonly frame: ALMessage;
    readonly updateId: string;
}


export async function appendRoomDocument(append: RoomDocumentAppend): Promise<string> {
    const updateId = sendRoomDocument(append);
    const frame = await append.socket.waitForFrame((inbound) => {
        if (inbound.payload.typeId !== RALLAR_CRDT_APPEND_RESPONSE_TYPE_ID) return false;
        return JSON.parse(inbound.payload.resource).requestId === updateId;
    });
    const response = requireRecord(JSON.parse(frame.payload.resource), 'append response');
    assert.ok(Array.isArray(response.results));
    const result = requireRecord(response.results[0], 'append outcome');
    assert.equal(result.status, 'accepted', typeof result.reason === 'string' ? result.reason : undefined);
    assert.equal(requireRecord(result.append, 'append evidence').appendSequence, append.expectedSequence);
    return updateId;
}
