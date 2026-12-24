import { describe, expect, it } from 'vitest';

import { RTC_DEAD_LINK_REPORTS_NAMESPACE } from '@shared-server/rallar-system/topology/dead-link-report/stored-rtc-dead-link-report.ts';
import { computeCoalescedRtcTopologyGroupRevisionWork } from '@shared-server/rallar-system/topology/replay/work/rtc-topology-coalesced-group-revision-work.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { NotReadyException } from '@shared/queuebox/resource-inbox/not-ready-exception.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { createDeadLinkRoomHarness, createDeadLinkRoomPlanning, DEAD_LINK_ROOM, type DeadLinkRoomHarness } from './dead-link-room-harness.ts';
import { createLayout, toReportId, toTreeLayout } from './rtc-dead-link-report-test-fixtures.ts';

/** Bob is everybody's neighbour. */
const STAR = createLayout(DEAD_LINK_ROOM, 7, [
    ['bob-session', 'alice-session'],
    ['bob-session', 'alice-second-session'],
    ['bob-session', 'carol-session']
]);
const TREE = toTreeLayout(STAR, 3);
const LARGER_TREE_PLAYERS = [
    { principalId: 'alice', sessionId: 'alice-session' },
    { principalId: 'alice', sessionId: 'alice-second-session' },
    { principalId: 'bob', sessionId: 'bob-session' },
    { principalId: 'carol', sessionId: 'carol-session' },
    { principalId: 'dan', sessionId: 'dan-session' },
    { principalId: 'erin', sessionId: 'erin-session' }
];
const LARGER_TREE = toTreeLayout(
    createLayout(DEAD_LINK_ROOM, 7, [
        ['bob-session', 'alice-session'],
        ['bob-session', 'alice-second-session'],
        ['bob-session', 'carol-session'],
        ['carol-session', 'dan-session'],
        ['carol-session', 'erin-session']
    ]),
    3
);
const RING_PLAYERS = ['alice', 'bob', 'carol', 'dan', 'erin', 'frank'].map((name) => ({ principalId: name, sessionId: `${name}-session` }));
/** Every player has two links, and a place for a third. */
const MESH_RING: RallarOverlayTopologySnapshot = {
    ...createLayout(
        DEAD_LINK_ROOM,
        7,
        RING_PLAYERS.map(({ sessionId }, index) => [sessionId, RING_PLAYERS[(index + 1) % RING_PLAYERS.length].sessionId])
    ),
    topology: 'mesh',
    degreeLimit: 3
};
const BOB = { principalId: 'bob', sessionId: 'bob-session' };

