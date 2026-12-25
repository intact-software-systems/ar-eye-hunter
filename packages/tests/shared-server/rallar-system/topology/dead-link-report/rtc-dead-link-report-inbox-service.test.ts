import { describe, expect, it } from 'vitest';

import { GroupMutationAuthorizationError } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { resolveDeadLinkReportsOfOneEnd } from '@shared-server/rallar-system/topology/planning/dead-link/resolve-dead-link-reports-of-one-end.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { readRtcTopologyWorkEntry } from '@shared/queuebox/rtc-topology-work-entry-contract.ts';

import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import {
    createDeadLinkRoomHarness,
    DEAD_LINK_ROOM,
    DEAD_LINK_SESSION_LIFETIME_MS,
    type DeadLinkRoomHarness
} from './dead-link-room-harness.ts';
import { createLayout, toReportId, toTreeLayout } from './rtc-dead-link-report-test-fixtures.ts';

const ROOM = DEAD_LINK_ROOM;
/** Bob is everybody's neighbour; Alice's sessions and Carol are nobody else's. */
const STAR = createLayout(ROOM, 7, [
    ['bob-session', 'alice-session'],
    ['bob-session', 'alice-second-session'],
    ['bob-session', 'carol-session']
]);
const TREE = toTreeLayout(STAR, 3);
/** Alice's first session and Bob both pass messages on, over the link between them. */
const TREE_OF_TWO_RELAYS = toTreeLayout(
    createLayout(ROOM, 7, [
        ['alice-session', 'bob-session'],
        ['alice-session', 'dan-session'],
        ['alice-session', 'erin-session'],
        ['bob-session', 'alice-second-session'],
        ['bob-session', 'carol-session']
    ]),
    3
);
/** Every two players are neighbours. */
const MESH = createLayout(ROOM, 7, [
    ['alice-session', 'alice-second-session'],
    ['alice-session', 'bob-session'],
    ['alice-session', 'carol-session'],
    ['alice-second-session', 'bob-session'],
    ['alice-second-session', 'carol-session'],
    ['bob-session', 'carol-session']
]);

