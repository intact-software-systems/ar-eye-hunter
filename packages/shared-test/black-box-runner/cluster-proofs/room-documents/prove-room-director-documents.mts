import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';
import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { isRoomGuestAccess, type RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { readRoomDirectorSuccession, type RoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import { RALLAR_CRDT_PROTOCOL_VERSION, type RallarCrdtDocumentRef } from '@shared/crdt/mod.ts';

import { requestJson, requireRecord, type ProofJsonObject } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import {
    activatePresence, appendRoomDocument, carriesRoomUpdate, createTemporaryRoom,
    credentialHeaders, readCommittedRecords, roomDocument, RoomDocumentProofSocket, ROOM_GUEST_DOCUMENT_TYPES,
    sendRoomDocument, waitForRoomDocuments, type RoomDocumentProofEndpoints
} from './room-document-proof-fixture.mts';

interface RoomDirectorActor {
    readonly origin: string;
    readonly access: RoomGuestAccess;
    readonly socket: RoomDocumentProofSocket;
}

export async function proveRoomDirectorDocuments({
    applicationId, ownerOrigin, guestOrigin, replacementOrigin
}: RoomDocumentProofEndpoints): Promise<void> {
    const scope = '/api/state/apps/' + applicationId + '/workspaces/' + crypto.randomUUID();
    const invitationSecret = randomBytes(32).toString('hex');
    const { room, access } = await createTemporaryRoom({ origin: ownerOrigin, scope, invitationSecret, capacity: 3 });
    const path = scope + '/groups/' + room.groupId;
    const owner: RoomDirectorActor = { origin: ownerOrigin, access, socket: await RoomDocumentProofSocket.open(ownerOrigin, room, access) };
    const sockets = [owner.socket];
    try {
        const contenders: RoomDirectorActor[] = [];
        for (const origin of [guestOrigin, replacementOrigin]) {
            const guest = await requestJson(origin, toApiMutationRequestPath(path + '/guests', crypto.randomUUID()), {
                method: 'POST', body: { invitationSecret, guestSecret: randomBytes(32).toString('hex') }
            });
            assert.ok(isRoomGuestAccess(guest));
            const socket = await RoomDocumentProofSocket.open(origin, room, guest);
            sockets.push(socket);
            contenders.push({ origin, access: guest, socket });
        }
        const contributor = contenders[0];
        assert.ok(contributor);
        const ownerPresence = crypto.randomUUID();
        const admissions = await Promise.all([owner, ...contenders].map(async ({ origin, access }) => [
            access.sessionId, await activatePresence({ origin, scope, groupPath: path, access,
                ...(access.sessionId === owner.access.sessionId ? { presenceGeneration: ownerPresence } : {}) })
        ] as const));
        const expectedGenerations = Object.fromEntries(admissions);
        await waitForRoomDocuments({ origin: ownerOrigin, groupPath: path, access, generation: 0, expectedGenerations });

        const initial = await appoint({ path, owner, expectedDirectorEpoch: 0, director: owner });
        const firstEpoch = requireAppointment(initial, owner);
        const succession = readRoomDirectorSuccession(metadata(initial));
        await changeDirector(path, owner, {
            operation: 'configure', expectedDirectorEpoch: firstEpoch, expectedRevision: succession?.revision ?? 0,
            reconnectWindowMs: 0, deputyWindowMs: 0, deputyPrincipalId: null
        });
        await advanceDocuments({ path, actor: owner, expectedGeneration: 0, expectedDirectorEpoch: firstEpoch, checkpoint: { marker: 'first ledger' } });
        for (const actor of contenders) {
            await waitForRoomDocuments({ origin: actor.origin, groupPath: path, access: actor.access, generation: 1, expectedGenerations });
        }
        const directorDocument = { ...roomDocument(room, 1), documentType: ROOM_GUEST_DOCUMENT_TYPES.director };
        const ownerDocument = roomDocument(room, 1);
        const contribution = roomDocument(room, 1, contributor.access.clientId);
        await appendRoomDocument({ ...owner, document: directorDocument, value: 'initial entry', expectedSequence: 1, expectedDirectorEpoch: firstEpoch });
        await appendRoomDocument({ ...owner, document: ownerDocument, value: 'owner entry', expectedSequence: 1 });
        await appendRoomDocument({ ...contributor, document: contribution, value: 'contribution entry', expectedSequence: 1 });
        const delayed = owner.socket.prepareUpdate({ access, document: directorDocument, value: 'delayed former entry', expectedDirectorEpoch: firstEpoch });

        await requestJson(ownerOrigin, toApiMutationRequestPath(path + '/sessions/' + access.sessionId + '/disconnect', crypto.randomUUID()), {
            method: 'POST', headers: credentialHeaders(access), body: { principalId: access.clientId, generationId: ownerPresence }
        });
        const winner = await raceClaims(path, contenders, firstEpoch);
        const reader = contenders.find(actor => actor !== winner);
        assert.ok(reader);
        const secondEpoch = requireAppointment(await readGroup(path, reader), winner);
        assert.equal(secondEpoch, firstEpoch + 1);

        const rejoinedPresence = crypto.randomUUID();
        await activatePresence({ origin: ownerOrigin, scope, groupPath: path, access, presenceGeneration: rejoinedPresence });
        await waitForRoomDocuments({ origin: ownerOrigin, groupPath: path, access, generation: 1, expectedGenerations,
            expectedPresenceGenerations: { [access.sessionId]: rejoinedPresence } });
        owner.socket.send(delayed.frame);
        sendRoomDocument({ ...reader, document: directorDocument, value: 'losing claim entry', expectedDirectorEpoch: secondEpoch });
        sendRoomDocument({ ...winner, document: directorDocument, value: 'wrong epoch entry', expectedDirectorEpoch: firstEpoch });
        const current = await appendRoomDocument({ ...winner, document: directorDocument, value: 'successor entry', expectedSequence: 2, expectedDirectorEpoch: secondEpoch });
        await reader.socket.waitForFrame(frame => carriesRoomUpdate(frame, current));
        await expectHistory(reader, directorDocument, [[owner, 'initial entry'], [winner, 'successor entry']]);
        await expectHistory(reader, ownerDocument, [[owner, 'owner entry']]);
        await expectHistory(reader, contribution, [[contributor, 'contribution entry']]);

        const thirdEpoch = requireAppointment(await appoint({ path, owner, expectedDirectorEpoch: secondEpoch, director: owner }), owner);
        assert.equal(thirdEpoch, secondEpoch + 1);
        const staleEpoch = owner.socket.prepareUpdate({ access, document: directorDocument, value: 'superseded epoch entry', expectedDirectorEpoch: firstEpoch });
        owner.socket.send(staleEpoch.frame);
        await appendRoomDocument({ ...owner, document: directorDocument, value: 'reappointed entry', expectedSequence: 3, expectedDirectorEpoch: thirdEpoch });
        await expectHistory(reader, directorDocument, [[owner, 'initial entry'], [winner, 'successor entry'], [owner, 'reappointed entry']]);

        const fourthEpoch = requireAppointment(await appoint({ path, owner, expectedDirectorEpoch: thirdEpoch, director: winner }), winner);
        const advance = { expectedGeneration: 1, expectedDirectorEpoch: fourthEpoch, checkpoint: { marker: 'next ledger' } };
        const mixed = await fetch(winner.origin + toApiMutationRequestPath(path, crypto.randomUUID()), {
            method: 'PUT', headers: { ...credentialHeaders(winner.access), 'content-type': 'application/json' },
            body: JSON.stringify({ roomDocumentAdvance: advance, metadata: { extra: true } })
        });
        assert.ok([400, 403, 409].includes(mixed.status), 'Generation advance must refuse an unrelated metadata mutation');
        await mixed.body?.cancel();
        await requestJson(owner.origin, toApiMutationRequestPath(path, crypto.randomUUID()), {
            method: 'PUT', headers: credentialHeaders(owner.access), expectedStatus: [403, 409],
            body: { roomDocumentAdvance: { ...advance, expectedDirectorEpoch: thirdEpoch } }
        });
        const unchanged = metadata(await readGroup(path, reader));
        assert.equal(unchanged.roomDocumentGeneration, 1);
        assert.deepEqual(unchanged.roomDocumentCheckpoint, { marker: 'first ledger' });
        assert.equal(unchanged.extra, undefined);
        const advanced = await advanceDocuments({ path, actor: winner, ...advance });
        assert.equal(advanced.roomDocumentGeneration, 2);
        assert.deepEqual(advanced.roomDocumentCheckpoint, advance.checkpoint);
        assert.equal(requireAppointment(await readGroup(path, reader), winner), fourthEpoch);
        await readHistory(reader, directorDocument, 403);
        const next = { ...roomDocument(room, 2), documentType: ROOM_GUEST_DOCUMENT_TYPES.director };
        await expectHistory(reader, next, []);
        await appendRoomDocument({ ...winner, document: next, value: 'new generation entry', expectedSequence: 1, expectedDirectorEpoch: fourthEpoch });
        await expectHistory(reader, next, [[winner, 'new generation entry']]);
    }
    finally {
        for (const socket of sockets) socket.close();
    }
}

function metadata(response: ProofJsonObject): ApiJsonObject {
    const value = requireRecord(response.group, 'room group').metadata;
    assert.ok(isApiJsonObject(value), 'Expected room metadata');
    return value;
}

function readGroup(path: string, actor: RoomDirectorActor): Promise<ProofJsonObject> {
    return requestJson(actor.origin, path, { method: 'GET', headers: credentialHeaders(actor.access) });
}

function requireAppointment(response: ProofJsonObject, director: RoomDirectorActor): number {
    const appointment = readRallarGroupDirectorAppointment(metadata(response));
    assert.equal(appointment?.principalId, director.access.clientId);
    assert.equal(appointment.sessionId, director.access.sessionId);
    return appointment.epoch;
}

interface AppointDirectorInput {
    readonly path: string;
    readonly owner: RoomDirectorActor;
    readonly expectedDirectorEpoch: number;
    readonly director: RoomDirectorActor;
}

function appoint({ path, owner, expectedDirectorEpoch, director }: AppointDirectorInput): Promise<ProofJsonObject> {
    return changeDirector(path, owner, { operation: 'appoint', expectedDirectorEpoch,
        targetPrincipalId: director.access.clientId, targetSessionId: director.access.sessionId });
}

function changeDirector(path: string, actor: RoomDirectorActor, succession: RoomDirectorSuccession.Command): Promise<ProofJsonObject> {
    return requestJson(actor.origin, toApiMutationRequestPath(path + '/director/appoint', crypto.randomUUID()), {
        method: 'POST', headers: credentialHeaders(actor.access), body: { succession }
    });
}

async function raceClaims(path: string, contenders: readonly RoomDirectorActor[], expectedDirectorEpoch: number): Promise<RoomDirectorActor> {
    const outcomes = await Promise.all(contenders.map(async actor => {
        const result = await fetch(actor.origin + toApiMutationRequestPath(path + '/director/appoint', crypto.randomUUID()), {
            method: 'POST', headers: { ...credentialHeaders(actor.access), 'content-type': 'application/json' },
            body: JSON.stringify({ succession: { operation: 'claim-player', expectedDirectorEpoch } })
        });
        await result.body?.cancel();
        return result.status;
    }));
    assert.deepEqual(outcomes.toSorted(), [200, 409]);
    const winner = contenders[outcomes.indexOf(200)];
    assert.ok(winner);
    return winner;
}

interface AdvanceDocumentsInput {
    readonly path: string;
    readonly actor: RoomDirectorActor;
    readonly expectedGeneration: number;
    readonly expectedDirectorEpoch: number;
    readonly checkpoint: ApiJsonObject;
}

async function advanceDocuments({ path, actor, expectedGeneration, expectedDirectorEpoch, checkpoint }: AdvanceDocumentsInput): Promise<ApiJsonObject> {
    return metadata(await requestJson(actor.origin, toApiMutationRequestPath(path, crypto.randomUUID()), {
        method: 'PUT', headers: credentialHeaders(actor.access), body: {
            roomDocumentAdvance: { expectedGeneration, expectedDirectorEpoch, checkpoint }
        }
    }));
}

function readHistory(actor: RoomDirectorActor, document: RallarCrdtDocumentRef, expectedStatus = 200): Promise<ProofJsonObject> {
    return requestJson(actor.origin, '/api/crdt/catch-up', {
        method: 'POST', headers: credentialHeaders(actor.access), expectedStatus,
        body: { protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION, document, includeSnapshot: false }
    });
}

async function expectHistory(actor: RoomDirectorActor, document: RallarCrdtDocumentRef, entries: readonly (readonly [RoomDirectorActor, string])[]): Promise<void> {
    assert.deepEqual(readCommittedRecords(await readHistory(actor, document)), entries.map(([author, value], index) => ({
        sequence: index + 1, principalId: author.access.clientId, sessionId: author.access.sessionId, value
    })));
}
