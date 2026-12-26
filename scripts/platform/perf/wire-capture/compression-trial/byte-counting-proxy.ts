import { connect, createServer, type AddressInfo, type Server } from 'node:net';

export interface SocketTransfer {
    readonly atMs: number;
    readonly direction: 'received' | 'sent';
    readonly bytes: number;
}

export interface SocketTraffic {
    /** The path and query of the upgrade request, which no two sockets share. */
    readonly target: string;
    readonly transfers: readonly SocketTransfer[];
}

/**
 * Passes TCP through unread and counts what each WebSocket connection carries, seen from the browser. The bytes are
 * those on the wire: compressed payloads and WebSocket framing, without TCP or TLS overhead.
 */
export class ByteCountingProxy {
    readonly sockets: SocketTraffic[] = [];
    private readonly server: Server;

    constructor(upstreamPort: number) {
        this.server = createServer((browser) => {
            const api = connect(upstreamPort, '127.0.0.1');
            let transfers: SocketTransfer[] | undefined;
            browser.on('data', (chunk) => {
                const target = /^GET (\S+) HTTP\/1\.1\r\n[^]*?\r\nupgrade: websocket\r\n/i.exec(
                    chunk.toString('latin1')
                )
                    ?.[1];
                if (transfers === undefined && target !== undefined) {
                    transfers = [];
                    this.sockets.push({ target, transfers });
                    return;
                }
                transfers?.push({ atMs: Date.now(), direction: 'sent', bytes: chunk.length });
            });
            api.on(
                'data',
                (chunk) => transfers?.push({ atMs: Date.now(), direction: 'received', bytes: chunk.length })
            );
            browser.pipe(api);
            api.pipe(browser);
            browser.on('error', () => api.destroy());
            api.on('error', () => browser.destroy());
        });
    }

    async listen(port: number): Promise<number> {
        await new Promise<void>((resolve) => this.server.listen(port, '127.0.0.1', resolve));
        return (this.server.address() as AddressInfo).port;
    }

    close(): void {
        this.server.close();
    }
}
