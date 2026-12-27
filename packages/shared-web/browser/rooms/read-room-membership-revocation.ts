import { ApiHttpError } from '../api/http-error.ts';

/** The codes the server refuses a room read with. */
const ROOM_READ_DENIAL_CODES: ReadonlySet<string | undefined> = new Set([
    'member-banned',
    'member-removed',
    'group-policy-denied',
    'group-deleted'
]);

/** Only an explicit policy refusal proves revocation; absence and transport failure do not. */
export function readRoomMembershipRevocation(error: unknown): 'banned' | 'removed' | undefined {
    switch (error instanceof ApiHttpError ? readRoomDenialCode(error) : undefined) {
        case 'member-banned':
            return 'banned';
        case 'member-removed':
            return 'removed';
        default:
            return undefined;
    }
}

/** The server no longer shows the room to this member: its access was revoked, it is not active, or the room is deleted. */
export function isRoomReadDenied(error: Error): boolean {
    return error instanceof ApiHttpError && ROOM_READ_DENIAL_CODES.has(readRoomDenialCode(error));
}

/** A read and a mutation name their policy denial in different bodies. */
function readRoomDenialCode(error: ApiHttpError): string | undefined {
    return error.status === 403 ? error.policyError?.code ?? error.mutationFailure?.denial?.code : undefined;
}