describe('a page\'s report of its own dead link', () => {
    it('is kept for 150 seconds from the server\'s acceptance', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);

        await room.report({});

        const acceptedAtEpochMs = room.clock.nowEpochMs;
        expect(await room.readReports()).toEqual([{
            place: 1,
            reporterPrincipalId: 'alice',
            reporterSessionId: 'alice-session',
            reportedSessionId: 'bob-session',
            reportId: toReportId(1),
            acceptedAtEpochMs,
            endsAtEpochMs: acceptedAtEpochMs + 150_000,
            reporterPresence: { generationId: 'alice-session-generation', generationVersion: acceptedAtEpochMs - 1 },
            reportedPresence: { generationId: 'bob-session-generation', generationVersion: acceptedAtEpochMs - 1 },
            replaced: null,
            revision: 0
        }]);
        expect(room.readResults()).toEqual([
            { status: 'accepted', requestId: expect.any(String), endsAtEpochMs: acceptedAtEpochMs + 150_000 }
        ]);
    });

    it('does not start again when a copy arrives, not even after its end', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({});
        const [accepted] = await room.readReports();

        room.clock.nowEpochMs += 100_000;
        await room.report({});
        room.clock.nowEpochMs += 100_000;
        await room.report({});

        expect(await room.readReports()).toEqual([accepted]);
        expect(room.readResults()).toHaveLength(1);
    });

    it('is accepted under a new id once a place is free, after it was refused for lack of one', async () => {
        const room = await createDeadLinkRoomHarness([MESH]);
        await takeEveryPlaceOfAlice(room);
        await room.report({ reportId: toReportId(4) });
        expect(room.readResults().at(-1)).toMatchObject({ status: 'refused', reason: 'no-free-place' });

        room.clock.nowEpochMs += 150_000;
        await room.report({ reportId: toReportId(4) });
        expect(room.readResults()).toHaveLength(4);
        await room.report({ reportId: toReportId(5) });

        expect(room.readResults().at(-1)).toMatchObject({ status: 'accepted' });
        expect((await room.readReports())[0]).toMatchObject({ reporterSessionId: 'alice-session', reportId: toReportId(5) });
    });

    it('is accepted again under a new id when the link is still dead at its end, and a late copy of the first changes nothing', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({ reportId: toReportId(1) });

        room.clock.nowEpochMs += 150_000;
        await room.report({ reportId: toReportId(2) });
        const second = await room.readReports();
        room.clock.nowEpochMs += 1_000;
        await room.report({ reportId: toReportId(1) });

        expect(second).toMatchObject([{ place: 1, reportId: toReportId(2), endsAtEpochMs: room.clock.nowEpochMs - 1_000 + 150_000 }]);
        expect(await room.readReports()).toEqual(second);
        expect(room.readResults()).toHaveLength(2);
    });

    it('may be repeated after the session was renewed', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({});
        const [accepted] = await room.readReports();

        await room.issueSession('alice', { sessionId: 'alice-session', accessToken: 'renewed-token' });
        await room.report({});

        expect(await room.readReports()).toEqual([accepted]);
    });

    it('is refused before it is queued when its session has expired', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        room.clock.nowEpochMs += DEAD_LINK_SESSION_LIFETIME_MS;

        await expect(room.report({})).rejects.toBeInstanceOf(GroupMutationAuthorizationError);
        expect(await room.harness.queueEntries()).toEqual([]);
    });

    it('is refused before it is queued when another session sends it, and stays free for the real reporter', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);

        await expect(room.report({ alSenderId: 'bob-session' })).rejects.toBeInstanceOf(GroupMutationAuthorizationError);
        expect(await room.harness.queueEntries()).toEqual([]);

        await room.report({});
        expect(await room.readReports()).toHaveLength(1);
    });

    it('is refused when the reported session is not live in the room', async () => {
        const gone = createLayout(ROOM, 7, [['alice-session', 'gone-session']]);
        const room = await createDeadLinkRoomHarness([gone]);

        await room.report({ reportedSessionId: 'gone-session' });

        expect(await room.readReports()).toEqual([]);
        expect(room.readResults()).toMatchObject([{ status: 'refused', reason: 'not-live-in-room' }]);
    });

    it('is refused when no layout makes the two neighbours', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);

        await room.report({ reportedSessionId: 'carol-session' });

        expect(await room.readReports()).toEqual([]);
        expect(room.readResults()).toMatchObject([{ status: 'refused', reason: 'not-neighbours' }]);
    });

    it('is accepted when only the layout just before the stored one makes the two neighbours', async () => {
        const room = await createDeadLinkRoomHarness([STAR, withoutLinkOfAlice(8)]);

        await room.report({});

        expect(await room.readReports()).toHaveLength(1);
    });

    it('is refused when only an older layout makes the two neighbours', async () => {
        const room = await createDeadLinkRoomHarness([STAR, withoutLinkOfAlice(8), withoutLinkOfAlice(9)]);

        await room.report({});

        expect(await room.readReports()).toEqual([]);
        expect(room.readResults()).toMatchObject([{ status: 'refused', reason: 'not-neighbours' }]);
    });
});