describe('the layout of a room with a dead-link report', () => {
    it('gives the reported player one neighbour that is not the reporter, and a new version once', async () => {
        const room = await createTreeRoom();

        await room.report({});
        await room.runPlanWork();

        const layout = await room.readLayout();
        expect(layout.version).toBe(8);
        expect(layout.nextHopsBySessionId['bob-session']).toEqual(['carol-session']);
        expect(await room.readPlanRecords()).toMatchObject([{ causes: ['dead-link'], change: { kind: 'repair' } }]);
    });

    it('is planned again when the report ends, although nothing else happens in the room', async () => {
        const room = await createTreeRoomLedByBob();
        await room.report({});
        await room.runPlanWork();

        room.clock.nowEpochMs += 150_000;
        await room.runPlanWork();

        const layout = await room.readLayout();
        expect(layout.version).toBe(9);
        expect(layout.nextHopsBySessionId['bob-session']).toEqual(TREE.nextHopsBySessionId['bob-session']);
        expect((await room.readPlanRecords()).at(-1)).toMatchObject({ causes: ['leader-change', 'dead-link-end'], change: { kind: 'reshape' } });
    });

    it('waits for the end by the clock of the server that plans', async () => {
        const room = await createTreeRoom();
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
        const room = await createTreeRoom();
        await room.report({ reportId: toReportId(1) });
        await room.report({ reportId: toReportId(2), reporterSessionId: 'carol-session' });

        await room.runPlanWork();

        const layout = await room.readLayout();
        expect(layout.version).toBe(8);
        expect(layout.nextHopsBySessionId['bob-session']).toEqual(['alice-second-session']);
    });

    it('is planned with the report after a crash between the acceptance and the planning', async () => {
        const room = await createTreeRoom();
        await room.report({});

        room.clock.nowEpochMs += 60_000;
        await room.runPlanWork();

        expect((await room.readLayout()).nextHopsBySessionId['bob-session']).toEqual(['carol-session']);
    });

    it('never has the report when the whole report passed before the planning', async () => {
        const room = await createTreeRoom();
        await room.report({});

        room.clock.nowEpochMs += 151_000;
        await room.runPlanWork();

        expect((await room.readPlanRecords()).flatMap((record) => record.causes)).not.toContain('dead-link');
    });

    it('is without the reported player when it left, and its report changes nothing for the others', async () => {
        const room = await createTreeRoom();
        await room.report({});
        await room.leave('bob-session');

        await room.runPlanWork();

        const layout = await room.readLayout();
        expect(layout.activeSessionIds).toEqual(['alice-second-session', 'alice-session', 'carol-session']);
        expect((await room.readPlanRecords()).flatMap((record) => record.causes)).toEqual(['leave']);
    });

    it('says that a report ended when the reported player is given another link although one more report about it still counts', async () => {
        const room = await createTreeRoom();
        await room.leave('alice-second-session');
        await room.report({ reporterSessionId: 'carol-session' });
        room.clock.nowEpochMs += 60_000;
        await room.report({});
        await room.runPlanWork();
        const during = await room.readLayout();

        room.clock.nowEpochMs += 90_000;
        await room.runPlanWork();

        const after = await room.readLayout();
        expect(after.nextHopsBySessionId['bob-session']).not.toEqual(during.nextHopsBySessionId['bob-session']);
        expect(after.nextHopsBySessionId['bob-session']).toHaveLength(1);
        expect((await room.readPlanRecords()).at(-1)).toMatchObject({ causes: ['dead-link-end'] });
    });

    it.each(['startLeaving', 'leave'] as const)('says only that the reported player leaves, when the room knows it from %s', async (departure) => {
        const room = await createTreeRoom();
        await room.report({});
        await room.runPlanWork();

        await room[departure]('bob-session');
        room.clock.nowEpochMs += 150_000;
        await room.runPlanWork();

        expect((await room.readLayout()).activeSessionIds).not.toContain('bob-session');
        expect((await room.readPlanRecords()).at(-1)).toMatchObject({ causes: ['leave'] });
    });

    it('stays, and is published no second time, when the reported player already had one link to another', async () => {
        const room = await createTreeRoom();
        await room.report({});
        await room.runPlanWork();
        const layout = await room.readLayout();

        room.clock.nowEpochMs += 1_000;
        await room.report({ reporterSessionId: 'alice-second-session', reportId: toReportId(2) });
        await room.runPlanWork();

        expect(await room.readLayout()).toEqual(layout);
        expect(await room.readPlanRecords()).toHaveLength(1);
    });

    it.each([1, 1_000, 10_000])('is not followed again by a server whose clock is %i ms behind the one that planned its end', async (behindMs) => {
        const room = await createTreeRoomLedByBob();
        await room.report({});
        await room.runPlanWork();
        room.clock.nowEpochMs += 150_000;
        await room.runPlanWork();
        const ended = await room.readLayout();
        const behind = createDeadLinkRoomPlanning(room.harness, { nowEpochMs: room.clock.nowEpochMs - behindMs });

        await room.report({ reporterSessionId: 'bob-session', reportedSessionId: ended.nextHopsBySessionId['bob-session'][0] });
        await behind.runPlanWorkEntry(room.readPlanWork().at(-2)!);

        expect((await room.readLayout()).nextHopsBySessionId['bob-session'].length).toBeGreaterThan(1);
        expect((await room.readPlanRecords()).at(-1)).toMatchObject({ causes: ['dead-link'] });
    });

    it('leaves the row of the input fingerprint with the exact fields that a process from before reports accepts', async () => {
        const room = await createTreeRoom();
        await room.report({});
        await room.runPlanWork();

        expect(JSON.parse((await room.readFingerprintRow())!)).toEqual({
            groupRef: DEAD_LINK_ROOM,
            fingerprint: expect.stringMatching(/^sha256:[0-9a-f]{64}$/u)
        });
    });

    it('keeps its version in a mesh when a report is accepted, repeated and ends', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.useKind('mesh');
        await room.report({});
        await room.runPlanWork();
        const mesh = await room.readLayout();
        expect(mesh.topology).toBe('mesh');
        expect(mesh.nextHopsBySessionId['bob-session'].length).toBeGreaterThan(1);

        room.clock.nowEpochMs += 1_000;
        await room.report({ reporterSessionId: 'bob-session', reportedSessionId: mesh.nextHopsBySessionId['bob-session'][0] });
        await room.runPlanWork();
        room.clock.nowEpochMs += 165_000;
        await room.runPlanWork();
        await room.report({ reportId: toReportId(2), reportedSessionId: mesh.nextHopsBySessionId['alice-session'][0] });
        await room.runPlanWork();

        expect(room.readResults().map((result) => result.status)).toEqual(['accepted', 'accepted', 'accepted']);
        expect((await room.readLayout()).version).toBe(mesh.version);
    });

    it('gives a player of a mesh a new link when it answers the last of the reports that its two links are dead', async () => {
        const room = await createDeadLinkRoomHarness([MESH_RING], RING_PLAYERS);
        await room.useKind('mesh');
        const reports = [['alice', 'bob'], ['carol', 'bob'], ['bob', 'alice'], ['bob', 'carol']];

        for (const [index, [reporter, reported]] of reports.entries()) {
            room.clock.nowEpochMs += 500;
            await room.report({
                reporterSessionId: `${reporter}-session`,
                reportedSessionId: `${reported}-session`,
                reportId: toReportId(index + 1)
            });
            await room.runPlanWork();
        }

        const { nextHopsBySessionId } = await room.readLayout();
        expect(nextHopsBySessionId['bob-session'].filter((nextHop) => !['alice-session', 'carol-session'].includes(nextHop))).toHaveLength(1);
    });

    describe('in a tree whose leader was reported and had one link', () => {
        it.each([0, 1, 10_000])(
            'gives the links back also when the server that planned with the report was %i ms behind the one that accepted it',
            async (behindMs) => {
                const room = await createTreeRoomLedByBob();
                await room.report({});
                const behind = createDeadLinkRoomPlanning(room.harness, { nowEpochMs: room.clock.nowEpochMs - behindMs });
                await behind.runPlanWorkEntry(room.readPlanWork()[0]);
                expect((await room.readLayout()).nextHopsBySessionId['bob-session']).toHaveLength(1);

                room.clock.nowEpochMs += 150_000;
                await room.runPlanWorkEntry(room.readPlanWork()[1]);

                expect((await room.readLayout()).nextHopsBySessionId['bob-session'].length).toBeGreaterThan(1);
                expect((await room.readPlanRecords()).at(-1)).toMatchObject({ causes: ['leader-change', 'dead-link-end'] });
            }
        );

        it('keeps them when a server that is a second behind plans two changes just after the end', async () => {
            const room = await createLargerTreeRoomLedByBob();
            await room.report({ reporterSessionId: 'alice-second-session' });
            room.clock.nowEpochMs += 2_000;
            await room.report({});
            const [firstChange, secondChange, start, end] = room.readPlanWork();
            await room.runPlanWorkEntry(start);
            expect((await room.readLayout()).nextHopsBySessionId['bob-session']).toHaveLength(1);
            room.clock.nowEpochMs += 150_000;
            await room.runPlanWorkEntry(end);

            const behind = createDeadLinkRoomPlanning(room.harness, { nowEpochMs: room.clock.nowEpochMs - 1_000 });
            await room.leave('dan-session');
            await behind.runPlanWorkEntry(firstChange);
            await room.leave('erin-session');
            await behind.runPlanWorkEntry(secondChange);

            const layout = await room.readLayout();
            expect(layout.version).toBe(11);
            expect(layout.nextHopsBySessionId['bob-session']).toEqual(['alice-second-session', 'carol-session']);
        });

        it('follows a report at once, and takes the time of its own clock, after a server an hour ahead made the layout', async () => {
            const room = await createDeadLinkRoomHarness([STAR]);
            const ahead = createDeadLinkRoomPlanning(room.harness, { nowEpochMs: room.clock.nowEpochMs + 3_600_000 });
            await room.useKind('tree');
            await room.appointLeader(BOB);
            await room.report({});
            await ahead.runPlanWorkEntry(room.readPlanWork()[0]);
            const layoutOfAhead = await room.readLayout();
            expect(layoutOfAhead.updatedAtEpochMs).toBe(room.clock.nowEpochMs + 3_600_000);
            expect(layoutOfAhead.nextHopsBySessionId['bob-session']).toHaveLength(3);

            await room.report({ reporterSessionId: 'carol-session' });
            await room.runPlanWorkEntry(room.readPlanWork()[2]);

            const layout = await room.readLayout();
            expect(layout.nextHopsBySessionId['bob-session']).toHaveLength(1);
            expect(layout.updatedAtEpochMs).toBe(room.clock.nowEpochMs);
        });

        it('gives the links back when the work for the end runs minutes late', async () => {
            const room = await createTreeRoomLedByBob();
            await room.report({});
            await room.runPlanWork();

            room.clock.nowEpochMs += 150_000 + 5 * 60_000;
            await room.harness.runtimeRepository.deleteExpired(RTC_DEAD_LINK_REPORTS_NAMESPACE);
            await room.runPlanWork();

            expect((await room.readLayout()).nextHopsBySessionId['bob-session'].length).toBeGreaterThan(1);
            expect((await room.readPlanRecords()).at(-1)).toMatchObject({ causes: ['leader-change', 'dead-link-end'] });
        });

        it('gives the links back when a new report took the place before the work for the end ran', async () => {
            const room = await createLargerTreeRoomLedByBob();
            await room.report({});
            await room.runPlanWork();
            const { nextHopsBySessionId } = await room.readLayout();
            await room.takePlaceOfAlice(2, 'alice-session');
            await room.takePlaceOfAlice(3, 'alice-session');

            room.clock.nowEpochMs += 150_000;
            const reportedSessionId = nextHopsBySessionId['alice-second-session'][0];
            await room.report({ reporterSessionId: 'alice-second-session', reportedSessionId, reportId: toReportId(2) });
            expect((await room.readReports()).map((report) => report.reportedSessionId)).not.toContain('bob-session');
            await room.runPlanWork();

            expect((await room.readLayout()).nextHopsBySessionId['bob-session'].length).toBeGreaterThan(1);
            expect((await room.readPlanRecords()).at(-1)).toMatchObject({ causes: ['dead-link', 'dead-link-end'] });
        });

        it.each(['alice-session', 'bob-session'])('gives the links back when %s left and is back before the end', async (sessionId) => {
            const room = await createTreeRoomLedByBob();
            await room.report({});
            await room.runPlanWork();

            await room.rejoin(sessionId, room.clock.nowEpochMs + 1);
            room.clock.nowEpochMs += 150_000;
            await room.runPlanWork();

            expect((await room.readLayout()).nextHopsBySessionId['bob-session'].length).toBeGreaterThan(1);
            expect((await room.readPlanRecords()).at(-1)).toMatchObject({ causes: ['leader-change', 'dead-link-end'] });
        });
    });

    describe.each([{ player: 'reporter', sessionId: 'alice-session' }, { player: 'reported player', sessionId: 'bob-session' }])(
        'when the $player comes back under its session id within the report\'s time',
        ({ sessionId }) => {
            it.each([-10_000, 0, 10_000])('no longer follows the report, whatever the clock that saw it return (%i ms)', async (aheadMs) => {
                const room = await createTreeRoom();
                await room.report({});

                await room.rejoin(sessionId, room.clock.nowEpochMs + aheadMs);
                await room.runPlanWork();

                expect((await room.readLayout()).nextHopsBySessionId['bob-session']).toEqual(TREE.nextHopsBySessionId['bob-session']);
                expect((await room.readPlanRecords()).flatMap((record) => record.causes)).not.toContain('dead-link');
            });
        }
    );

    it('follows the report while the two players only stay', async () => {
        const room = await createTreeRoom();
        await room.report({});

        room.clock.nowEpochMs += 60_000;
        await room.heartbeat('alice-session');
        await room.heartbeat('bob-session');
        await room.runPlanWork();

        expect((await room.readLayout()).nextHopsBySessionId['bob-session']).toEqual(['carol-session']);
    });

    it('follows a report of players that connected on a server whose clock was ahead', async () => {
        const room = await createTreeRoom();
        await room.rejoin('bob-session', room.clock.nowEpochMs + 1_000);
        room.clock.nowEpochMs += 1_000;
        await room.report({});

        room.clock.nowEpochMs -= 1_000;
        await room.runPlanWork();

        expect((await room.readLayout()).nextHopsBySessionId['bob-session']).toEqual(['carol-session']);
    });

    it.each(
        [
            { room: 'whose replanning waits for a command', lifecycleState: 'active', replanning: 'commanded' },
            { room: 'that still connects', lifecycleState: 'connecting', replanning: 'auto' }
        ] as const
    )('stays as it is in a room $room, at the start and at the end', async ({ lifecycleState, replanning }) => {
        const room = await createTreeRoom();
        await room.setLifecycle(lifecycleState, replanning);

        await room.report({});
        expect(room.readResults()).toMatchObject([{ status: 'accepted' }]);
        await room.runPlanWork();
        room.clock.nowEpochMs += 150_000;
        await room.runPlanWork();

        expect(await room.readLayout()).toEqual(TREE);
    });

    it('has the links back with the first command after its room was held, also while the report still runs', async () => {
        const room = await createTreeRoomLedByBob();
        await room.report({});
        await room.runPlanWork();
        expect((await room.readLayout()).nextHopsBySessionId['bob-session']).toHaveLength(1);
        await room.setLifecycle('active', 'commanded');

        room.clock.nowEpochMs += 60_000;
        await room.runPlanWorkEntry(await createCommandedPlanWork(room, 'first-command'));
        const layout = await room.readLayout();
        room.clock.nowEpochMs += 1_000;
        await room.runPlanWorkEntry(await createCommandedPlanWork(room, 'second-command'));

        expect(layout.nextHopsBySessionId['bob-session'].length).toBeGreaterThan(1);
        expect((await room.readLayout()).nextHopsBySessionId).toEqual(layout.nextHopsBySessionId);
    });
});

