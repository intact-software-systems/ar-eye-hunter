import type { AuthSession } from '@shared/api/api-config.ts';
import { decodeGamePublicationResult, type GamePublicationIntent } from '@shared/api/discovery/game-publication.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';

import { isolatedAccountRequest, newApiRequestHeaders } from '../browser/api/send-api-http-request.ts';

export interface GamePublicationChange {
    readonly path: string;
    readonly guest: AuthSession;
    readonly account: AuthSession | undefined;
    readonly intent: GamePublicationIntent;
    readonly signal: AbortSignal;
}

export async function writeGamePublication({ path, guest, account, intent, signal }: GamePublicationChange) {
    const headers = newApiRequestHeaders({ authSession: guest });
    if (intent.action === 'publish' || intent.action === 'consent') {
        if (!account || account.guestRoom) {
            return 'Sign in with your own account.';
        }
        headers.set('x-account-authorization', 'Bearer ' + account.accessToken);
        headers.set('x-account-client-id', account.clientId);
    }
    const url = location.origin + toApiMutationRequestPath(path, crypto.randomUUID());
    const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(intent),
        signal,
        ...isolatedAccountRequest
    });
    if (!response.ok) {
        return 'Unable to confirm this change. Check your account and try again.';
    }
    return decodeGamePublicationResult(await response.json()).error;
}