describe('the three places a user has in a room', () => {
    it('are shared by all sessions of the user, and a fourth report replaces none', async () => {
        const room = await createDeadLinkRoomHarness([MESH]);
        await takeEveryPlaceOfAlice(room);
        const taken = await room.readReports();

        await room.report({ reporterSessionId: 'alice-second-session', reportId: toReportId(4) });

        expect(taken.map((report) => report.place)).toEqual([1, 2, 3]);
        expect(await room.readReports()).toEqual(taken);
        expect(room.readResults().at(-1)).toMatchObject({ status: 'refused', reason: 'no-free-place' });
    });

    it('are not another user\'s', async () => {
        const room = await createDeadLinkRoomHarness([MESH]);
        await takeEveryPlaceOfAlice(room);

        await room.report({ reporterSessionId: 'carol-session' });

        expect((await room.readReports()).map((report) => [report.reporterPrincipalId, report.place]))
            .toEqual([['alice', 1], ['alice', 2], ['alice', 3], ['carol', 1]]);
    });

    it('stay taken when the reporting session leaves, and are free again when its reports end', async () => {
        const room = await createDeadLinkRoomHarness([MESH]);
        await takeEveryPlaceOfAlice(room);
        const taken = await room.readReports();
        await room.harness.repository.removePresenceSession({ ...ROOM, sessionId: 'alice-session' });

        room.clock.nowEpochMs += 149_999;
        await room.report({ reporterSessionId: 'alice-second-session', reportId: toReportId(4) });
        expect(room.readResults().at(-1)).toMatchObject({ status: 'refused', reason: 'no-free-place' });

        room.clock.nowEpochMs += 1;
        await room.report({ reporterSessionId: 'alice-second-session', reportId: toReportId(5) });
        expect(room.readResults().at(-1)).toMatchObject({ status: 'accepted' });
        expect((await room.readReports())[0]).toMatchObject({
            place: 1,
            reporterSessionId: 'alice-second-session',
            reportId: toReportId(5),
            replaced: { reportedSessionId: taken[0].reportedSessionId, endsAtEpochMs: taken[0].endsAtEpochMs },
            revision: 1
        });
    });

    it('are taken again by the next report of the same link, else by one that had none, else where the end is longest ago', async () => {
        const readReported = async (room: DeadLinkRoomHarness) => (await room.readReports()).map((report) => report.reportedSessionId);
        const full = await createDeadLinkRoomHarness([MESH]);
        await takeEveryPlaceOfAlice(full);
        const partlyFull = await createDeadLinkRoomHarness([MESH]);
        await partlyFull.report({ reportedSessionId: 'bob-session', reportId: toReportId(1) });
        full.clock.nowEpochMs += 150_000;
        partlyFull.clock.nowEpochMs += 150_000;

        await full.report({ reportedSessionId: 'carol-session', reportId: toReportId(4) });
        await partlyFull.report({ reportedSessionId: 'carol-session', reportId: toReportId(4) });
        expect(await readReported(full)).toEqual(['bob-session', 'carol-session', 'alice-second-session']);
        expect(await readReported(partlyFull)).toEqual(['bob-session', 'carol-session']);

        full.clock.nowEpochMs += 1_000;
        await full.report({ reportedSessionId: 'bob-session', reportId: toReportId(5) });
        full.clock.nowEpochMs += 150_000;
        await full.report({ reporterSessionId: 'alice-second-session', reportedSessionId: 'bob-session', reportId: toReportId(6) });
        expect((await full.readReports()).map((report) => report.reportId)).toEqual([toReportId(5), toReportId(4), toReportId(6)]);
    });

    it('take a second report of the same link under another id, which leaves the first one\'s end as it was', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({ reportId: toReportId(1) });
        const [first] = await room.readReports();

        room.clock.nowEpochMs += 60_000;
        await room.report({ reportId: toReportId(2) });

        expect(await room.readReports()).toEqual([
            first,
            { ...first, place: 2, reportId: toReportId(2), acceptedAtEpochMs: first.acceptedAtEpochMs + 60_000, endsAtEpochMs: first.endsAtEpochMs + 60_000 }
        ]);
    });
});

