import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { decodeRoomCheckpointRead, type RoomCheckpoint } from '@shared/api/room-directors/room-checkpoint.ts';
import {
    hashRoomInvitationSecret,
    isRoomGuestAccess,
    type RoomGuestAccess
} from '@shared/api/room-guests/invitation.ts';
import { isTemporaryRoomAdmission } from '@shared/api/room-guests/temporary-room.ts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { requestJson } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import { proveGuestHostSuccession } from './prove-guest-host-succession.mts';

async function postGuestRequest(origin: string, path: string, body: object): Promise<Response> {
    return await fetch(origin + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });
}

export async function proveTemporaryRoomCreation(first: string, second: string): Promise<void> {
    const scope = '/api/state/apps/grumpy-town/workspaces/' + crypto.randomUUID();
    const path = toApiMutationRequestPath(scope + '/temporary-rooms', crypto.randomUUID());
    const invitationSecret = randomBytes(32).toString('hex');
    const body = {
        guestSecret: randomBytes(32).toString('hex'),
        invitationVerifier: await hashRoomInvitationSecret(invitationSecret),
        capacity: 2
    };
    const original = await recoverGuestCreation({ first, second, path, body });
    const guestPath = scope + '/groups/' + original.room.groupId + '/guests';
    const preview = () => postGuestRequest(second, guestPath + '/preview', { invitationSecret });
    const before = await preview();
    assert.equal(before.status, 200);
    assert.equal((await before.json()).availableSeats, 1);
    const arrivals = await Promise.all(
        [first, second].map((origin) =>
            postGuestRequest(origin, toApiMutationRequestPath(guestPath, crypto.randomUUID()), {
                invitationSecret,
                guestSecret: randomBytes(32).toString('hex')
            })
        )
    );
    assert.deepEqual(arrivals.map((response) => response.status).sort(), [200, 403]);
    const admitted = arrivals.find((response) => response.ok);
    assert.ok(admitted);
    const guest = await admitted.json();
    assert.ok(isRoomGuestAccess(guest));
    await Promise.all(arrivals.filter((response) => !response.ok).map((response) => response.body?.cancel()));
    const after = await preview();
    assert.equal((await after.json()).availableSeats, 0);
    await proveCheckpointHandoff({
        first,
        second,
        room: scope + '/groups/' + original.room.groupId,
        creator: original.access,
        guest
    });
}

interface CheckpointHandoff {
    readonly first: string;
    readonly second: string;
    readonly room: string;
    readonly creator: RoomGuestAccess;
    readonly guest: RoomGuestAccess;
}

async function proveCheckpointHandoff({ first, second, room, creator, guest }: CheckpointHandoff): Promise<void> {
    const headers = (actor: RoomGuestAccess) => ({
        authorization: 'Bearer ' + actor.accessToken,
        'x-client-id': actor.clientId
    });
    const path = (resource: string) => toApiMutationRequestPath(resource, crypto.randomUUID());
    for (const actor of [creator, guest]) {
        const generationId = crypto.randomUUID();
        await requestJson(first, path(room + '/sessions/' + actor.sessionId), {
            method: 'PUT',
            headers: headers(actor),
            body: {
                principalId: actor.clientId,
                generationId,
                connectionGenerationId: generationId,
                publicationKey: null
            }
        });
    }
    const appoint = (actor: RoomGuestAccess, epoch: number) =>
        requestJson(first, path(room + '/director/appoint'), {
            method: 'POST',
            headers: headers(creator),
            body: {
                succession: {
                    operation: 'appoint',
                    expectedDirectorEpoch: epoch,
                    targetPrincipalId: actor.clientId,
                    targetSessionId: actor.sessionId
                }
            }
        });
    const save = (actor: RoomGuestAccess, roomCheckpoint: RoomCheckpoint.Save, expectedStatus = 200) =>
        requestJson(second, path(room), {
            method: 'PUT',
            headers: headers(actor),
            expectedStatus,
            body: { roomCheckpoint }
        });
    const read = async () => {
        const stored = await requestJson(first, room + '/checkpoint', { method: 'GET', headers: headers(guest) });
        return decodeRoomCheckpointRead(stored).checkpoint;
    };
    await appoint(creator, 0);
    await save(creator, { expectedDirectorEpoch: 1, expectedRevision: 0, value: { drawing: 'bridge' } });
    await appoint(guest, 1);
    assert.deepEqual(await read(), { revision: 1, value: { drawing: 'bridge' } });
    assert.equal(
        (await save(creator, { expectedDirectorEpoch: 1, expectedRevision: 1, value: { drawing: 'late' } }, 409)).code,
        'room-director-changed'
    );
    await save(guest, { expectedDirectorEpoch: 2, expectedRevision: 1, value: { drawing: 'lever' } });
    assert.deepEqual(await read(), { revision: 2, value: { drawing: 'lever' } });
}

interface GuestCreationReplay {
    readonly first: string;
    readonly second: string;
    readonly path: string;
    readonly body: object;
}

async function recoverGuestCreation({ first, second, path, body }: GuestCreationReplay) {
    const firstResponse = await postGuestRequest(first, path, body);
    assert.equal(firstResponse.status, 200, 'A signed-out browser receives the creator admission');
    const original: ApiJsonValue = await firstResponse.json();
    assert.ok(isTemporaryRoomAdmission(original));
    const retry = await postGuestRequest(second, path, body);
    assert.equal(retry.status, 200);
    const replay: ApiJsonValue = await retry.json();
    assert.ok(isTemporaryRoomAdmission(replay));
    assert.equal(replay.room.groupId, original.room.groupId);
    assert.equal(replay.access.clientId, original.access.clientId);
    assert.ok(
        replay.access.accessToken === original.access.accessToken,
        'Retry must recover the original guest credential'
    );
    return original;
}

export async function proveGuestEventCreation(first: string, second: string): Promise<void> {
    const scope = '/api/state/apps/pickup-event/workspaces/' + crypto.randomUUID();
    const path = toApiMutationRequestPath(scope + '/guest-events', crypto.randomUUID());
    const invitationSecret = randomBytes(32).toString('hex');
    const body = {
        guestSecret: randomBytes(32).toString('hex'),
        invitationVerifier: await hashRoomInvitationSecret(invitationSecret),
        capacity: 4,
        courtCapacities: [1, 2]
    };
    const host = await recoverGuestCreation({ first, second, path, body });
    const lobby = scope + '/groups/' + host.room.groupId;
    const headers = { authorization: 'Bearer ' + host.access.accessToken, 'x-client-id': host.access.clientId };
    for (const origin of [first, second]) {
        const organizer = await fetch(origin + lobby + '/event/organizer', { headers });
        assert.equal(organizer.status, 200);
        const roster = await organizer.json();
        assert.equal(roster.organizerId, host.access.clientId);
        assert.deepEqual(roster.courts.map((court: { capacity: number; }) => court.capacity), [1, 2]);
    }
    const visitor = await postGuestRequest(second, toApiMutationRequestPath(lobby + '/guests', crypto.randomUUID()), {
        guestSecret: randomBytes(32).toString('hex'),
        invitationSecret
    });
    assert.equal(visitor.status, 200);
    const access = await visitor.json();
    const privateRoster = await fetch(first + lobby + '/event/organizer', {
        headers: { authorization: 'Bearer ' + access.accessToken, 'x-client-id': access.clientId }
    });
    assert.equal(privateRoster.status, 403);
    await privateRoster.body?.cancel();
    assert.ok(isRoomGuestAccess(access));
    await proveGuestHostSuccession({ first, second, lobby, invitationSecret, host: host.access, guest: access });
}
