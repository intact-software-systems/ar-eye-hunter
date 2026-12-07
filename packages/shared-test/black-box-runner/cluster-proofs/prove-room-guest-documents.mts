import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { newALBroadcastMessage, newALEventRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { hashRoomInvitationSecret, isRoomGuestAccess, type RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { isTemporaryRoomAdmission } from '@shared/api/room-guests/temporary-room.ts';
import {
    createRallarCrdtDocument,
    RALLAR_CRDT_APPEND_RESPONSE_TYPE_ID,
    RALLAR_CRDT_PROTOCOL_VERSION,
    RALLAR_CRDT_ROOM_TOPIC_ID,
    RALLAR_CRDT_UPDATE_TYPE_ID,
    type RallarCrdtDocumentRef,
    type RallarCrdtJsonValue
} from '@shared/crdt/mod.ts';
import { roomGuestDocumentId } from '@shared/crdt/room-guest-document.ts';
import { API_CREATE_WS_PATH, toApiWsUrl } from '@shared/websocket/to-api-ws-url.ts';

import { requestJson, requireRecord, type ProofJsonObject } from '../topology-replay/api-v1-rtc-topology-proof-api.mts';
import { ClusterProofSocket, waitForProofCondition } from './cluster-proof-socket.mts';

function credentialHeaders(access: RoomGuestAccess): Readonly<Record<string, string>> {
    return { authorization: 'Bearer ' + access.accessToken, 'x-client-id': access.clientId };
}

class RoomDocumentProofSocket extends ClusterProofSocket {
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
}

async function activatePresence({ origin, scope, groupPath, access, previousGeneration }: RoomPresenceAdmission): Promise<string> {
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
            generationId: crypto.randomUUID(), connectionGenerationId: current.generationId,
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
}

async function waitForRoomDocuments({
    origin, groupPath, access, generation, expectedGenerations
}: RoomDocumentObservation): Promise<void> {
    // The presence receipt commits the session row. The room exposes its generation only after the summary catches up.
    await waitForProofCondition(async () => {
        const snapshot = await requestJson(origin, groupPath, { method: 'GET', headers: credentialHeaders(access) });
        const group = requireRecord(snapshot.group, 'room document scope');
        const metadata = requireRecord(group.metadata, 'room document metadata');
        assert.ok(Array.isArray(snapshot.activeSessions));
        const sessions = snapshot.activeSessions.map(session => requireRecord(session, 'room document presence'));
        return metadata.roomDocumentGeneration === generation && Object.entries(expectedGenerations)
            .every(([sessionId, generation]) => sessions.some(session =>
                session.sessionId === sessionId && session.connectionGenerationId === generation
            ));
    }, `room document generation ${generation} and the admitted connections on the guest API`);
}

export interface RoomDocumentProofEndpoints {
    readonly applicationId: string;
    readonly ownerOrigin: string;
    readonly guestOrigin: string;
    readonly replacementOrigin: string;
}

export async function proveRoomGuestDocuments({
    applicationId, ownerOrigin, guestOrigin, replacementOrigin
}: RoomDocumentProofEndpoints): Promise<void> {
    const scope = '/api/state/apps/' + applicationId + '/workspaces/' + crypto.randomUUID();
    const invitationSecret = randomBytes(32).toString('hex');
    const { room, access: owner } = await createTemporaryRoom({ origin: ownerOrigin, scope, invitationSecret });
    const path = scope + '/groups/' + room.groupId;
    const guest = await requestJson(guestOrigin, toApiMutationRequestPath(path + '/guests', crypto.randomUUID()), {
        method: 'POST',
        body: { invitationSecret, guestSecret: randomBytes(32).toString('hex') }
    });
    assert.ok(isRoomGuestAccess(guest));
    const ownerSocket = await RoomDocumentProofSocket.open(ownerOrigin, room, owner);
    try {
        const guestSocket = await RoomDocumentProofSocket.open(guestOrigin, room, guest);
        try {
            const [ownerGeneration, guestGeneration] = await Promise.all([
                activatePresence({ origin: ownerOrigin, scope, groupPath: path, access: owner }),
                activatePresence({ origin: guestOrigin, scope, groupPath: path, access: guest })
            ]);
            await bindRoomDocuments({ origin: ownerOrigin, path, access: owner, generation: 1 });
            await waitForRoomDocuments({
                origin: guestOrigin, groupPath: path, access: guest, generation: 1,
                expectedGenerations: { [owner.sessionId]: ownerGeneration, [guest.sessionId]: guestGeneration }
            });
            const catchUp = async (document: RallarCrdtDocumentRef, expectedStatus = 200) =>
                await requestJson(guestOrigin, '/api/crdt/catch-up', {
                    method: 'POST', headers: credentialHeaders(guest), expectedStatus,
                    body: { protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION, document, includeSnapshot: false }
                });
            const guestNotes = roomDocument(room, 1, guest.clientId);
            const ownerNotes = roomDocument(room, 1, owner.clientId);
            const published = roomDocument(room, 1);
            assert.deepEqual(readCommittedRecords(await catchUp(guestNotes)), []);
            await catchUp({ ...published, documentType: 'unconfigured-register' }, 403);
            const contributionId = await appendRoomDocument({
                socket: guestSocket, access: guest, document: guestNotes, value: 'participant entry', expectedSequence: 1
            });
            await ownerSocket.waitForFrame(frame => carriesRoomUpdate(frame, contributionId));

            // Keep all other fields equal to a permitted append. Test the authority from durable history,
            // whether the forbidden input was discarded before enqueue or rejected by the append worker.
            sendRoomDocument({ socket: guestSocket, access: guest, document: ownerNotes, value: 'forged contribution' });
            sendRoomDocument({ socket: guestSocket, access: guest, document: published, value: 'forged publication' });
            await appendRoomDocument({
                socket: guestSocket, access: guest, document: guestNotes, value: 'second participant entry', expectedSequence: 2
            });
            await appendRoomDocument({
                socket: ownerSocket, access: owner, document: ownerNotes, value: 'owner entry', expectedSequence: 1
            });
            const publicationId = await appendRoomDocument({
                socket: ownerSocket, access: owner, document: published, value: 'published entry', expectedSequence: 1
            });
            await guestSocket.waitForFrame(frame => carriesRoomUpdate(frame, publicationId));
            const guestRecords = readCommittedRecords(await catchUp(guestNotes));
            assert.deepEqual(guestRecords, [
                { sequence: 1, principalId: guest.clientId, sessionId: guest.sessionId, value: 'participant entry' },
                { sequence: 2, principalId: guest.clientId, sessionId: guest.sessionId, value: 'second participant entry' }
            ]);
            for (const [document, value] of [[ownerNotes, 'owner entry'], [published, 'published entry']] as const) {
                assert.deepEqual(readCommittedRecords(await catchUp(document)), [
                    { sequence: 1, principalId: owner.clientId, sessionId: owner.sessionId, value }
                ]);
            }

            await proveOtherRoomDenied({ origin: ownerOrigin, scope, catchUp });
            const nextPublished = roomDocument(room, 2);
            await catchUp(nextPublished, 403);
            await bindRoomDocuments({ origin: ownerOrigin, path, access: owner, generation: 2 });
            await catchUp(published, 403);
            await catchUp(guestNotes, 403);
            assert.deepEqual(readCommittedRecords(await catchUp(nextPublished)), []);

            const replacement = await RoomDocumentProofSocket.open(replacementOrigin, room, guest);
            try {
                const replacementGeneration = await activatePresence({
                    origin: replacementOrigin, scope, groupPath: path, access: guest, previousGeneration: guestGeneration
                });
                await waitForRoomDocuments({
                    origin: guestOrigin, groupPath: path, access: guest, generation: 2,
                    expectedGenerations: { [owner.sessionId]: ownerGeneration, [guest.sessionId]: replacementGeneration }
                });
                const observationsBeforePublish = guestSocket.frames.length;
                const updateId = await appendRoomDocument({
                    socket: ownerSocket, access: owner, document: nextPublished, value: 'next publication', expectedSequence: 1
                });
                await replacement.waitForFrame(frame => carriesRoomUpdate(frame, updateId));
                assert.ok(!guestSocket.frames.slice(observationsBeforePublish).some(frame => carriesRoomUpdate(frame, updateId)),
                    'The previous connection received a document update after its guest reconnected');
            }
            finally {
                replacement.close();
            }
        }
        finally {
            guestSocket.close();
        }
    }
    finally {
        ownerSocket.close();
    }
}

interface TemporaryRoomFixture {
    readonly origin: string;
    readonly scope: string;
    readonly invitationSecret: string;
}

async function createTemporaryRoom({ origin, scope, invitationSecret }: TemporaryRoomFixture) {
    const admission = await requestJson(origin, toApiMutationRequestPath(scope + '/temporary-rooms', crypto.randomUUID()), {
        method: 'POST',
        body: { capacity: 2, guestSecret: randomBytes(32).toString('hex'),
            invitationVerifier: await hashRoomInvitationSecret(invitationSecret) }
    });
    assert.ok(isTemporaryRoomAdmission(admission));
    return admission;
}

interface OtherRoomProof {
    readonly origin: string;
    readonly scope: string;
    readonly catchUp: (document: RallarCrdtDocumentRef, expectedStatus: number) => Promise<ProofJsonObject>;
}

async function proveOtherRoomDenied({ origin, scope, catchUp }: OtherRoomProof): Promise<void> {
    const other = await createTemporaryRoom({ origin, scope, invitationSecret: randomBytes(32).toString('hex') });
    const path = scope + '/groups/' + other.room.groupId;
    const socket = await RoomDocumentProofSocket.open(origin, other.room, other.access);
    try {
        const connectionGeneration = await activatePresence({ origin, scope, groupPath: path, access: other.access });
        await bindRoomDocuments({ origin, path, access: other.access, generation: 1 });
        await waitForRoomDocuments({
            origin, groupPath: path, access: other.access, generation: 1,
            expectedGenerations: { [other.access.sessionId]: connectionGeneration }
        });
        const document = roomDocument(other.room, 1);
        await appendRoomDocument({ socket, access: other.access, document, value: 'separate room publication', expectedSequence: 1 });
        await catchUp(document, 403);
    }
    finally {
        socket.close();
    }
}

interface RoomDocumentBinding {
    readonly origin: string;
    readonly path: string;
    readonly access: RoomGuestAccess;
    readonly generation: number;
}

async function bindRoomDocuments({ origin, path, access, generation }: RoomDocumentBinding): Promise<void> {
    await requestJson(origin, toApiMutationRequestPath(path, crypto.randomUUID()), {
        method: 'PUT', headers: credentialHeaders(access), body: { metadata: { roomDocumentGeneration: generation } }
    });
}

export const ROOM_GUEST_DOCUMENT_TYPES = { owner: 'published-register', contributor: 'participant-register' };

function roomDocument(room: GroupRef, generation: number, principalId?: string): RallarCrdtDocumentRef {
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

function readCommittedRecords(response: ProofJsonObject): readonly CommittedRegisterEntry[] {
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

function carriesRoomUpdate(frame: ALMessage, updateId: string): boolean {
    return frame.payload.typeId === RALLAR_CRDT_UPDATE_TYPE_ID && JSON.parse(frame.payload.resource).updateId === updateId;
}

interface RoomDocumentUpdate {
    readonly socket: RoomDocumentProofSocket;
    readonly access: RoomGuestAccess;
    readonly document: RallarCrdtDocumentRef;
    readonly value: RallarCrdtJsonValue;
}

interface RoomDocumentAppend extends RoomDocumentUpdate {
    readonly expectedSequence: number;
}

function sendRoomDocument({ socket, access, document, value }: RoomDocumentUpdate): string {
    const room = document.roomRef;
    assert.ok(room, 'Document append targets a scoped room');
    const engine = createRallarCrdtDocument({ ref: document, replicaId: crypto.randomUUID() });
    const update = engine.createLocalUpdate({
        kind: 'batch',
        operations: [{ kind: 'register.set', path: ['entry'], policy: 'lww', value }]
    });
    socket.send(newALBroadcastMessage({
        createdAtEpochMs: Date.now(), senderId: access.sessionId, scope: 'room',
        route: newALEventRoute(RALLAR_CRDT_ROOM_TOPIC_ID, room.groupId, update.updateId),
        typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
        resource: update,
        options: { groupRef: room, ttlMs: 15_000, reliability: 'at-least-once', ack: 'none' }
    }));
    return update.updateId;
}

async function appendRoomDocument(append: RoomDocumentAppend): Promise<string> {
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

if (import.meta.main) {
    const [applicationId, ownerOrigin, guestOrigin, replacementOrigin] = process.argv.slice(2);
    assert.ok(applicationId && ownerOrigin && guestOrigin && replacementOrigin, 'Pass the application ID and three API origins.');
    await proveRoomGuestDocuments({ applicationId, ownerOrigin, guestOrigin, replacementOrigin });
    console.log('Room guest document proof passed.');
}
