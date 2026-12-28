import { createConnection, createServer, type Server, type Socket } from 'node:net';
import type { Transform } from 'node:stream';

/** The text of the statement postgres.js opens each notification channel with, wherever in its message it stands. */
const LISTEN_STATEMENT = /listen "/i;

/** What a NOTIFY of a claim or a release names itself with, wherever in its message it stands. */
const SESSION_ROUTE_NOTICE = '"kind":"session-route-';

/** A relayed connection the process LISTENs on. */
interface NoticeConnection {
    readonly client: Socket;
    /** What the database sends on it, as the process gets it. */
    readonly answers: Transform;
}

/**
 * A TCP relay the proof puts between one API process and PostgreSQL, so the proof can partition that process from
 * the database and keep it partitioned: a cut ends every relayed connection and refuses each new one until it is
 * restored. The managed `cut-database-sessions` fault only terminates the sessions; nothing stops the pool reconnecting.
 *
 * It can also make the process deaf while its queries go on: the connection it LISTENs on is one of its own, known by
 * the LISTEN it sends. Refused, every notice to the process is lost; held back, each arrives late, after what the
 * other processes and the process itself did since. And it can make the database silent: every connection stays open and
 * nothing passes any more, which the process learns from its own time limits alone. Or it can make the database refuse
 * the process each NOTIFY of a session's move, while it takes everything else.
 */
export class ProofDatabaseRelay {
    readonly #server: Server;
    readonly #upstream: URL;
    readonly #createAnswers: () => Transform;
    readonly #connections = new Set<Socket>();
    readonly #noticeConnections = new Set<NoticeConnection>();
    #cut = false;
    #isSilent = false;
    #refusesSessionRouteNotices = false;
    readonly #refusedSessionRouteNotices: string[] = [];
    #notices: 'delivered' | 'lost' | 'held' = 'delivered';

    private constructor(server: Server, upstream: URL, createAnswers: () => Transform) {
        this.#server = server;
        this.#upstream = upstream;
        this.#createAnswers = createAnswers;
        server.on('connection', (client) => this.#relay(client));
    }

    /** `createAnswers`: what passes on the answers of the database on one connection. */
    static async open(databaseUrl: string, createAnswers: () => Transform): Promise<ProofDatabaseRelay> {
        const server = createServer();
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        return new ProofDatabaseRelay(server, new URL(databaseUrl), createAnswers);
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

    /** Keeps every connection open and passes nothing on, new ones included, until the database is restored. */
    silence(): void {
        this.#isSilent = true;
        for (const connection of this.#connections) {
            connection.unpipe();
            connection.pause();
        }
    }

    /** From now on the database refuses each NOTIFY of a claim or a release the process sends. */
    refuseSessionRouteNotices(): void {
        this.#refusesSessionRouteNotices = true;
    }

    /** Each NOTIFY that was refused, as text that holds what the process sent. */
    getRefusedSessionRouteNotices(): readonly string[] {
        return this.#refusedSessionRouteNotices;
    }

    takeSessionRouteNotices(): void {
        this.#refusesSessionRouteNotices = false;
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
        for (const { client, answers } of this.#noticeConnections) {
            answers.unpipe(client);
        }
    }

    restoreNotices(): void {
        if (this.#notices === 'held') {
            for (const { client, answers } of this.#noticeConnections) {
                answers.pipe(client);
            }
        }
        this.#notices = 'delivered';
    }

    /** What a silent database was sent is lost: the connections it was sent on end. */
    restore(): void {
        if (this.#isSilent) {
            this.cut();
        }
        this.#isSilent = false;
        this.#cut = false;
        this.takeSessionRouteNotices();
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
        if (this.#isSilent) {
            this.#hold(client);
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
        const answers = this.#createAnswers();
        const connection = { client, answers };
        client.on('data', (sent: Buffer) => {
            this.#observeListen(sent, connection);
            this.#spoilSessionRouteNotice(sent);
        });
        client.pipe(upstream);
        upstream.pipe(answers).pipe(client);
    }

    /** A connection made while the database is silent opens and is never answered. */
    #hold(client: Socket): void {
        this.#connections.add(client);
        client.on('error', () => client.destroy());
        client.on('close', () => this.#connections.delete(client));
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

    /**
     * Before the relay passes it on: overwrites a part of the notice with bytes that are no text in the database's
     * encoding, as many as there were, so PostgreSQL itself refuses that one statement and the connection goes on.
     */
    #spoilSessionRouteNotice(sent: Buffer): void {
        const at = this.#refusesSessionRouteNotices ? sent.indexOf(SESSION_ROUTE_NOTICE) : -1;
        if (at !== -1) {
            this.#refusedSessionRouteNotices.push(sent.toString('latin1'));
            sent.fill(0xff, at, at + SESSION_ROUTE_NOTICE.length);
        }
    }

    #requireNoticeConnections(): void {
        if (this.#noticeConnections.size === 0) {
            throw new Error('No process behind the proof database relay listens for notices.');
        }
    }
}
