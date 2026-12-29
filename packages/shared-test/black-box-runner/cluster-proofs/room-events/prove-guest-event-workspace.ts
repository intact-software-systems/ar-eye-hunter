import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';
import { isTemporaryRoomAdmission } from '@shared/api/room-guests/temporary-room.ts';
import type { StateScope } from '@shared/api/state-types.ts';

export async function proveGuestEventWorkspace(origin: string, scope: StateScope): Promise<void> {
    const body = {
        guestSecret: randomBytes(32).toString('hex'),
        invitationVerifier: await hashRoomInvitationSecret(randomBytes(32).toString('hex')),
        courtCapacities: [2]
    };
    const requestId = crypto.randomUUID();
    const create = (workspaceId: string, courtActivities?: string[]) => {
        const path = '/api/state/apps/' + encodeURIComponent(scope.applicationId) + '/workspaces/' +
            encodeURIComponent(workspaceId) + '/guest-events';
        return fetch(origin + toApiMutationRequestPath(path, requestId), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...body, courtActivities })
        });
    };

    const unsupported = await create(scope.workspaceId, [crypto.randomUUID()]);
    await unsupported.body?.cancel();
    assert.equal(unsupported.status, 400);

    const admitted = await create(scope.workspaceId);
    assert.equal(admitted.status, 200);
    const admission = await admitted.json();
    assert.ok(isTemporaryRoomAdmission(admission));
    assert.equal(admission.room.applicationId, scope.applicationId);
    assert.equal(admission.room.workspaceId, scope.workspaceId);

    const denied = await create(crypto.randomUUID());
    await denied.body?.cancel();
    assert.equal(denied.status, 403);
}
