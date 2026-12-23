import { describe, expect, it } from 'vitest';

import { GroupMutationAuthorizationError } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import type { RtcDeadLinkReportResult } from '@shared-server/rallar-system/topology/dead-link-report/compute-rtc-dead-link-report.ts';
import { RtcDeadLinkReportInboxService } from '@shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-inbox-service.ts';
import {
    decodeStoredRtcDeadLinkReport,
    RTC_DEAD_LINK_REPORTS_NAMESPACE,
    type StoredRtcDeadLinkReport
} from '@shared-server/rallar-system/topology/dead-link-report/stored-rtc-dead-link-report.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import type { RtcDeadLinkReportRequest } from '@shared/rtc/rtc-dead-link-report-request.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { authSession } from '../../group-state/group-state-test-runtime.ts';
import {
    createAuthorityHarness,
    createResilience,
    SCOPE,
    type AuthorityHarness
} from '../../group-state/inbox/group-state-inbox-test-runtime.ts';
import {
    createLayout,
    createReportRepository,
    seedDeadLinkRoom,
    seedLayouts,
    toReportId
} from './rtc-dead-link-report-test-fixtures.ts';

const ROOM = { ...SCOPE, groupId: 'dead-link-room' };
const PLAYERS = [
    { principalId: 'alice', sessionId: 'alice-session' },
    { principalId: 'alice', sessionId: 'alice-second-session' },
    { principalId: 'bob', sessionId: 'bob-session' },
    { principalId: 'carol', sessionId: 'carol-session' }
];
const SESSION_LIFETIME_MS = 3_600_000;
/** Bob is everybody's neighbour; Alice's sessions and Carol are nobody else's. */
const STAR = createLayout(ROOM, 7, [
    ['bob-session', 'alice-session'],
    ['bob-session', 'alice-second-session'],
    ['bob-session', 'carol-session']
]);

