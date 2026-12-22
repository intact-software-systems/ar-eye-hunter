import { credentials } from '../party/credentials.ts';
import type { OfferRequest, OfferResponse } from './offer.ts';

export function requestOffer(
    request: Omit<OfferRequest, 'principalId' | 'authorization' | 'sessionId'> & {
        readonly groupId?: string;
        readonly recipient?: string;
    },
    signal?: AbortSignal
): Promise<OfferResponse> {
    const auth = credentials();
    if (!auth?.authorization) {
        throw new Error('Sign in again.');
    }
    const url = new URL('/table-offers', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const deadline = AbortSignal.timeout(8000);
    const lifetime = signal ? AbortSignal.any([signal, deadline]) : deadline;
    lifetime.throwIfAborted();
    const ws = new WebSocket(url);
    const close = () => ws.close();
    return new Promise<OfferResponse>((resolve, reject) => {
        lifetime.addEventListener('abort', close, { once: true });
        ws.onopen = () => ws.send(JSON.stringify({ ...auth, ...request }));
        ws.onmessage = (event) => {
            try {
                resolve(JSON.parse(event.data));
            }
            catch {
                reject(new Error('Invalid invitation response.'));
            }
        };
        ws.onclose = () => reject(new Error('Invitation service unavailable.'));
    }).finally(() => {
        lifetime.removeEventListener('abort', close);
        close();
    });
}
