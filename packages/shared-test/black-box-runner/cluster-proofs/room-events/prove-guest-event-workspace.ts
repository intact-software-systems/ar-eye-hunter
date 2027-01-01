import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { decodeRoomEventView } from '@shared/api/room-events/decode-room-event-view.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';
import {
    isTemporaryRoomAdmission,
    type CreateGuestEvent,
    type TemporaryRoomAdmission
} from '@shared/api/room-guests/temporary-room.ts';
import type { StateScope } from '@shared/api/state-types.ts';

export async function proveGuestEventWorkspace(origin: string, scope: StateScope): Promise<void> {
    const body = {
        guestSecret: randomBytes(32).toString('hex'),
        invitationVerifier: await hashRoomInvitationSecret(randomBytes(32).toString('hex'))
    };
    const requestId = crypto.randomUUID();
    function create(
        workspaceId: string,
        id: string,
        courts: Pick<CreateGuestEvent, 'courtActivities' | 'courtCapacities'>
    ) {
        const path = '/api/state/apps/' + encodeURIComponent(scope.applicationId) + '/workspaces/' +
            encodeURIComponent(workspaceId) + '/guest-events';
        return fetch(origin + toApiMutationRequestPath(path, id), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...body, ...courts })
        });
    }

    const pair = { courtCapacities: [2] };
    const unsupported = await create(scope.workspaceId, requestId, { ...pair, courtActivities: [crypto.randomUUID()] });
    await unsupported.body?.cancel();
    assert.equal(unsupported.status, 400);

    const admitted = await create(scope.workspaceId, requestId, pair);
    assert.equal(admitted.status, 200);
    const admission = await admitted.json();
    assert.ok(isTemporaryRoomAdmission(admission));
    assert.equal(admission.room.applicationId, scope.applicationId);
    assert.equal(admission.room.workspaceId, scope.workspaceId);
    await rejectForgedLaunches(origin, admission);

    const denied = await create(crypto.randomUUID(), requestId, pair);
    await denied.body?.cancel();
    assert.equal(denied.status, 403);

    for (const seats of [1, 2, 4, 6, 7]) {
        const response = await create(scope.workspaceId, crypto.randomUUID(), {
            courtActivities: ['race'],
            courtCapacities: [seats]
        });
        await response.body?.cancel();
        assert.equal(response.status, seats === 1 || seats === 7 ? 400 : 200);
    }
}

async function rejectForgedLaunches(origin: string, admission: TemporaryRoomAdmission): Promise<void> {
    const { room, access } = admission;
    const path = origin + '/api/state/apps/' + encodeURIComponent(room.applicationId) + '/workspaces/' +
        encodeURIComponent(room.workspaceId) + '/groups/' + encodeURIComponent(room.groupId) + '/event';
    const code = randomBytes(32).toString('hex');
    const headers = { origin, 'content-type': 'application/json' };
    const host = { ...headers, authorization: 'Bearer ' + access.accessToken, 'x-client-id': access.clientId };
    const collect = { groupId: room.groupId, occurrence: 1 };
    const current = await fetch(path, { headers: host });
    assert.equal(current.status, 200);
    const view = decodeRoomEventView(await current.json());
    assert.equal(view.courts.length, 1);
    assert.equal(view.courts[0].availableSeats, 2);
    assert.equal('allClaimed' in view.courts[0], false);
    for (
        const attempt of [
            { action: 'issue', headers: host, body: { code, offer: null, returnUrl: origin } },
            { action: 'redeem', headers, body: { code, origin, secret: randomBytes(32).toString('hex') } },
            { action: 'collect', headers: host, body: { ...collect, score: 42 } },
            { action: 'collect', headers, body: collect }
        ]
    ) {
        const response = await fetch(path + '/launch/' + attempt.action, {
            method: 'POST',
            headers: attempt.headers,
            body: JSON.stringify(attempt.body)
        });
        assert.ok(response.status >= 400 && response.status < 500, attempt.action + ' returned ' + response.status);
        assert.match(response.headers.get('cache-control') ?? '', /no-store/);
        const text = await response.text();
        assert.ok(!text.includes(code) && !text.includes(access.accessToken) && !text.includes('accessToken'));
    }
}