describe('a page\'s report of its own dead link', () => {
    it('is kept for 150 seconds from the server\'s acceptance', async () => {
        const room = await createRoomHarness([STAR]);

        await room.report({});

        const acceptedAtEpochMs = room.clock.nowEpochMs;
        expect(await room.readReports()).toEqual([{
            place: 1,
            reporterPrincipalId: 'alice',
            reporterSessionId: 'alice-session',
            reportedSessionId: 'bob-session',
            reportId: toReportId(1),
            acceptedAtEpochMs,
            endsAtEpochMs: acceptedAtEpochMs + 150_000
        }]);
        expect(room.readResults()).toEqual([
            { status: 'accepted', requestId: expect.any(String), endsAtEpochMs: acceptedAtEpochMs + 150_000 }
        ]);
    });

    it('does not start again when a copy arrives, not even after its end', async () => {
        const room = await createRoomHarness([STAR]);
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
        const room = await createRoomHarness([STAR]);
        for (const ordinal of [1, 2, 3]) {
            await room.report({ reporterSessionId: 'alice-second-session', reportId: toReportId(ordinal) });
        }
        await room.report({ reportId: toReportId(1) });
        expect(room.readResults().at(-1)).toMatchObject({ status: 'refused', reason: 'no-free-place' });

        room.clock.nowEpochMs += 150_000;
        await room.report({ reportId: toReportId(1) });
        expect(room.readResults()).toHaveLength(4);
        await room.report({ reportId: toReportId(2) });

        expect(room.readResults().at(-1)).toMatchObject({ status: 'accepted' });
        expect((await room.readReports())[0]).toMatchObject({ reporterSessionId: 'alice-session', reportId: toReportId(2) });
    });

    it('is accepted again under a new id when the link is still dead at its end, and a late copy of the first changes nothing', async () => {
        const room = await createRoomHarness([STAR]);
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
        const room = await createRoomHarness([STAR]);
        await room.report({});
        const [accepted] = await room.readReports();

        await room.issueSession('alice', { sessionId: 'alice-session', accessToken: 'renewed-token' });
        await room.report({});

        expect(await room.readReports()).toEqual([accepted]);
    });

    it('is refused before it is queued when its session has expired', async () => {
        const room = await createRoomHarness([STAR]);
        room.clock.nowEpochMs += SESSION_LIFETIME_MS;

        await expect(room.report({})).rejects.toBeInstanceOf(GroupMutationAuthorizationError);
        expect(await room.harness.queueEntries()).toEqual([]);
    });

    it('is refused before it is queued when another session sends it, and stays free for the real reporter', async () => {
        const room = await createRoomHarness([STAR]);

        await expect(room.report({ alSenderId: 'bob-session' })).rejects.toBeInstanceOf(GroupMutationAuthorizationError);
        expect(await room.harness.queueEntries()).toEqual([]);

        await room.report({});
        expect(await room.readReports()).toHaveLength(1);
    });

    it('is refused when the reported session is not live in the room', async () => {
        const gone = createLayout(ROOM, 7, [['alice-session', 'gone-session']]);
        const room = await createRoomHarness([gone]);

        await room.report({ reportedSessionId: 'gone-session' });

        expect(await room.readReports()).toEqual([]);
        expect(room.readResults()).toMatchObject([{ status: 'refused', reason: 'not-live-in-room' }]);
    });

    it('is refused when no layout makes the two neighbours', async () => {
        const room = await createRoomHarness([STAR]);

        await room.report({ reportedSessionId: 'carol-session' });

        expect(await room.readReports()).toEqual([]);
        expect(room.readResults()).toMatchObject([{ status: 'refused', reason: 'not-neighbours' }]);
    });

    it('is accepted when only the layout just before the stored one makes the two neighbours', async () => {
        const room = await createRoomHarness([STAR, withoutLinkOfAlice(8)]);

        await room.report({});

        expect(await room.readReports()).toHaveLength(1);
    });

    it('is refused when only an older layout makes the two neighbours', async () => {
        const room = await createRoomHarness([STAR, withoutLinkOfAlice(8), withoutLinkOfAlice(9)]);

        await room.report({});

        expect(await room.readReports()).toEqual([]);
        expect(room.readResults()).toMatchObject([{ status: 'refused', reason: 'not-neighbours' }]);
    });
});

