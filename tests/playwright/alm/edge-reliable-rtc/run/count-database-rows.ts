import { PGlite } from '@electric-sql/pglite';
import { appendFileSync } from 'node:fs';

/**
 * Loaded before the API with `bun --preload`: every 5 s it notes how many rows PGlite says were inserted, changed and
 * deleted in each table since the start. It writes nothing to the database and changes no statement of the server.
 */
const COUNT_EVERY_MS = 5_000;
const { query } = PGlite.prototype;
let counting = false;

PGlite.prototype.query = async function (this: PGlite, ...input: Parameters<PGlite['query']>) {
    if (!counting) {
        counting = true;
        setInterval(() => void noteRows(this), COUNT_EVERY_MS);
    }
    return await query.apply(this, input);
} as PGlite['query'];

async function noteRows(database: PGlite): Promise<void> {
    await query.call(database, 'select pg_stat_force_next_flush()');
    const { rows } = await query.call(
        database,
        'select relname, n_tup_ins, n_tup_upd, n_tup_del from pg_stat_user_tables where n_tup_ins + n_tup_upd + n_tup_del > 0'
    );
    appendFileSync(process.env.EDGE_TRIAL_ROWS_PATH!, `${JSON.stringify({ atMs: Date.now(), rows })}\n`);
}