async function createTreeRoom(): Promise<DeadLinkRoomHarness> {
    const room = await createDeadLinkRoomHarness([TREE]);
    await room.useKind('tree');
    return room;
}

/** The end of a report about Bob shows in the layout: the tree is built around its leader again. */
async function createTreeRoomLedByBob(): Promise<DeadLinkRoomHarness> {
    const room = await createTreeRoom();
    await room.appointLeader(BOB);
    return room;
}

/** The same with two more players, Dan and Erin, behind Carol. */
async function createLargerTreeRoomLedByBob(): Promise<DeadLinkRoomHarness> {
    const room = await createDeadLinkRoomHarness([LARGER_TREE], LARGER_TREE_PLAYERS);
    await room.useKind('tree');
    await room.appointLeader(BOB);
    return room;
}

async function createCommandedPlanWork(room: DeadLinkRoomHarness, traceId: string): Promise<ResourceEntry> {
    const group = await room.harness.repository.readSnapshot(DEAD_LINK_ROOM);
    const { entry } = computeCoalescedRtcTopologyGroupRevisionWork({
        traceId,
        aggregateRef: DEAD_LINK_ROOM,
        groupSnapshot: group!,
        origin: 'commanded',
        requestedAtEpochMs: room.clock.nowEpochMs,
        expireAtEpochMs: room.clock.nowEpochMs + 3_600_000,
        timing: { window: { debounceMs: 0, maxWaitMs: 0 }, replanNotBeforeEpochMs: null, expectedMembersArrived: false, sessionDrainStarted: false },
        senderId: 'dead-link-command',
        previousEntry: null
    }).entryWrite;
    // The room has one row for its commands; under a key of its own the second one needs no wait for the first to be deleted.
    return { ...entry, key: { ...entry.key, resourceId: `${entry.key.resourceId}:${traceId}` } };
}