describe('the three places a user has in a room', () => {
    it('are shared by all sessions of the user, and a fourth report replaces none', async () => {
        const room = await createRoomHarness([STAR]);
        await room.report({ reportId: toReportId(1) });
        await room.report({ reportId: toReportId(2) });
        await room.report({ reporterSessionId: 'alice-second-session' });
        const taken = await room.readReports();

        await room.report({ reporterSessionId: 'alice-second-session', reportId: toReportId(2) });

        expect(taken.map((report) => report.place)).toEqual([1, 2, 3]);
        expect(await room.readReports()).toEqual(taken);
        expect(room.readResults().at(-1)).toMatchObject({ status: 'refused', reason: 'no-free-place' });
    });

    it('are not another user\'s', async () => {
        const room = await createRoomHarness([STAR]);
        for (const ordinal of [1, 2, 3]) {
            await room.report({ reportId: toReportId(ordinal) });
        }

        await room.report({ reporterSessionId: 'carol-session' });

        expect((await room.readReports()).map((report) => [report.reporterPrincipalId, report.place]))
            .toEqual([['alice', 1], ['alice', 2], ['alice', 3], ['carol', 1]]);
    });

    it('stay taken when the reporting session leaves, and are free again when its reports end', async () => {
        const room = await createRoomHarness([STAR]);
        for (const ordinal of [1, 2, 3]) {
            await room.report({ reportId: toReportId(ordinal) });
        }
        await room.harness.repository.removePresenceSession({ ...ROOM, sessionId: 'alice-session' });

        room.clock.nowEpochMs += 149_999;
        await room.report({ reporterSessionId: 'alice-second-session', reportId: toReportId(1) });
        expect(room.readResults().at(-1)).toMatchObject({ status: 'refused', reason: 'no-free-place' });

        room.clock.nowEpochMs += 1;
        await room.report({ reporterSessionId: 'alice-second-session', reportId: toReportId(2) });
        expect(room.readResults().at(-1)).toMatchObject({ status: 'accepted' });
        expect((await room.readReports())[0]).toMatchObject({
            place: 1,
            reporterSessionId: 'alice-second-session',
            reportId: toReportId(2)
        });
    });

    it('take a second report of the same link under another id, which leaves the first one\'s end as it was', async () => {
        const room = await createRoomHarness([STAR]);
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

interface ReportOverrides extends Partial<Omit<RtcDeadLinkReportRequest, 'groupRef'>> {
    readonly alSenderId?: string;
}

interface RoomHarness {
    readonly harness: AuthorityHarness;
    readonly clock: { nowEpochMs: number; };
    issueSession(principalId: string, session: Readonly<{ sessionId: string; accessToken: string; }>): Promise<void>;
    /** Alice's first session reports Bob for the first time, but for what the case changes. */
    report(overrides: ReportOverrides): Promise<void>;
    readReports(): Promise<readonly StoredRtcDeadLinkReport[]>;
    readResults(): readonly RtcDeadLinkReportResult[];
}

async function createRoomHarness(layouts: readonly RallarOverlayTopologySnapshot[]): Promise<RoomHarness> {
    const clock = { nowEpochMs: Date.now() };
    const harness = await createAuthorityHarness(['alice', 'bob', 'carol']);
    harness.runtimeRepository.nowEpochMs = () => clock.nowEpochMs;
    const issueSession: RoomHarness['issueSession'] = async (principalId, session) => {
        const issued = authSession({ clientId: principalId, ...session, nowEpochMs: clock.nowEpochMs });
        await harness.authSessions.putSession({ ...issued, expiresAtEpochMs: clock.nowEpochMs + SESSION_LIFETIME_MS });
    };
    for (const { principalId, sessionId } of PLAYERS) {
        await issueSession(principalId, { sessionId, accessToken: `${sessionId}-token` });
    }
    await seedDeadLinkRoom({ groups: harness.repository, groupRef: ROOM, players: PLAYERS, nowEpochMs: clock.nowEpochMs });
    await seedLayouts(harness.runtimeRepository, layouts);
    const service = createReportService(harness, clock);
    return {
        harness,
        clock,
        issueSession,
        report: async ({ alSenderId, ...overrides }) => {
            const request = {
                groupRef: ROOM,
                reporterSessionId: 'alice-session',
                reportedSessionId: 'bob-session',
                reportId: toReportId(1),
                ...overrides
            };
            await service.enqueue({ request, alSenderId: alSenderId ?? request.reporterSessionId, traceId: 'trace-dead-link' });
            await harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createResilience());
        },
        readReports: async () => (await harness.runtimeRepository.findAllEntries(RTC_DEAD_LINK_REPORTS_NAMESPACE)).map(decodeStoredRtcDeadLinkReport),
        readResults: () => harness.results.allEntries().map((entry) => JSON.parse(entry.resource))
    };
}

function createReportService(harness: AuthorityHarness, clock: RoomHarness['clock']): RtcDeadLinkReportInboxService {
    return new RtcDeadLinkReportInboxService({
        inboxQueueReader: harness.reader,
        resourceInboxRepository: harness.queue,
        resourceInboxResultsRepository: harness.results,
        database: harness.database,
        groupStateService: harness.groupStateService,
        reports: createReportRepository(harness.runtimeRepository, harness.repository),
        nowEpochMs: () => clock.nowEpochMs
    }, {
        serviceId: 'rtc-dead-link-report-test',
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        timing: undefined,
        options: { nowEpochMs: () => clock.nowEpochMs },
        wakeOwningQueue: () => undefined
    });
}

function withoutLinkOfAlice(version: number): RallarOverlayTopologySnapshot {
    return createLayout(ROOM, version, [
        ['alice-session', 'carol-session'],
        ['bob-session', 'alice-second-session'],
        ['bob-session', 'carol-session']
    ]);
}
