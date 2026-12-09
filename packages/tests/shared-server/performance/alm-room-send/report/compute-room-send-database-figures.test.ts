import { describe, expect, it } from 'vitest';

import {
    computeRoomSendDatabaseFigures,
    type RoomSendDatabaseReading
} from '../../../../../../apps/api-v1/scripts/perf/alm-room-send/report/compute-room-send-database-figures.ts';

const BEFORE: RoomSendDatabaseReading = {
    walLsn: '0/1000000',
    sharedBufferHits: 1_000,
    sharedBufferReads: 10,
    commitsIncludingAutocommit: 500,
    rollbacksIncludingAutocommit: 3,
    rowsInserted: 40,
    rowsUpdated: 20,
    rowsDeleted: 1
};

const AFTER: RoomSendDatabaseReading = {
    walLsn: '0/1100000',
    sharedBufferHits: 91_000,
    sharedBufferReads: 15,
    commitsIncludingAutocommit: 4_500,
    rollbacksIncludingAutocommit: 7,
    rowsInserted: 2_040,
    rowsUpdated: 1_020,
    rowsDeleted: 101
};

describe('computeRoomSendDatabaseFigures', () => {
    it('takes each cumulative count of the database as its difference over the run, and the WAL it was given', () => {
        expect(computeRoomSendDatabaseFigures({
            before: BEFORE,
            after: AFTER,
            walBytes: 1_048_576,
            executorByInstance: [],
            rowCensus: []
        })).toMatchObject({
            walBytes: 1_048_576,
            sharedBufferHits: 90_000,
            sharedBufferReads: 5,
            commitsIncludingAutocommit: 4_000,
            rollbacksIncludingAutocommit: 4,
            rowsInserted: 2_000,
            rowsUpdated: 1_000,
            rowsDeleted: 100
        });
    });

    it('takes each instance\'s statements and executor wait over the run, and their sum', () => {
        const figures = computeRoomSendDatabaseFigures({
            before: BEFORE,
            after: AFTER,
            walBytes: 0,
            executorByInstance: [
                {
                    instanceIndex: 0,
                    before: { statements: 10, executorWaitMs: 1.5 },
                    after: { statements: 1_010, executorWaitMs: 251.5 }
                },
                {
                    instanceIndex: 1,
                    before: { statements: 7, executorWaitMs: 0 },
                    after: { statements: 507, executorWaitMs: 100 }
                }
            ],
            rowCensus: []
        });

        expect(figures.executorByInstance).toEqual([
            { instanceIndex: 0, statements: 1_000, executorWaitMs: 250 },
            { instanceIndex: 1, statements: 500, executorWaitMs: 100 }
        ]);
        expect(figures.statements).toBe(1_500);
    });

    it('gives no statement figure for an instance whose handle counts none, and no sum then', () => {
        const figures = computeRoomSendDatabaseFigures({
            before: BEFORE,
            after: AFTER,
            walBytes: 0,
            executorByInstance: [
                { instanceIndex: 0, before: undefined, after: undefined },
                {
                    instanceIndex: 1,
                    before: { statements: 0, executorWaitMs: 0 },
                    after: { statements: 5, executorWaitMs: 1 }
                }
            ],
            rowCensus: []
        });

        expect(figures.executorByInstance).toEqual([
            { instanceIndex: 0, statements: null, executorWaitMs: null },
            { instanceIndex: 1, statements: 5, executorWaitMs: 1 }
        ]);
        expect(figures.statements).toBeNull();
    });

    it('keeps the rows left at the end in the order of their table and kind', () => {
        const figures = computeRoomSendDatabaseFigures({
            before: BEFORE,
            after: AFTER,
            walBytes: 0,
            executorByInstance: [],
            rowCensus: [
                { table: 'runtime_state_store', kind: 'receipt', rows: 200 },
                { table: 'resource_inbox', kind: 'WS_OUTBOX AL_RECEIPT COMPLETED', rows: 200 },
                { table: 'resource_inbox', kind: 'APP_INBOX app:example:command COMPLETED', rows: 200 }
            ]
        });

        expect(figures.rowCensus).toEqual([
            { table: 'resource_inbox', kind: 'APP_INBOX app:example:command COMPLETED', rows: 200 },
            { table: 'resource_inbox', kind: 'WS_OUTBOX AL_RECEIPT COMPLETED', rows: 200 },
            { table: 'runtime_state_store', kind: 'receipt', rows: 200 }
        ]);
    });
});
