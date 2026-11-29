import { toExponentialBackoffMs } from '@shared/resilience/ComputeAsyncTask.ts';

/** Reconnect with the original browser proof. Every ready frame prompts a read, including after a missed notice. */
export function watchGuestBooking(path: string, readProof: () => Promise<string>, invalidate: () => void): () => void {
    const url = new URL(path, location.href);
    url.protocol = url.protocol.replace('http', 'ws');
    const lifetime = new AbortController();
    const { signal } = lifetime;
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    function retry(): void {
        if (!signal.aborted) timer = setTimeout(connect, toExponentialBackoffMs(++failures, 15_000, 250));
    }
    async function connect(): Promise<void> {
        try {
            const proof = await readProof();
            if (signal.aborted) return;
            const connection = new WebSocket(url);
            socket = connection;
            connection.addEventListener('open', () => connection.send(proof), { signal });
            connection.addEventListener('message', ({ data }) => {
                if (data === 'ready') failures = 0;
                if (data === 'ready' || data === 'changed') invalidate();
            }, { signal });
            connection.addEventListener('close', event => {
                if (event.code === 1008) invalidate();
                else retry();
            }, { signal });
        } catch {
            retry();
        }
    }
    void connect();
    return () => {
        lifetime.abort();
        clearTimeout(timer);
        socket?.close();
    };
}
