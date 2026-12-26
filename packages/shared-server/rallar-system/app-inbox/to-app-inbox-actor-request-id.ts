import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';

/** The bound every AppInbox row key has. A digest always fits it, so the id is held to it before it is digested. */
const MAX_REQUEST_ID_LENGTH = 128;

/**
 * The request id an AppInbox row is keyed by when a signed-in user and the server's own clock send commands to one
 * inbox. A user's id is bound to that user, so it names a row only that user's requests can reach; the server's own
 * id stands as it is. The row's context stays the domain's, so one match's rows remain one claim unit.
 */
export function toAppInboxActorRequestId(requestId: string, principalId: string | null): string {
    if (requestId.length === 0 || requestId.length > MAX_REQUEST_ID_LENGTH) {
        throw new TypeError(`An AppInbox request id must contain 1 to ${MAX_REQUEST_ID_LENGTH} characters`);
    }
    return principalId === null ? requestId : computeSha256CanonicalJson({ principalId, requestId });
}
