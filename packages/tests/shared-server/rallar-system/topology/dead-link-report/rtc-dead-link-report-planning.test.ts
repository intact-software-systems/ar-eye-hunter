import { describe, expect, it } from 'vitest';

import { NotReadyException } from '@shared/queuebox/resource-inbox/not-ready-exception.ts';

import { createDeadLinkRoomHarness, DEAD_LINK_ROOM } from './dead-link-room-harness.ts';
import { createLayout, toReportId } from './rtc-dead-link-report-test-fixtures.ts';

/** Bob is everybody's neighbour. */
const STAR = createLayout(DEAD_LINK_ROOM, 7, [
    ['bob-session', 'alice-session'],
    ['bob-session', 'alice-second-session'],
    ['bob-session', 'carol-session']
]);

describe('the layout of a room with a dead-link report', () => {
    it('gives the reported player one neighbour that is not the reporter, and a new version once', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);

        await room.report({});
        await room.runPlanWork();

        const layout = await room.readLayout();
        expect(layout.version).toBe(8);
        expect(layout.nextHopsBySessionId['bob-session']).toEqual(['carol-session']);
        expect(await room.readPlanRecords()).toMatchObject([{ causes: ['dead-link'], change: { kind: 'repair' } }]);
    });

    it('is planned again when the report ends, although nothing else happens in the room', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({});
        await room.runPlanWork();

        room.clock.nowEpochMs += 150_000;
        await room.runPlanWork();

        const layout = await room.readLayout();
        expect(layout.version).toBe(9);
        expect((await room.readPlanRecords()).at(-1)).toMatchObject({ causes: ['dead-link-end'], change: { kind: 'attach' } });
    });

    it('gives the player of an ended report more than its one link in a mesh', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.useMesh();
        await room.report({});
        await room.runPlanWork();
        const during = await room.readLayout();

        room.clock.nowEpochMs += 150_000;
        await room.runPlanWork();

        expect(during.nextHopsBySessionId['bob-session']).toHaveLength(1);
        expect((await room.readLayout()).nextHopsBySessionId['bob-session'].length).toBeGreaterThan(1);
    });

    it('waits for the end by the clock of the server that plans', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({});
        await room.runPlanWork();
        const end = room.readPlanWork()[1];

        room.clock.nowEpochMs += 149_000;
        const run = room.runPlanWorkEntry(end);

        await expect(run).rejects.toBeInstanceOf(NotReadyException);
        await expect(run).rejects.toMatchObject({ delayMs: 1_000 });
        expect((await room.readLayout()).version).toBe(8);
    });

    it('plans two close reports with the first work and does nothing for the second', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({ reportId: toReportId(1) });
        await room.report({ reportId: toReportId(2), reporterSessionId: 'carol-session' });

        await room.runPlanWork();

        const layout = await room.readLayout();
        expect(layout.version).toBe(8);
        expect(layout.nextHopsBySessionId['bob-session']).toEqual(['alice-second-session']);
    });

    it('is planned with the report after a crash between the acceptance and the planning', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({});

        room.clock.nowEpochMs += 60_000;
        await room.runPlanWork();

        expect((await room.readLayout()).nextHopsBySessionId['bob-session']).toEqual(['carol-session']);
    });

    it('never has the report when the whole report passed before the planning', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({});

        room.clock.nowEpochMs += 151_000;
        await room.runPlanWork();

        expect((await room.readPlanRecords()).flatMap((record) => record.causes)).not.toContain('dead-link');
    });

    it('is without the reported player when it left, and its report changes nothing for the others', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({});
        await room.leave('bob-session');

        await room.runPlanWork();

        const layout = await room.readLayout();
        expect(layout.activeSessionIds).toEqual(['alice-second-session', 'alice-session', 'carol-session']);
        expect((await room.readPlanRecords()).flatMap((record) => record.causes)).toEqual(['leave']);
    });

    it.each(
        [
            { room: 'whose replanning waits for a command', lifecycleState: 'active', replanning: 'commanded' },
            { room: 'that still connects', lifecycleState: 'connecting', replanning: 'auto' }
        ] as const
    )('stays as it is in a room $room, at the start and at the end', async ({ lifecycleState, replanning }) => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.setLifecycle(lifecycleState, replanning);

        await room.report({});
        expect(room.readResults()).toMatchObject([{ status: 'accepted' }]);
        await room.runPlanWork();
        room.clock.nowEpochMs += 150_000;
        await room.runPlanWork();

        expect(await room.readLayout()).toEqual(STAR);
    });
});
