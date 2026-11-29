import { toExponentialBackoffMs } from '@shared/resilience/ComputeAsyncTask.ts';

/** Reconnect with the original browser proof. A ready frame is a read barrier, including after a missed notice. */
export function watchGuestBooking(path: string, readProof: () => Promise<string>, invalidate: () => void): () => void {
    const url = new URL(path, location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let stopped = false;

    function retry(): void {
        if (!stopped) timer = setTimeout(connect, toExponentialBackoffMs(++failures, 15_000, 250));
    }
    async function connect(): Promise<void> {
        try {
            const proof = await readProof();
            if (stopped) return;
            const connection = new WebSocket(url.href);
            socket = connection;
            connection.addEventListener('open', () => {
                if (!stopped) connection.send(proof);
            });
            connection.addEventListener('message', ({ data }) => {
                if (stopped || socket !== connection) return;
                if (data === 'ready') failures = 0;
                if (data === 'ready' || data === 'changed') invalidate();
            });
            connection.addEventListener('close', event => {
                if (stopped || socket !== connection) return;
                socket = undefined;
                if (event.code === 1008) invalidate();
                else retry();
            });
        } catch {
            retry();
        }
    }
    void connect();
    return () => {
        stopped = true;
        clearTimeout(timer);
        socket?.close();
    };
}
