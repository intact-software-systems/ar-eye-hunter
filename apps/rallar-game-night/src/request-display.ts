import { newApiRequestHeaders } from '@shared-web/browser/api/send-api-http-request.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { Reaction } from '../reactions.ts';

type DisplayAction =
    | { readonly kind: 'pair'; readonly code: string; }
    | { readonly kind: 'revoke'; }
    | { readonly kind: 'react'; readonly reaction: Reaction | 'arrival'; };

export function sendToDisplay(lobbyId: string, action: DisplayAction, signal: AbortSignal) {
    const session = rallar.session();
    if (!session) {
        throw new Error('Game Night session ended.');
    }
    return requestDisplay({
        ...action,
        lobbyId,
        authorization: newApiRequestHeaders({ authSession: session }).get('authorization'),
        principalId: session.clientId,
        sessionId: session.sessionId
    }, signal);
}

export async function requestDisplay(request: object, signal: AbortSignal): Promise<ApiJsonValue> {
    const url = new URL('/night-display', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const lifetime = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    lifetime.throwIfAborted();
    const ws = new WebSocket(url);
    return new Promise<ApiJsonValue>((resolve, reject) => {
        lifetime.addEventListener('abort', () => reject(lifetime.reason), { once: true });
        ws.onopen = () => ws.send(JSON.stringify(request));
        ws.onmessage = (event) => {
            try {
                resolve(JSON.parse(event.data));
            }
            catch {
                reject(new Error('Invalid TV response.'));
            }
        };
        ws.onclose = () => reject(new Error('TV unavailable.'));
    }).finally(() => ws.close());
}
