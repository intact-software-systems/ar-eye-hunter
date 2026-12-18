import postgres, { type ISql, type Sql } from 'postgres';

interface DisposableConnection {
    readonly sql: Sql;
    readonly identity: string;
}

export async function connectDisposablePostgres(
    applicationName: string,
    max: 1 | 2 = 1
): Promise<DisposableConnection> {
    const identity = process.env.RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID;
    if (!identity || !/^[1-9]\d*$/.test(identity)) {
        throw new Error('Disposable PostgreSQL identity required');
    }
    const sql = connectLocalPostgres(applicationName, max);
    try {
        await verifyDisposable(sql, identity);
    }
    catch (error) {
        await sql.end();
        throw error;
    }
    return { sql, identity };
}

function connectLocalPostgres(applicationName: string, max: 1 | 2): Sql {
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
            transaction_timeout: 4500
        }
    });
}

export async function verifyDisposable(sql: ISql, identity: string): Promise<void> {
    const [server] = await sql`
        select system_identifier::text as id, current_setting('server_version_num')::int / 10000 as major
        from pg_catalog.pg_control_system()
    `;
    if (server.id !== identity || server.major !== 17) {
        throw new Error('Disposable PostgreSQL 17 identity mismatch');
    }
}
