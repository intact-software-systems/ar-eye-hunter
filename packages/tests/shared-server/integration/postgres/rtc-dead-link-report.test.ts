import { describe, expect, it } from 'vitest';

import { RTC_DEAD_LINK_REPORTS_NAMESPACE } from '@shared-server/rallar-system/topology/dead-link-report/stored-rtc-dead-link-report.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { evictExpiredRuntimeStateRows } from '@shared-server/runtime-state/postgres/runtime-state-expiry-worker.ts';

import { toReportId } from '../../rallar-system/topology/dead-link-report/rtc-dead-link-report-test-fixtures.ts';
import { withDeadLinkPostgresRoom } from './test-support/postgres-dead-link-room.ts';
import type { RecordedPostgresStatement } from './test-support/record-postgres-statements.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

/** Each of Alice's two devices is the neighbour of every other player. */
const ALICE_BESIDE_EVERYONE = [
    ['phone', 'laptop'],
    ['phone', 'bob'],
    ['phone', 'carol'],
    ['laptop', 'bob'],
    ['laptop', 'carol']
] as const;

describe('Postgres dead-link reports', () => {
    postgresIt('give the last place to one of two reports of one user that two servers judge at the same moment', async () => {
        await withDeadLinkPostgresRoom(Date.now(), async (room) => {
            const [first, second] = room.servers;
            await room.storeNextLayout(ALICE_BESIDE_EVERYONE);
            await first.report({ device: 'phone', reportId: toReportId(1) });
            await first.report({ device: 'phone', reportId: toReportId(2), reportedSessionId: room.session('carol') });

            const firstHold = first.holdAfterNextRead();
            const firstReport = first.report({ device: 'phone', reportId: toReportId(3), reportedSessionId: room.session('laptop') });
            await firstHold.reached;
            const secondHold = second.holdAfterNextRead();
            const secondReport = second.report({ device: 'laptop', reportId: toReportId(1), reportedSessionId: room.session('phone') });
            await secondHold.reached;
            firstHold.release();
            secondHold.release();
            const results = await Promise.all([firstReport, secondReport]);

            expect(results.map((result) => result.status).toSorted()).toEqual(['accepted', 'refused']);
            expect(results.find((result) => result.status === 'refused')).toMatchObject({ reason: 'no-free-place' });
            expect((await room.readReports()).map((report) => report.place)).toEqual([1, 2, 3]);
        });
    }, 60_000);

    postgresIt('give the place of an ended report to one of two reports of one user that two servers judge at the same moment', async () => {
        await withDeadLinkPostgresRoom(Date.now(), async (room) => {
            const [first, second] = room.servers;
            await room.storeNextLayout(ALICE_BESIDE_EVERYONE);
            for (const [index, name] of (['bob', 'carol', 'laptop'] as const).entries()) {
                await first.report({ device: 'phone', reportId: toReportId(index + 1), reportedSessionId: room.session(name) });
                room.clock.nowEpochMs += 10_000;
            }
            room.clock.nowEpochMs += 120_000;

            const firstHold = first.holdAfterNextRead();
            const firstReport = first.report({ device: 'phone', reportId: toReportId(4) });
            await firstHold.reached;
            const secondHold = second.holdAfterNextRead();
            const secondReport = second.report({ device: 'laptop', reportId: toReportId(5) });
            await secondHold.reached;
            firstHold.release();
            secondHold.release();
            const results = await Promise.all([firstReport, secondReport]);

            expect(results.map((result) => result.status).toSorted()).toEqual(['accepted', 'refused']);
            expect((await room.readReports()).map((report) => report.reportedSessionId))
                .toEqual(['bob', 'carol', 'laptop'].map((name) => room.session(name as 'bob' | 'carol' | 'laptop')));
            expect((await room.readReports())[0].replaced?.reportedSessionId).toBe(room.session('bob'));
        });
    }, 60_000);

    postgresIt('write their row, the two works of the room, the finished command and its result in one transaction, after five reads', async () => {
        await withDeadLinkPostgresRoom(Date.now(), async (room) => {
            const [server] = room.servers;
            room.log.statements.length = 0;

            await server.report({ device: 'phone', reportId: toReportId(1) });

            const { statements } = room.log;
            const lastWrite = statements.findIndex((statement) => statement.text.startsWith('insert into resource_inbox_results'));
            const accepted = statements.slice(0, lastWrite + 1);
            expect(accepted.filter((statement) => statement.transaction === null).map(toVerb)).toEqual(Array(5).fill('select'));
            expect(accepted.filter((statement) => statement.transaction !== null).map(toWrittenTable)).toEqual([
                'resource_inbox',
                'resource_inbox',
                'runtime_state_store',
                'resource_inbox',
                'resource_inbox',
                'resource_inbox_results'
            ]);
            expect(new Set(accepted.slice(-4).map((statement) => statement.transaction)).size).toBe(1);
            expect(accepted.at(-3)?.rowCount).toBe(2);
            expect(accepted.at(-4)?.values).toContain(RTC_DEAD_LINK_REPORTS_NAMESPACE);
        });
    }, 60_000);

    postgresIt('are accepted for a link that only the layout just before the stored one has', async () => {
        await withDeadLinkPostgresRoom(Date.now(), async (room) => {
            await room.storeNextLayout([['bob', 'laptop'], ['laptop', 'phone']]);

            expect(await room.servers[0].report({ device: 'phone', reportId: toReportId(1) })).toMatchObject({ status: 'accepted' });
        });
    }, 60_000);

    postgresIt('are refused without a read of any layout when the session or a place alone decides', async () => {
        await withDeadLinkPostgresRoom(Date.now(), async (room) => {
            const [server] = room.servers;
            await room.storeNextLayout(ALICE_BESIDE_EVERYONE);
            const isLayoutRead = (statement: RecordedPostgresStatement) => /rtc-topology:(?:snapshots|publications)/u.test(JSON.stringify(statement.values));

            room.log.statements.length = 0;
            expect(await server.report({ device: 'phone', reportId: toReportId(1), reportedSessionId: 'nobody' }))
                .toMatchObject({ reason: 'not-live-in-room' });
            expect(room.log.statements.filter(isLayoutRead)).toEqual([]);

            for (const [index, name] of (['bob', 'bob', 'carol'] as const).entries()) {
                expect(await server.report({ device: 'phone', reportId: toReportId(index + 2), reportedSessionId: room.session(name) }))
                    .toMatchObject({ status: 'accepted' });
            }
            room.log.statements.length = 0;
            expect(await server.report({ device: 'laptop', reportId: toReportId(5) })).toMatchObject({ reason: 'no-free-place' });
            expect(room.log.statements.filter(isLayoutRead)).toEqual([]);
        });
    }, 60_000);

    postgresIt('free their place at their end and are deleted by the sweep of expired runtime state', async () => {
        await withDeadLinkPostgresRoom(Date.now() - 751_000, async (room) => {
            const [server] = room.servers;
            await room.storeNextLayout(ALICE_BESIDE_EVERYONE);
            for (const [index, name] of (['bob', 'carol', 'laptop'] as const).entries()) {
                await server.report({ device: 'phone', reportId: toReportId(index + 1), reportedSessionId: room.session(name) });
            }
            expect(await room.readReports()).toHaveLength(3);

            room.clock.nowEpochMs = Date.now();
            expect(await server.report({ device: 'laptop', reportId: toReportId(4) })).toMatchObject({ status: 'accepted' });
            expect((await room.readReports()).map((report) => report.reportId)).toEqual([4, 2, 3].map(toReportId));

            await evictExpiredRuntimeStateRows({ repository: new PSqlRuntimeStateRepository(room.sql) });
            expect((await room.readReports()).map((report) => report.reportId)).toEqual([toReportId(4)]);
        });
    }, 60_000);
});

function toVerb(statement: RecordedPostgresStatement): string | undefined {
    return statement.text.split(' ', 1)[0];
}

function toWrittenTable(statement: RecordedPostgresStatement): string | undefined {
    return /(?:insert into|update) (\w+)/u.exec(statement.text)?.[1];
}
