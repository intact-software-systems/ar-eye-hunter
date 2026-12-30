import { createServer, type Socket } from 'node:net';

/**
 * How the server treats a connection, decided when the connection opens: `answers` every statement, `accepts-slowly`,
 * which does the same once it took its time to accept, `refuses` it at the connection limit, or `hangs`, which accepts
 * it and leaves its statements without an answer.
 */
export type FakePostgresConduct = 'answers' | 'accepts-slowly' | 'refuses' | 'hangs';

export interface FakePostgresServer {
    readonly url: string;
    /** How the server treats the connections that open from now on; at first it `answers`. */
    setConduct(conduct: FakePostgresConduct): void;
    openConnectionCount(): number;
    acceptedConnectionCount(): number;
    /** Ends every connection and refuses new ones. */
    stop(): Promise<void>;
}

const SLOW_ACCEPTANCE_MS = 3_200;

const READY_FOR_QUERY = toMessage('Z', Buffer.from('I'));
const ACCEPTED_STARTUP = Buffer.concat([
    toMessage('R', Buffer.alloc(4)),
    toMessage('K', Buffer.alloc(8)),
    READY_FOR_QUERY
]);
const CONNECTION_LIMIT_REACHED = toMessage(
    'E',
    Buffer.from('SFATAL\0VFATAL\0C53300\0Msorry, too many clients already\0\0')
);

/** The answer to each message of a prepared statement without parameters and rows, by the message's type. */
const ANSWERS: Readonly<Record<string, Buffer | undefined>> = {
    P: toMessage('1'),
    B: toMessage('2'),
    D: Buffer.concat([toMessage('t', Buffer.alloc(2)), toMessage('n')]),
    E: toMessage('C', Buffer.from('SELECT 0\0')),
    S: READY_FOR_QUERY
};

/** A server that speaks as much of the PostgreSQL protocol as the driver needs to connect and send `select 1`. */
export async function startFakePostgresServer(): Promise<FakePostgresServer> {
    const sockets = new Set<Socket>();
    let acceptedConnectionCount = 0;
    let currentConduct: FakePostgresConduct = 'answers';
    const server = createServer((socket) => {
        acceptedConnectionCount += 1;
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        socket.on('error', () => socket.destroy());
        answerConnection(socket, currentConduct);
    });
    const listening = Promise.withResolvers<void>();
    server.listen(0, '127.0.0.1', listening.resolve);
    await listening.promise;
    const address = server.address();
    if (address === null || typeof address === 'string') {
        throw new Error('The fake PostgreSQL server listens on no port');
    }
    return {
        url: `postgres://user:secret@127.0.0.1:${address.port}/rallar`,
        setConduct: (conduct) => {
            currentConduct = conduct;
        },
        openConnectionCount: () => sockets.size,
        acceptedConnectionCount: () => acceptedConnectionCount,
        stop: async () => {
            const stopped = Promise.withResolvers<void>();
            server.close(() => stopped.resolve());
            sockets.forEach((socket) => socket.destroy());
            await stopped.promise;
        }
    };
}

function answerConnection(socket: Socket, conduct: FakePostgresConduct): void {
    let received = Buffer.alloc(0);
    let isStarted = false;
    socket.on('data', (chunk: Buffer) => {
        received = Buffer.concat([received, chunk]);
        for (;;) {
            // The startup message alone has no type byte before its length.
            const typeLength = isStarted ? 1 : 0;
            const length = received.length < typeLength + 4 ? Infinity : typeLength + received.readInt32BE(typeLength);
            if (received.length < length) {
                return;
            }
            const type = String.fromCharCode(received[0]);
            received = received.subarray(length);
            if (!isStarted) {
                isStarted = true;
                acceptConnection(socket, conduct);
            }
            else if (type === 'X') {
                socket.end();
            }
            else if (conduct !== 'hangs') {
                socket.write(ANSWERS[type] ?? Buffer.alloc(0));
            }
        }
    });
}

function acceptConnection(socket: Socket, conduct: FakePostgresConduct): void {
    if (conduct === 'refuses') {
        socket.end(CONNECTION_LIMIT_REACHED);
    }
    else if (conduct === 'accepts-slowly') {
        setTimeout(() => socket.write(ACCEPTED_STARTUP), SLOW_ACCEPTANCE_MS);
    }
    else {
        socket.write(ACCEPTED_STARTUP);
    }
}

function toMessage(type: string, body = Buffer.alloc(0)): Buffer {
    const head = Buffer.alloc(5);
    head.write(type);
    head.writeInt32BE(body.length + 4, 1);
    return Buffer.concat([head, body]);
}
