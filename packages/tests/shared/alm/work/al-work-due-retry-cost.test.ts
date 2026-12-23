import { appendFileSync } from 'node:fs';

import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';

import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';

import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl
} from '../../../shared-server/runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import {
    runDueRetryScenario,
    type DueRetryFigures,
    type DueRetryRow,
    type DueRetryScenario
} from './al-work-due-retry-cost-run.ts';
import { createALWorkTestQueue } from './al-work-test-queue.ts';

/**
 * Cost evidence for the re-run of a due `not-ready` claim inside its batch (D1146), not a gate: what it buys a retry
 * that waits behind other claims, and what it costs those claims. Run it with `npm run perf:alm:work-due-retry`, and
 * with `DATABASE_URL` naming a migrated database to measure PostgreSQL too. `WORK_DUE_RETRY_OUT` names a file each
 * result is appended to as one JSON line. To compare a commit older than this measurement, copy this file and
 * `al-work-due-retry-cost-run.ts` into its tree. Compare only runs of one quiet machine, base and candidate in turn.
 */
const MEASUREMENT = process.env.RALLAR_WORK_DUE_RETRY_MEASUREMENT === '1';
const REPETITIONS = Number(process.env.WORK_DUE_RETRY_REPETITIONS ?? 5);
const OUT = process.env.WORK_DUE_RETRY_OUT;

type DueRetryStorage = 'memory' | 'indexeddb' | 'postgres';

const STORAGES: readonly DueRetryStorage[] = process.env.DATABASE_URL
    ? ['memory', 'indexeddb', 'postgres']
    : ['memory', 'indexeddb'];

const SCENARIOS: readonly DueRetryScenario[] = [
    { name: 'drain-960', rows: createRows(960, { workMs: 0, notReadyAnswers: 0 }) },
    {
        name: 'handover-1-behind-13x100ms',
        rows: [{ workMs: 0, notReadyAnswers: 3 }, ...createRows(13, { workMs: 100, notReadyAnswers: 0 })]
    },
    { name: 'all-not-ready-16x10', rows: createRows(16, { workMs: 2, notReadyAnswers: 10 }) },
    {
        name: 'mixed-64-quarter-not-ready',
        rows: createRows(64, { workMs: 5, notReadyAnswers: 0 }).map((row, index) => index % 4 === 0 ? { ...row, notReadyAnswers: 3 } : row)
    }
];

interface FigureSpread {
    readonly median: number;
    readonly min: number;
    readonly max: number;
}

describe.skipIf(!MEASUREMENT)('the cost of running a due not-ready claim again inside its batch', () => {
    describe.each(STORAGES)('%s', (storage) => {
        it.each(SCENARIOS)('$name completes every row, and prints its figures', async (scenario) => {
            const figures: DueRetryFigures[] = [];
            for (let repetition = 0; repetition < REPETITIONS; repetition += 1) {
                // A type of its own, as every run in one PostgreSQL database shares its table; the column holds 36 characters.
                const typeId = `AL_DUE_RETRY_${crypto.randomUUID().slice(0, 18)}`;
                const queue = await createQueue(storage, typeId);
                const run = await runDueRetryScenario(queue, typeId, scenario);
                expect(run.completedRows).toBe(scenario.rows.length);
                figures.push(run.figures);
            }
            writeResult(storage, scenario, figures);
        }, 120_000);
    });
});

function createRows(count: number, row: DueRetryRow): DueRetryRow[] {
    return Array.from({ length: count }, () => row);
}

/** A new queue with no rows of the type; a PostgreSQL one deletes the type's rows when the case finishes. */
async function createQueue(storage: DueRetryStorage, typeId: string): Promise<QueueBoxResourceEntryRepository> {
    if (storage !== 'postgres') {
        return await createALWorkTestQueue(storage, Temporal.Now.instant);
    }
    const sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
    onTestFinished(async () => {
        try {
            await sql`delete from resource_inbox where ri_type_id = ${typeId}`;
        }
        finally {
            await sql.end();
        }
    });
    return new PSqlQueueBox(createPSqlResourceInboxRepository(sql, () => new Date()), Temporal.Now.instant);
}

function writeResult(storage: DueRetryStorage, scenario: DueRetryScenario, figures: readonly DueRetryFigures[]): void {
    const spreads = {
        retryLatenessMaxMs: toSpread(figures.map((run) => run.retryLatenessMaxMs)),
        otherRowsP99Ms: toSpread(figures.map((run) => run.otherRowsP99Ms)),
        elapsedMs: toSpread(figures.map((run) => run.elapsedMs)),
        batches: toSpread(figures.map((run) => run.batches)),
        queueCalls: toSpread(figures.map((run) => run.queueCalls))
    };
    const printed = Object.entries(spreads).map(([name, spread]) => `${name} ${toSpreadText(spread)}`);
    process.stdout.write(`WORK_DUE_RETRY ${storage} ${scenario.name}: ${printed.join(', ')}\n`);
    if (OUT !== undefined) {
        const result = { storage, scenario: scenario.name, repetitions: figures.length, ...spreads };
        appendFileSync(OUT, `${JSON.stringify(result)}\n`);
    }
}

/** Null when the scenario has no row the figure is about. */
function toSpread(values: readonly (number | undefined)[]): FigureSpread | null {
    const measured = values.filter((value) => value !== undefined).map((value) => Math.round(value));
    const median = computeNearestRank(measured, 0.5);
    return median === undefined ? null : { median, min: Math.min(...measured), max: Math.max(...measured) };
}

function toSpreadText(spread: FigureSpread | null): string {
    return spread === null ? '-' : `${spread.median} [${spread.min}..${spread.max}]`;
}
