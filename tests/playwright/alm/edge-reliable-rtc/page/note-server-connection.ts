import type { EdgeTrialServerConnection } from '../edge-trial-contract.ts';

type NotedSocket = Pick<WebSocket, 'addEventListener' | 'close'>;

/** Adds the connection to `connections` and keeps its entry current: when it opened, who closed it, and how it ended. */
export function noteServerConnection(socket: NotedSocket, connections: EdgeTrialServerConnection[]): void {
    const position = connections.push({ openedAtMs: undefined, closedByPage: undefined, end: undefined }) - 1;
    const note = (facts: Partial<EdgeTrialServerConnection>) => {
        connections[position] = { ...connections[position]!, ...facts };
    };
    socket.addEventListener('open', () => note({ openedAtMs: Date.now() }));
    socket.addEventListener(
        'close',
        ({ code, reason, wasClean }) => note({ end: { atMs: Date.now(), code, reason, wasClean } })
    );
    const { close } = socket;
    socket.close = (code, reason) => {
        note({ closedByPage: { atMs: Date.now(), code, reason } });
        Reflect.apply(close, socket, code === undefined ? [] : [code, reason]);
    };
}
