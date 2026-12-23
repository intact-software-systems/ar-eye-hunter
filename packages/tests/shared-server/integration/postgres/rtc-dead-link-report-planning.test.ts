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
