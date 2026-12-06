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
import { API_CREATE_WS_PATH, toApiWsUrl } from '@shared/websocket/to-api-ws-url.ts';

import { requestJson, requireRecord } from '../topology-replay/api-v1-rtc-topology-proof-api.mts';
import { ClusterProofSocket, waitForProofCondition } from './cluster-proof-socket.mts';

function credentialHeaders(access: RoomGuestAccess): Readonly<Record<string, string>> {
    return { authorization: 'Bearer ' + access.accessToken, 'x-client-id': access.clientId };
}

class DrawingProofSocket extends ClusterProofSocket {
    static async open(origin: string, room: GroupRef, access: RoomGuestAccess): Promise<DrawingProofSocket> {
        const ticket = await requestJson(origin, toApiMutationRequestPath('/api/auth/ws-ticket', crypto.randomUUID()), {
            method: 'POST',
            headers: credentialHeaders(access)
        });
        assert.ok(typeof ticket.ticket === 'string');
        assert.equal(ticket.sessionId, access.sessionId);
        const socket = new DrawingProofSocket(new WebSocket(toApiWsUrl({
            wsBaseUrl: origin.replace(/^http/, 'ws'),
            createWsPath: API_CREATE_WS_PATH,
            sessionId: access.sessionId,
            ticket: ticket.ticket,
            scope: { applicationId: room.applicationId, workspaceId: room.workspaceId ?? 'default' }
        })), { frame: 'drawing append result', failure: 'drawing socket failed', closeReason: 'drawing proof finished' });
        await socket.waitForOpen();
        return socket;
    }
}

interface DrawingPresenceAdmission {
    readonly origin: string;
    readonly scope: string;
    readonly groupPath: string;
    readonly access: RoomGuestAccess;
    readonly previousGeneration?: string;
}

