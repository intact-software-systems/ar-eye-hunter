import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import type { ProofSession } from '../topology-replay/api-v1-rtc-topology-proof-api.mts';

export interface WriteAuthLogoutInput {
    /** The process that takes the logout. */
    readonly apiBaseUrl: string;
    readonly session: ProofSession;
    readonly requestId: string;
}

/** Logs the session out under the request id; the caller judges the response. */
export async function writeAuthLogout(input: WriteAuthLogoutInput): Promise<Response> {
    const { session } = input;
    return await fetch(`${input.apiBaseUrl}${toApiMutationRequestPath('/api/auth/logout', input.requestId)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId }
    });
}
