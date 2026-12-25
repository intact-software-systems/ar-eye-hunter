import defaults from '../../resources/configuration/defaults-config.json' with { type: 'json' };
import {
    createDefaultApiV1DatabaseLifecycle,
    type ApiV1DatabaseLifecycle
} from '../../src/db/api-v1-database-lifecycle.ts';

/** The pool a server opens with the committed defaults, at the given size. */
export async function createDefaultApplicationPool(maxConnections: number): Promise<ApiV1DatabaseLifecycle> {
    const url = process.env['DATABASE_URL'];
    if (!url) {
        throw new Error('DATABASE_URL is required for PostgreSQL integration tests');
    }
    return await createDefaultApiV1DatabaseLifecycle({
        database: {
            mode: 'postgres',
            url,
            schemaInitialization: 'disabled',
            pubSub: 'postgres',
            applicationPool: { ...defaults.database.applicationPool, maxConnections },
            listenerPool: defaults.database.listenerPool
        },
        pgliteEvidence: { mode: 'disabled', pollIntervalMs: 25 },
        statementCensus: undefined
    });
}
