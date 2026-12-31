import type { Context } from 'hono';

import { authenticationRequired, RequestAuthFailure } from '@shared-server/http/request-auth-service.ts';
import { readRoomGuestRequest } from '@shared-server/http/room-guest-request.ts';
import type { GroupScope } from '@shared/api/group-types.ts';

export async function requireGuest(context: Context, { applicationId, workspaceId }: GroupScope) {
    const groupId = context.req.param('groupId');
    if (!groupId) {
        throw authenticationRequired('Missing game room');
    }
    const guest = await readRoomGuestRequest(context.req, { applicationId, workspaceId, groupId });
    if (!guest) {
        throw authenticationRequired('Guest access required');
    }
    return guest;
}

export function gameFailure(context: Context, error: Error) {
    if (error instanceof RequestAuthFailure) {
        return context.json({ error: 'Game access has ended.' }, error.status);
    }
    return context.json({ error: 'Game unavailable.' }, 503);
}