describe('a player that two users have reported', () => {
    it('is not reported again while a report of each counts, whoever sends it, and the refused report takes no place', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({});
        await room.report({ reporterSessionId: 'carol-session' });

        await room.report({ reporterSessionId: 'alice-second-session' });

        expect(room.readResults().at(-1)).toMatchObject({ status: 'refused', reason: 'already-reported-by-two-users' });
        expect((await room.readReports()).map((report) => report.reporterPrincipalId)).toEqual(['alice', 'carol']);
        expect(room.readPlanWork()).toHaveLength(4);
    });

    it('may be reported by another user however often one user has reported it', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({});
        await room.report({ reporterSessionId: 'alice-second-session', reportId: toReportId(2) });
        await room.report({ reportId: toReportId(3) });

        await room.report({ reporterSessionId: 'carol-session' });

        expect(room.readResults().map((result) => result.status)).toEqual(Array(4).fill('accepted'));
    });

    it('may be reported again when the report of one of them has ended', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({});
        room.clock.nowEpochMs += 100_000;
        await room.report({ reporterSessionId: 'carol-session' });

        room.clock.nowEpochMs += 50_000;
        await room.report({ reporterSessionId: 'alice-second-session' });

        expect(room.readResults().at(-1)).toMatchObject({ status: 'accepted' });
    });

    it.each([
        {
            broken: 'one player',
            earlier: [['alice', 'bob'], ['alice', 'carol'], ['erin', 'bob'], ['frank', 'carol'], ['bob', 'alice'], ['carol', 'alice']],
            withoutRole: ['bob-session', 'carol-session']
        },
        {
            broken: 'two players with the same neighbours',
            earlier: [
                ['alice', 'bob'],
                ['alice', 'carol'],
                ['alice', 'dan'],
                ['erin', 'bob'],
                ['erin', 'carol'],
                ['bob', 'alice'],
                ['carol', 'alice'],
                ['bob', 'erin'],
                ['carol', 'erin']
            ],
            withoutRole: ['bob-session', 'carol-session', 'dan-session']
        }
    ])(
        'is reported by a third user while no plan follows the two reports, and then no plan lets it keep the role: $broken',
        async ({ earlier, withoutRole }) => {
            const names = ['alice', 'bob', 'carol', 'dan', 'erin', 'frank'];
            const players = names.map((principalId) => ({ principalId, sessionId: `${principalId}-session` }));
            const everyLink = players.flatMap(({ sessionId }, index) => players.slice(index + 1).map((other) => [sessionId, other.sessionId] as const));
            const room = await createDeadLinkRoomHarness([createLayout(ROOM, 7, everyLink)], players);
            const readPlayersWithoutRole = async () =>
                new Set(resolveDeadLinkReportsOfOneEnd(await room.readReports()).map((report) => report.reportedSessionId));
            for (const [index, [reporter, reported]] of earlier.entries()) {
                room.clock.nowEpochMs += 10;
                await room.report({ reporterSessionId: `${reporter}-session`, reportedSessionId: `${reported}-session`, reportId: toReportId(index + 1) });
            }
            expect(await readPlayersWithoutRole()).toEqual(new Set(withoutRole));

            await room.report({ reporterSessionId: 'dan-session', reportedSessionId: 'alice-session', reportId: toReportId(20) });

            expect(await readPlayersWithoutRole()).toContain('alice-session');
            await room.report({ reporterSessionId: 'frank-session', reportedSessionId: 'alice-session', reportId: toReportId(21) });
            expect(room.readResults().at(-1)).toMatchObject({ status: 'refused', reason: 'already-reported-by-two-users' });
        }
    );

    it('may be reported again after it left and came back', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({});
        await room.report({ reporterSessionId: 'carol-session' });

        await room.rejoin('bob-session', room.clock.nowEpochMs);
        await room.report({ reporterSessionId: 'alice-second-session' });

        expect(room.readResults().at(-1)).toMatchObject({ status: 'accepted' });
    });

    it('can still report the dead link it hangs on itself, and is given another', async () => {
        const room = await createDeadLinkRoomHarness([TREE]);
        await room.useKind('tree');
        await room.report({});
        await room.report({ reporterSessionId: 'carol-session' });
        await room.runPlanWork();
        const [dead, ...others] = (await room.readLayout()).nextHopsBySessionId['bob-session'];
        expect(others).toEqual([]);

        await room.report({ reporterSessionId: dead, reportedSessionId: 'bob-session', reportId: toReportId(3) });
        expect(room.readResults().at(-1)).toMatchObject({ status: 'refused', reason: 'already-reported-by-two-users' });
        await room.report({ reporterSessionId: 'bob-session', reportedSessionId: dead });
        await room.runPlanWork();

        expect((await room.readLayout()).nextHopsBySessionId['bob-session']).not.toContain(dead);
    });
});
describe('a dead link that both ends report', () => {
    it.each([
        { when: 'before a plan has followed the first report', planned: false },
        { when: 'after a plan has followed the first report', planned: true }
    ])('gives one layout when the reports start and one when they end, if the second is judged $when', async ({ planned }) => {
        const room = await createDeadLinkRoomHarness([TREE_OF_TWO_RELAYS], [
            { principalId: 'alice', sessionId: 'alice-session' },
            { principalId: 'alice', sessionId: 'alice-second-session' },
            { principalId: 'bob', sessionId: 'bob-session' },
            { principalId: 'carol', sessionId: 'carol-session' },
            { principalId: 'dan', sessionId: 'dan-session' },
            { principalId: 'erin', sessionId: 'erin-session' }
        ]);
        await room.useKind('tree');
        await room.appointLeader({ principalId: 'bob', sessionId: 'bob-session' });
        const { version } = await room.readLayout();
        await room.report({});
        if (planned) {
            await room.runPlanWork();
        }
        const acceptedAtEpochMs = room.clock.nowEpochMs;

        room.clock.nowEpochMs += 200;
        await room.report({ reporterSessionId: 'bob-session', reportedSessionId: 'alice-session' });
        await room.runPlanWork();

        const during = await room.readLayout();
        expect(during.version).toBe(version + 1);
        expect(during.nextHopsBySessionId['bob-session']).toHaveLength(1);
        expect(during.nextHopsBySessionId['alice-session'].length).toBeGreaterThan(1);

        room.clock.nowEpochMs = acceptedAtEpochMs + 150_000;
        await room.runPlanWork();

        const after = await room.readLayout();
        expect(after.version).toBe(version + 2);
        expect(after.nextHopsBySessionId['bob-session'].length).toBeGreaterThan(1);
        // Built around its leader again, the tree follows no report, so the second one has ended too.
        expect((await room.readPlanRecords()).at(-1)).toMatchObject({ causes: ['leader-change', 'dead-link-end'] });
        room.clock.nowEpochMs += 200;
        await room.runPlanWork();
        expect(await room.readLayout()).toEqual(after);
    });

    it.each([0, -30])('counts the second report as the later one also when it is judged by a clock that is %d ms off', async (offsetMs) => {
        const room = await createDeadLinkRoomHarness([STAR]);
        room.clock.nowEpochMs += 1000;
        await room.report({});
        const firstAcceptedAtEpochMs = room.clock.nowEpochMs;

        room.clock.nowEpochMs += offsetMs;
        await room.report({ reporterSessionId: 'bob-session', reportedSessionId: 'alice-session' });

        const second = (await room.readReports()).find((report) => report.reporterSessionId === 'bob-session');
        expect(second?.acceptedAtEpochMs).toBeGreaterThan(firstAcceptedAtEpochMs);
    });

    it('takes the role from the player that reported first, once two users report that player', async () => {
        const room = await createDeadLinkRoomHarness([TREE]);
        await room.useKind('tree');
        await room.report({ reporterSessionId: 'bob-session', reportedSessionId: 'alice-session' });
        await room.runPlanWork();
        expect((await room.readLayout()).nextHopsBySessionId['alice-session']).toHaveLength(1);

        await room.report({});
        await room.report({ reporterSessionId: 'carol-session' });
        await room.runPlanWork();

        expect((await room.readLayout()).nextHopsBySessionId['bob-session']).toHaveLength(1);
    });

    it('is reported until the first of the two reports ends, and the page of the second is told so', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        await room.report({});
        const endsAtEpochMs = room.clock.nowEpochMs + 150_000;

        room.clock.nowEpochMs += 100_000;
        await room.report({ reporterSessionId: 'bob-session', reportedSessionId: 'alice-session' });

        expect(room.readResults().map((result) => 'endsAtEpochMs' in result && result.endsAtEpochMs)).toEqual([endsAtEpochMs, endsAtEpochMs]);
        expect((await room.readReports()).map((report) => report.endsAtEpochMs)).toEqual([endsAtEpochMs, endsAtEpochMs]);
    });

    it('has the full time of its own for a report by a player that someone else reported', async () => {
        const room = await createDeadLinkRoomHarness([MESH]);
        await room.report({ reporterSessionId: 'carol-session' });

        room.clock.nowEpochMs += 100;
        await room.report({ reporterSessionId: 'bob-session', reportedSessionId: 'alice-session' });

        expect((await room.readReports()).map((report) => report.endsAtEpochMs).sort())
            .toEqual([room.clock.nowEpochMs + 149_900, room.clock.nowEpochMs + 150_000]);
    });

    it('has the full time of its own for a report that a third player makes, or one that comes after the end of the first', async () => {
        const room = await createDeadLinkRoomHarness([MESH]);
        await room.report({});
        room.clock.nowEpochMs += 100;
        await room.report({ reporterSessionId: 'carol-session', reportedSessionId: 'alice-session' });
        const thirdPlayersEnd = room.clock.nowEpochMs + 150_000;
        room.clock.nowEpochMs += 149_900;
        await room.report({ reporterSessionId: 'bob-session', reportedSessionId: 'alice-session' });

        expect((await room.readReports()).slice(1).map((report) => report.endsAtEpochMs).sort())
            .toEqual([thirdPlayersEnd, room.clock.nowEpochMs + 150_000]);
    });
});

