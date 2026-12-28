import { credentials } from './credentials.ts';

type TablePath = '/table-offers' | '/table-round' | '/table-display' | '/table-tournament' | '/table-station';

export class TableRequestClosed extends Error {
    readonly code: number;

    constructor(code: number) {
        super('Table service unavailable.');
        this.code = code;
    }
}

export async function requestTable<Response>(
    path: TablePath,
    request: object,
    signal?: AbortSignal
): Promise<Response> {
    const auth = credentials();
    if (!auth?.authorization) {
        throw new Error('Reconnect to your table.');
    }
    return exchangeTableMessage<Response>(path, { ...auth, ...request }, signal);
}

export async function exchangeTableMessage<Response>(
    path: TablePath,
    request: object,
    signal?: AbortSignal
): Promise<Response> {
    const url = new URL(path, location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const deadline = AbortSignal.timeout(8000);
    const lifetime = signal ? AbortSignal.any([signal, deadline]) : deadline;
    lifetime.throwIfAborted();
    const ws = new WebSocket(url);
    return new Promise<Response>((resolve, reject) => {
        // A socket whose network is gone may never finish closing, so `onclose` cannot end the wait.
        lifetime.addEventListener('abort', () => reject(lifetime.reason), { once: true });
        ws.onopen = () => ws.send(JSON.stringify(request));
        ws.onmessage = (event) => {
            try {
                resolve(JSON.parse(event.data));
            }
            catch {
                reject(new Error('Invalid table response.'));
            }
        };
        ws.onclose = (event) => reject(new TableRequestClosed(event.code));
    }).finally(() => ws.close());
}
