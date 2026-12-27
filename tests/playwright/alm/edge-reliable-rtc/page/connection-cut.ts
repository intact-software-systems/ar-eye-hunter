/** Nothing listens there, so a socket opened to it fails as one does without a network. */
const DEAD_URL = 'ws://127.0.0.1:1';

export interface ConnectionCut {
    /** Closes the page's WebSockets and lets it reach no server until `restore`; the runner cuts its RTC packets. */
    cut(): void;
    restore(): void;
    countOpenSockets(): number;
}

/** Installed before Rallar loads. */
export function installConnectionCut(): ConnectionCut {
    let isCut = false;
    const sockets = new Set<WebSocket>();
    globalThis.WebSocket = class extends WebSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
            super(isCut ? DEAD_URL : url, protocols);
            sockets.add(this);
            this.addEventListener('close', () => sockets.delete(this));
        }
    };
    const { fetch } = globalThis;
    globalThis.fetch = async (...input) => {
        if (isCut) {
            throw new TypeError('Failed to fetch');
        }
        return await fetch(...input);
    };
    return {
        cut: () => {
            isCut = true;
            sockets.forEach((socket) => socket.close());
        },
        restore: () => {
            isCut = false;
        },
        countOpenSockets: () => [...sockets].filter(({ readyState }) => readyState === WebSocket.OPEN).length
    };
}