describe('the plan work of a dead-link report', () => {
    it('is queued with the acceptance, once for now and once for the end', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);

        await room.report({});

        const acceptedAtEpochMs = room.clock.nowEpochMs;
        const endsAtEpochMs = acceptedAtEpochMs + 150_000;
        const work = room.readPlanWork();
        expect(work.map((entry) => JSON.parse(readRtcTopologyWorkEntry(entry).payload.resource).data)).toMatchObject([
            { kind: 'dead-link-report', groupRef: ROOM, notBeforeEpochMs: null, publish: true },
            { kind: 'dead-link-report', groupRef: ROOM, notBeforeEpochMs: endsAtEpochMs, publish: true }
        ]);
        expect(work.map((entry) => entry.dequeueAudit.nextTs?.epochMilliseconds)).toEqual([undefined, endsAtEpochMs]);
        expect(work.map((entry) => entry.audit.expiryTs.epochMilliseconds)).toEqual([
            acceptedAtEpochMs + TEST_APP_INBOX_FINISHED_RETENTION_MS,
            endsAtEpochMs + TEST_APP_INBOX_FINISHED_RETENTION_MS
        ]);
        expect(room.countWakes()).toBe(2);
    });

    it('is not queued for a refused report or for a copy', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);

        await room.report({ reportedSessionId: 'carol-session' });
        expect(room.readPlanWork()).toEqual([]);
        expect(room.countWakes()).toBe(1);

        await room.report({});
        await room.report({});
        expect(room.readPlanWork()).toHaveLength(2);
    });

    it('is queued once when the place was lost to another report meanwhile and the report took the next', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);
        room.beforeNextTransaction(async () => await room.takePlaceOfAlice(1));

        await room.report({});

        expect((await room.readReports()).map((report) => report.place)).toEqual([1, 2]);
        expect(room.readPlanWork()).toHaveLength(2);
    });

    it('is queued apart for two reports that one session makes in the same millisecond', async () => {
        const room = await createDeadLinkRoomHarness([STAR]);

        await room.report({ reportId: toReportId(1) });
        await room.report({ reportId: toReportId(2) });

        expect(new Set(room.readPlanWork().map((entry) => entry.key.resourceId)).size).toBe(4);
    });
});

/** Alice's first session reports each of the other three players once. */
async function takeEveryPlaceOfAlice(room: DeadLinkRoomHarness): Promise<void> {
    for (const [index, reportedSessionId] of ['bob-session', 'carol-session', 'alice-second-session'].entries()) {
        await room.report({ reportedSessionId, reportId: toReportId(index + 1) });
    }
}

function withoutLinkOfAlice(version: number): RallarOverlayTopologySnapshot {
    return createLayout(ROOM, version, [
        ['alice-session', 'carol-session'],
        ['bob-session', 'alice-second-session'],
        ['bob-session', 'carol-session']
    ]);
}
