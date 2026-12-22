import { createConnection, createServer, type Server, type Socket } from 'node:net';

/**
 * A TCP relay the proof puts between one API process and PostgreSQL, so the proof can partition that process from
 * the database and keep it partitioned: a cut ends every relayed connection and refuses each new one until it is
 * restored. The managed `cut-database-sessions` fault only terminates the sessions; nothing stops the pool reconnecting.
 */
export class ProofDatabaseRelay {
    readonly #server: Server;
    readonly #upstream: URL;
    readonly #connections = new Set<Socket>();
    #cut = false;

    private constructor(server: Server, upstream: URL) {
        this.#server = server;
        this.#upstream = upstream;
        server.on('connection', (client) => this.#relay(client));
    }

    static async open(databaseUrl: string): Promise<ProofDatabaseRelay> {
        const server = createServer();
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        return new ProofDatabaseRelay(server, new URL(databaseUrl));
    }

    /** The database URL of a process behind the relay: its own URL with the relay's address. */
    toRelayedUrl(databaseUrl: string): string {
        const address = this.#server.address();
        if (address === null || typeof address === 'string') {
            throw new Error('The proof database relay has no TCP address.');
        }
        const url = new URL(databaseUrl);
        url.hostname = '127.0.0.1';
        url.port = String(address.port);
        return url.toString();
    }

    cut(): void {
        this.#cut = true;
        for (const connection of this.#connections) {
            connection.destroy();
        }
    }

    restore(): void {
        this.#cut = false;
    }

    async close(): Promise<void> {
        this.cut();
        await new Promise<void>((resolve) => this.#server.close(() => resolve()));
    }

    #relay(client: Socket): void {
        if (this.#cut) {
            client.destroy();
            return;
        }
        const upstream = createConnection({ host: this.#upstream.hostname, port: Number(this.#upstream.port || 5432) });
        for (const [end, other] of [[client, upstream], [upstream, client]] as const) {
            this.#connections.add(end);
            end.on('error', () => other.destroy());
            end.on('close', () => {
                this.#connections.delete(end);
                other.destroy();
            });
        }
        client.pipe(upstream);
        upstream.pipe(client);
    }
}
