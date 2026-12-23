import { credentials } from './credentials.ts';

export function requestTable<Response>(
    path: '/table-offers' | '/table-round',
    request: object,
    signal?: AbortSignal
): Promise<Response> {
    const auth = credentials();
    if (!auth?.authorization) {
        throw new Error('Reconnect to your table.');
    }
    const url = new URL(path, location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const deadline = AbortSignal.timeout(8000);
    const lifetime = signal ? AbortSignal.any([signal, deadline]) : deadline;
    lifetime.throwIfAborted();
    const ws = new WebSocket(url);
    const close = () => ws.close();
    return new Promise<Response>((resolve, reject) => {
        lifetime.addEventListener('abort', close, { once: true });
        ws.onopen = () => ws.send(JSON.stringify({ ...auth, ...request }));
        ws.onmessage = (event) => {
            try {
                resolve(JSON.parse(event.data));
            }
            catch {
                reject(new Error('Invalid table response.'));
            }
        };
        ws.onclose = () => reject(new Error('Table service unavailable.'));
    }).finally(() => {
        lifetime.removeEventListener('abort', close);
        close();
    });
}