async function activatePresence({ origin, scope, groupPath, access, previousGeneration }: DrawingPresenceAdmission): Promise<string> {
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

interface DrawingRoomObservation {
    readonly origin: string;
    readonly groupPath: string;
    readonly access: RoomGuestAccess;
    readonly attempt: number;
    readonly expectedGenerations: Readonly<Record<string, string>>;
}

async function waitForDrawingRoom({
    origin, groupPath, access, attempt, expectedGenerations
}: DrawingRoomObservation): Promise<void> {
    // The presence receipt commits the session row. The room exposes its generation only after the summary catches up.
    await waitForProofCondition(async () => {
        const snapshot = await requestJson(origin, groupPath, { method: 'GET', headers: credentialHeaders(access) });
        const group = requireRecord(snapshot.group, 'drawing room');
        const metadata = requireRecord(group.metadata, 'drawing room metadata');
        assert.ok(Array.isArray(snapshot.activeSessions));
        const sessions = snapshot.activeSessions.map(session => requireRecord(session, 'drawing room presence'));
        return metadata.dropworksDrawingAttempt === attempt && Object.entries(expectedGenerations)
            .every(([sessionId, generation]) => sessions.some(session =>
                session.sessionId === sessionId && session.connectionGenerationId === generation
            ));
    }, `drawing attempt ${attempt} and the admitted connection generations on the guest API`);
}

export async function proveDropworksDrawing(hostOrigin: string, guestOrigin: string): Promise<void> {
    const scope = '/api/state/apps/dropworks/workspaces/' + crypto.randomUUID();
    const invitationSecret = randomBytes(32).toString('hex');
    const admission = await requestJson(hostOrigin, toApiMutationRequestPath(scope + '/temporary-rooms', crypto.randomUUID()), {
        method: 'POST',
        body: { capacity: 2, guestSecret: randomBytes(32).toString('hex'),
            invitationVerifier: await hashRoomInvitationSecret(invitationSecret) }
    });
    assert.ok(isTemporaryRoomAdmission(admission));
    const { room, access: host } = admission;
    const path = scope + '/groups/' + room.groupId;
    const guest = await requestJson(guestOrigin, toApiMutationRequestPath(path + '/guests', crypto.randomUUID()), {
        method: 'POST',
        body: { invitationSecret, guestSecret: randomBytes(32).toString('hex') }
    });
    assert.ok(isRoomGuestAccess(guest));
    const bindAttempt = async (attempt: number, expectedStatus = 200): Promise<void> => {
        await requestJson(hostOrigin, toApiMutationRequestPath(path, crypto.randomUUID()), {
            method: 'PUT', headers: credentialHeaders(host), expectedStatus, body: { metadata: { dropworksDrawingAttempt: attempt } }
        });
    };
    const document: RallarCrdtDocumentRef = {
        applicationId: room.applicationId, workspaceId: room.workspaceId, scope: 'room', roomRef: room,
        documentType: 'dropworks-drawing-v1', documentId: room.groupId + '.1'
    };
    const catchUp = async (requestedDocument: RallarCrdtDocumentRef, expectedStatus = 200) =>
        await requestJson(guestOrigin, '/api/crdt/catch-up', {
            method: 'POST', headers: credentialHeaders(guest), expectedStatus,
            body: { protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION, document: requestedDocument, includeSnapshot: false }
        });
    const hostSocket = await DrawingProofSocket.open(hostOrigin, room, host);
    try {
        const guestSocket = await DrawingProofSocket.open(guestOrigin, room, guest);
        try {
            const [hostGeneration, guestGeneration] = await Promise.all([
                activatePresence({ origin: hostOrigin, scope, groupPath: path, access: host }),
                activatePresence({ origin: guestOrigin, scope, groupPath: path, access: guest })
            ]);
            await bindAttempt(1);
            await waitForDrawingRoom({
                origin: guestOrigin, groupPath: path, access: guest, attempt: 1,
                expectedGenerations: { [host.sessionId]: hostGeneration, [guest.sessionId]: guestGeneration }
            });
            const empty = requireRecord((await catchUp(document)).result, 'empty accepted drawing history');
            assert.deepEqual(requireRecord(empty.page, 'empty history page').records, []);
            const strokeId = crypto.randomUUID();
            await appendDrawingEvent({
                socket: hostSocket, access: host, document, expectedSequence: 1,
                event: { kind: 'activate', attempt: 1, seed: [] }
            });
            await guestSocket.waitForFrame(frame => frame.payload.typeId === RALLAR_CRDT_UPDATE_TYPE_ID);
            await appendDrawingEvent({
                socket: hostSocket, access: host, document, expectedSequence: 2,
                event: { kind: 'reserve', attempt: 1, strokeId, principalId: guest.clientId, sessionId: guest.sessionId }
            });
            await appendDrawingEvent({
                socket: guestSocket, access: guest, document, expectedSequence: 3,
                event: { kind: 'finish', attempt: 1, strokeId, style: 'chalk', packed: [2, 4, 12, 14] }
            });

            const result = requireRecord((await catchUp(document)).result, 'committed drawing history');
            const page = requireRecord(result.page, 'committed drawing history page');
            assert.equal(page.hasMore, false);
            assert.ok(Array.isArray(page.records));
            const records = page.records.map((record) => requireRecord(record, 'committed drawing record'));
            assert.deepEqual(records.map((record) => requireRecord(record.append, 'append authority').appendSequence), [1, 2, 3]);
            const committed = records[2];
            const appendedBy = requireRecord(committed.append, 'stroke author');
            assert.equal(appendedBy.principalId, guest.clientId);
            assert.equal(appendedBy.sessionId, guest.sessionId);
            const payload = requireRecord(requireRecord(committed.update, 'stroke update').payload, 'stroke payload');
            assert.ok(Array.isArray(payload.operations));
            assert.deepEqual(requireRecord(payload.operations[0], 'stroke operation').value,
                { kind: 'finish', attempt: 1, strokeId, style: 'chalk', packed: [2, 4, 12, 14] });
            const otherRoom = { ...room, groupId: crypto.randomUUID() };
            await catchUp({ ...document, roomRef: otherRoom, documentId: otherRoom.groupId + '.1' }, 403);
            const nextDocument = { ...document, documentId: room.groupId + '.2' };
            await catchUp(nextDocument, 403);
            await bindAttempt(2, 403);
            await appendDrawingEvent({
                socket: hostSocket, access: host, document, expectedSequence: 4,
                event: { kind: 'freeze', attempt: 1, expectedSequence: 3 }
            });
            await bindAttempt(2);
            await catchUp(document, 403);
            const current = requireRecord((await catchUp(nextDocument)).result, 'new drawing history');
            assert.deepEqual(requireRecord(current.page, 'new drawing history page').records, []);
            if (hostOrigin !== guestOrigin) {
                const replacement = await DrawingProofSocket.open(hostOrigin, room, guest);
                try {
                    const replacementGeneration = await activatePresence({
                        origin: hostOrigin, scope, groupPath: path, access: guest, previousGeneration: guestGeneration
                    });
                    await waitForDrawingRoom({
                        origin: guestOrigin, groupPath: path, access: guest, attempt: 2,
                        expectedGenerations: { [host.sessionId]: hostGeneration, [guest.sessionId]: replacementGeneration }
                    });
                    const observationsBeforeActivate = guestSocket.frames.length;
                    const updateId = await appendDrawingEvent({
                        socket: hostSocket, access: host, document: nextDocument, expectedSequence: 1,
                        event: { kind: 'activate', attempt: 2, seed: [] }
                    });
                    await replacement.waitForFrame(frame => carriesDrawingUpdate(frame, updateId));
                    assert.ok(!guestSocket.frames.slice(observationsBeforeActivate).some(frame => carriesDrawingUpdate(frame, updateId)),
                        'The old remote socket received the new drawing after the same guest reconnected on another API process');
                }
                finally {
                    replacement.close();
                }
            }
        }
        finally {
            guestSocket.close();
        }
    }
    finally {
        hostSocket.close();
    }
}

function carriesDrawingUpdate(frame: ALMessage, updateId: string): boolean {
    return frame.payload.typeId === RALLAR_CRDT_UPDATE_TYPE_ID && JSON.parse(frame.payload.resource).updateId === updateId;
}

interface DrawingAppendExpectation {
    readonly socket: DrawingProofSocket;
    readonly access: RoomGuestAccess;
    readonly document: RallarCrdtDocumentRef;
    readonly event: RallarCrdtJsonValue;
    readonly expectedSequence: number;
}

async function appendDrawingEvent(
    { socket, access, document, event, expectedSequence }: DrawingAppendExpectation
): Promise<string> {
    const room = document.roomRef;
    assert.ok(room, 'Drawing append targets a scoped room');
    const engine = createRallarCrdtDocument({ ref: document, replicaId: crypto.randomUUID() });
    const update = engine.createLocalUpdate({
        kind: 'batch',
        operations: [{ kind: 'map.set', path: ['events'], key: crypto.randomUUID(), value: event }]
    });
    socket.send(newALBroadcastMessage({
        createdAtEpochMs: Date.now(), senderId: access.sessionId, scope: 'room',
        route: newALEventRoute(RALLAR_CRDT_ROOM_TOPIC_ID, room.groupId, update.updateId),
        typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
        resource: update,
        options: { groupRef: room, ttlMs: 15_000, reliability: 'at-least-once', ack: 'none' }
    }));
    const frame = await socket.waitForFrame((inbound) => {
        if (inbound.payload.typeId !== RALLAR_CRDT_APPEND_RESPONSE_TYPE_ID) return false;
        return JSON.parse(inbound.payload.resource).requestId === update.updateId;
    });
    const response = requireRecord(JSON.parse(frame.payload.resource), 'append response');
    assert.ok(Array.isArray(response.results));
    const result = requireRecord(response.results[0], 'append outcome');
    assert.equal(result.status, 'accepted', typeof result.reason === 'string' ? result.reason : undefined);
    assert.equal(requireRecord(result.append, 'append evidence').appendSequence, expectedSequence);
    return update.updateId;
}

if (import.meta.main) {
    const [hostOrigin, guestOrigin = hostOrigin] = process.argv.slice(2);
    assert.ok(hostOrigin, 'Pass the origin of a running API with Dropworks drawing enabled.');
    await proveDropworksDrawing(hostOrigin, guestOrigin);
    console.log('Dropworks guest drawing proof passed.');
}
