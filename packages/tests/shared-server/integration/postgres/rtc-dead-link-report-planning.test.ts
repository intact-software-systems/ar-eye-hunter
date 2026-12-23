import { describe, expect, it } from 'vitest';

import { toReportId } from '../../rallar-system/topology/dead-link-report/rtc-dead-link-report-test-fixtures.ts';
import { withDeadLinkPostgresRoom, type DeadLinkPostgresRoom } from './test-support/postgres-dead-link-room.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

describe('Postgres planning of a room with dead-link reports on two servers', () => {
    postgresIt('ends in the layout with the report that was accepted while another server planned without it', async () => {
        await withDeadLinkPostgresRoom(Date.now(), async (room) => {
            const [first, second] = room.servers;
            await planUnchangedRoom(room);
            const hold = second.holdBeforeNextPlanWrite();
            const planWithoutReport = second.plan();
            await hold.reached;

            await first.report({ device: 'phone', reportId: toReportId(1) });
            await first.plan();
            const withReport = await room.readLayout();
            hold.release();
            await planWithoutReport;
            await planLater(room);

            expect(withReport.nextHopsBySessionId[room.session('bob')]).toEqual([room.session('carol')]);
            expect(await room.readLayout()).toEqual(withReport);
        });
    }, 15_000);

    postgresIt('ends in the layout with the report that another server planned between two reads of a plan', async () => {
        await withDeadLinkPostgresRoom(Date.now(), async (room) => {
            const [first, second] = room.servers;
            await planUnchangedRoom(room);
            const hold = second.holdBetweenNextPlanReads();
            const planWithEarlierRead = second.plan();
            await hold.reached;

            await first.report({ device: 'phone', reportId: toReportId(1) });
            await first.plan();
            const withReport = await room.readLayout();
            hold.release();
            await planWithEarlierRead;
            await planLater(room);

            expect(withReport.nextHopsBySessionId[room.session('bob')]).toEqual([room.session('carol')]);
            expect(await room.readLayout()).toEqual(withReport);
        });
    }, 15_000);

    postgresIt('gives the links back at the end although that server wrote after the layout with the report', async () => {
        await withDeadLinkPostgresRoom(Date.now(), async (room) => {
            const [first, second] = room.servers;
            await planUnchangedRoom(room);
            const beforeReport = await room.readLayout();
            const hold = second.holdBeforeNextPlanWrite();
            const planWithoutReport = second.plan();
            await hold.reached;
            await first.report({ device: 'phone', reportId: toReportId(1) });
            await first.plan();
            const withReport = await room.readLayout();
            hold.release();
            await planWithoutReport;
            await planLater(room);

            await room.letTimePass(150_000);
            await second.plan();

            const layout = await room.readLayout();
            expect(layout.version).toBe(withReport.version + 1);
            expect(layout.nextHopsBySessionId).toEqual(beforeReport.nextHopsBySessionId);
        });
    }, 15_000);

    postgresIt('ends with both of two reports that two servers accept and plan at the same moment', async () => {
        await withDeadLinkPostgresRoom(Date.now(), async (room) => {
            const [first, second] = room.servers;
            await first.report({ device: 'phone', reportId: toReportId(1) });
            const hold = first.holdBeforeNextPlanWrite();
            const firstPlan = first.plan();
            await hold.reached;

            await second.report({ device: 'laptop', reportId: toReportId(2), reportedSessionId: room.session('bob') });
            await second.plan();
            hold.release();
            await firstPlan;
            await planLater(room);

            const layout = await room.readLayout();
            expect(layout.version).toBe(8);
            expect(layout.nextHopsBySessionId[room.session('bob')]).toEqual([room.session('carol')]);
        });
    }, 15_000);

    postgresIt('takes the reports of both ends of a link while the plan of the first one is not stored, and changes the layout twice', async () => {
        await withDeadLinkPostgresRoom(Date.now(), async (room) => {
            const [first, second] = room.servers;
            const bob = room.session('bob');
            await first.report({ device: 'phone', reportId: toReportId(1) });
            const hold = first.holdBeforeNextPlanWrite();
            const firstPlan = first.plan();
            await hold.reached;

            const otherEnd = await second.report({ device: 'bob', reportId: toReportId(1), reportedSessionId: room.session('phone') });
            hold.release();
            await firstPlan;
            await planLater(room);

            expect(otherEnd.status).toBe('accepted');
            const layout = await room.readLayout();
            expect(layout.version).toBe(9);
            expect(layout.nextHopsBySessionId[bob]).toHaveLength(1);
            expect(layout.nextHopsBySessionId[room.session('phone')]).toHaveLength(1);
        });
    }, 15_000);

    postgresIt('plans again without the dead link when a round-trip refresh had read the room before the report', async () => {
        await withDeadLinkPostgresRoom(Date.now(), async (room) => {
            const [first, second] = room.servers;
            await room.enqueueMembershipPlan();
            await planLater(room);
            await room.storeNextLayout([['carol', 'phone'], ['carol', 'laptop'], ['carol', 'bob'], ['phone', 'laptop']]);
            const withoutDeadLink = await room.readLayout();
            await room.enqueueRttRefresh();
            const hold = second.holdBeforeNextPlanWrite();
            const refreshWithoutReport = second.plan();
            await hold.reached;

            await first.report({ device: 'phone', reportId: toReportId(1) });
            await first.plan();
            expect(await room.readLayout()).toEqual(withoutDeadLink);
            hold.release();
            await refreshWithoutReport;
            await planLater(room);

            expect((await room.readLayout()).nextHopsBySessionId[room.session('bob')]).toHaveLength(1);
        });
    }, 15_000);
});

/** The room is planned, then gets a change that alters what its plan is made from but not the plan. */
async function planUnchangedRoom(room: DeadLinkPostgresRoom): Promise<void> {
    await room.enqueueMembershipPlan();
    await planLater(room);
    await room.changeUnusedThreshold();
    await room.enqueueMembershipPlan();
    await room.letTimePass(10_000);
}

/** A work that lost a race comes back after a delay. */
async function planLater(room: DeadLinkPostgresRoom): Promise<void> {
    await room.letTimePass(10_000);
    await room.servers[1].plan();
}
