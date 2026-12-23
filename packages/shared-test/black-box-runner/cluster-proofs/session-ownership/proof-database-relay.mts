import { createConnection, createServer, type Server, type Socket } from 'node:net';

/** The text of the statement postgres.js opens each notification channel with, wherever in its message it stands. */
const LISTEN_STATEMENT = /listen "/i;

/** A relayed connection the process LISTENs on. */
interface NoticeConnection {
    readonly client: Socket;
    readonly upstream: Socket;
}

/**
 * A TCP relay the proof puts between one API process and PostgreSQL, so the proof can partition that process from
 * the database and keep it partitioned: a cut ends every relayed connection and refuses each new one until it is
 * restored. The managed `cut-database-sessions` fault only terminates the sessions; nothing stops the pool reconnecting.
 *
 * It can also make the process deaf while its queries go on: the connection it LISTENs on is one of its own, known by
 * the LISTEN it sends. Refused, every notice to the process is lost; held back, each arrives late, after what the
 * other processes and the process itself did since.
 */
export class ProofDatabaseRelay {
    readonly #server: Server;
    readonly #upstream: URL;
    readonly #connections = new Set<Socket>();
    readonly #noticeConnections = new Set<NoticeConnection>();
    #cut = false;
    #notices: 'delivered' | 'lost' | 'held' = 'delivered';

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

    /** Loses every notice to the processes behind the relay, whose queries go on. */
    loseNotices(): void {
        this.#requireNoticeConnections();
        this.#notices = 'lost';
        for (const { client } of this.#noticeConnections) {
            client.destroy();
        }
    }

    /** Holds every notice to the processes behind the relay back until the notices are restored, in their order. */
    holdNotices(): void {
        this.#requireNoticeConnections();
        this.#notices = 'held';
        for (const { client, upstream } of this.#noticeConnections) {
            upstream.unpipe(client);
            upstream.pause();
        }
    }

    restoreNotices(): void {
        if (this.#notices === 'held') {
            for (const { client, upstream } of this.#noticeConnections) {
                upstream.pipe(client);
            }
        }
        this.#notices = 'delivered';
    }

    restore(): void {
        this.#cut = false;
        this.restoreNotices();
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
        const connection = { client, upstream };
        client.on('data', (sent: Buffer) => this.#observeListen(sent, connection));
        client.pipe(upstream);
        upstream.pipe(client);
    }

    /** Before the relay passes it on: a LISTEN made while notices are lost ends its connection instead. */
    #observeListen(sent: Buffer, connection: NoticeConnection): void {
        if (this.#noticeConnections.has(connection) || !LISTEN_STATEMENT.test(sent.toString('latin1'))) {
            return;
        }
        if (this.#notices === 'lost') {
            connection.client.destroy();
            return;
        }
        this.#noticeConnections.add(connection);
        connection.client.on('close', () => this.#noticeConnections.delete(connection));
    }

    #requireNoticeConnections(): void {
        if (this.#noticeConnections.size === 0) {
            throw new Error('No process behind the proof database relay listens for notices.');
        }
    }
}
