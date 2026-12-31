import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PGlite } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/timed-pglite.ts';
import { VirtualClock } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/virtual-clock.ts';

const STATEMENT_MS = 10;
const CONNECTIONS = 2;
const LONGEST_MS = 1_000;

describe('the database of the simulated server', () => {
    let clock: VirtualClock;
    let database: PGlite;

    beforeEach(async () => {
        clock = new VirtualClock(0);
        let isTimed = false;
        vi.stubGlobal('databaseConnections', CONNECTIONS);
        vi.stubGlobal('passStatementTime', async (statements: number) => {
            if (isTimed) {
                await new Promise<void>((resolve) => clock.schedule(statements * STATEMENT_MS, resolve));
            }
        });
        database = new PGlite();
        await database.waitReady;
        await database.exec('create table seat (id integer primary key)');
        isTimed = true;
    });

    afterEach(async () => {
        vi.unstubAllGlobals();
        await database.close();
    });

    /** The virtual time at which each work ended, in the order given. */
    async function readEndsMs(works: ReadonlyArray<() => Promise<unknown>>): Promise<readonly number[]> {
        const ends = works.map(async (work) => {
            await work();
            return clock.nowMs();
        });
        return await clock.runUntilSettled(Promise.all(ends), LONGEST_MS);
    }

    it('runs as many statements side by side as the server has connections, and lets the next one wait', async () => {
        const read = () => database.query('select 1');

        expect(await readEndsMs([read, read, read])).toEqual([STATEMENT_MS, STATEMENT_MS, 2 * STATEMENT_MS]);
    });

    it('gives the caller of a transaction its answer after all its statements, and holds up no other caller', async () => {
        const write = () =>
            database.transaction(async (transaction) => {
                await transaction.query('insert into seat values (1)');
                await transaction.query('insert into seat values (2)');
            });

        // The begin and the commit are statements too.
        expect(await readEndsMs([write, () => database.query('select 1')])).toEqual([4 * STATEMENT_MS, STATEMENT_MS]);
    });

    it('takes the time of a transaction that fails, and gives its connection back', async () => {
        const fail = () =>
            database.transaction(async (transaction) => await transaction.query('insert into no_such_table values (1)'))
                .catch(() => undefined);

        const [first, second, third] = await readEndsMs([fail, fail, () => database.query('select 1')]);

        expect(first).toBeGreaterThan(STATEMENT_MS);
        expect(second).toBe(first);
        expect(third).toBe(first! + STATEMENT_MS);
    });
});
