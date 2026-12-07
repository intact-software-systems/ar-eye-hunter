import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { isRoomGuestAccess, type RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { RALLAR_CRDT_PROTOCOL_VERSION, type RallarCrdtDocumentRef } from '@shared/crdt/mod.ts';

import { requestJson, type ProofJsonObject } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import {
    activatePresence, appendRoomDocument, carriesRoomUpdate, createTemporaryRoom, credentialHeaders,
    readCommittedRecords, roomDocument, RoomDocumentProofSocket, sendRoomDocument, waitForRoomDocuments,
    type RoomDocumentProofEndpoints
} from './room-document-proof-fixture.mts';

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

if (import.meta.main) {
    const [applicationId, ownerOrigin, guestOrigin, replacementOrigin] = process.argv.slice(2);
    assert.ok(applicationId && ownerOrigin && guestOrigin && replacementOrigin, 'Pass the application ID and three API origins.');
    await proveRoomGuestDocuments({ applicationId, ownerOrigin, guestOrigin, replacementOrigin });
    console.log('Room guest document proof passed.');
}
