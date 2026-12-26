import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';

/**
 * The request id an AppInbox row is keyed by when a signed-in user and the server's own clock send commands to one
 * inbox. A user's id is bound to that user, so it names a row only that user's requests can reach; the server's own
 * id stands as it is. The row's context stays the domain's, so one match's rows remain one claim unit.
 */
export function toAppInboxActorRequestId(requestId: string, principalId: string | null): string {
    return principalId === null ? requestId : computeSha256CanonicalJson({ principalId, requestId });
}
