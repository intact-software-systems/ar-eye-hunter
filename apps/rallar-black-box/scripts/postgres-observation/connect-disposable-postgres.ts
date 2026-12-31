import postgres, { type Sql } from 'postgres';

interface DisposableConnection {
    readonly sql: Sql;
    readonly identity: string;
}

/** The limits only some versions have. PostgreSQL 16 has none on a whole transaction. */
export function toDisposableVersionLimits(major: number): Readonly<Record<string, number>> {
    if (major !== 16 && major !== 17) {
        throw new Error(`Disposable PostgreSQL has to be version 16 or 17, not ${major}`);
    }
    return major === 17 ? { transaction_timeout: 4500 } : {};
}

export async function connectDisposablePostgres(
    applicationName: string,
    max: 1 | 2 = 1
): Promise<DisposableConnection> {
    const identity = process.env.RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID;
    if (!identity || !/^[1-9]\d*$/.test(identity)) {
        throw new Error('Disposable PostgreSQL identity required');
    }
    const limits = toDisposableVersionLimits(await readDisposableMajor(applicationName, identity));
    return { sql: connectLocalPostgres(applicationName, max, limits), identity };
}

/** Over a connection of its own: the server's version decides what the experiment's connections may ask for at start. */
async function readDisposableMajor(applicationName: string, identity: string): Promise<number> {
    const sql = connectLocalPostgres(applicationName, 1, {});
    try {
        const [server] = await sql`
            select system_identifier::text as id, current_setting('server_version_num')::int / 10000 as major
            from pg_catalog.pg_control_system()
        `;
        if (server.id !== identity) {
            throw new Error('Disposable PostgreSQL identity mismatch');
        }
        return server.major;
    }
    finally {
        await sql.end();
    }
}

function connectLocalPostgres(applicationName: string, max: 1 | 2, limits: Readonly<Record<string, number>>): Sql {
    const url = URL.parse(process.env.DATABASE_URL ?? '');
    if (
        !url || url.protocol !== 'postgresql:' && url.protocol !== 'postgres:' ||
        url.hostname !== '127.0.0.1' || !Number(url.port) || url.pathname !== '/postgres' || url.search || url.hash
    ) {
        throw new Error('RTC pressure requires an explicit loopback PostgreSQL port');
    }
    return postgres({
        host: '127.0.0.1',
        port: Number(url.port),
        database: 'postgres',
        user: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
        max,
        connect_timeout: 3,
        connection: {
            application_name: applicationName,
            lock_timeout: 500,
            statement_timeout: 3000,
            idle_in_transaction_session_timeout: 1000,
            ...limits
        }
    });
}
