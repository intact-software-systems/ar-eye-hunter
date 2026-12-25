import { describe, expect, it } from 'vitest';

import {
    resolveDeadLinkEndSessionIds,
    resolveDeadLinkReportsInForce,
    type DeadLinkPlayerPresence
} from '@shared-server/rallar-system/topology/planning/dead-link/resolve-dead-link-reports-in-force.ts';
import type { GroupLifecycleState } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import type { StoredRtcDeadLinkReport } from '@shared-server/rallar-system/topology/dead-link-report/stored-rtc-dead-link-report.ts';
import { createRtcTopologyGroupSnapshot, toDrainingGroupSnapshot } from '../../rtc-topology-test-fixtures.ts';

const AT_EPOCH_MS = 200_000;
const ROOM = toStage(createRtcTopologyGroupSnapshot('room-1', ['alice', 'bob', 'carol']), 'active');
const STORED: StoredRtcDeadLinkReport = {
    place: 1,
    reportId: 'dead-link-report-0001',
    reporterSessionId: 'alice',
    reporterPrincipalId: 'user-alice',
    reportedSessionId: 'bob',
    acceptedAtEpochMs: 100_000,
    endsAtEpochMs: 250_000,
    reporterPresence: readPresence('alice'),
    reportedPresence: readPresence('bob'),
    replaced: null
};
const IN_FORCE = {
    reporterSessionId: 'alice',
    reporterPrincipalId: 'user-alice',
    reportedSessionId: 'bob',
    acceptedAtEpochMs: 100_000,
    answered: false,
    ended: false
};

describe('resolveDeadLinkReportsInForce', () => {
    it('gives the planner the facts of a report that still counts', () => {
        expect(resolve({})).toEqual([IN_FORCE]);
    });

    it.each([
        { answer: 'the same link, also before the report', reportedSessionId: 'alice', acceptedAtEpochMs: 99_999, answered: true },
        { answer: 'another link after the report', reportedSessionId: 'carol', acceptedAtEpochMs: 100_001, answered: true },
        { answer: 'another link before the report', reportedSessionId: 'carol', acceptedAtEpochMs: 99_999, answered: false }
    ])('says that the reported player answered when it reports $answer: $answered', ({ reportedSessionId, acceptedAtEpochMs, answered }) => {
        const fromBob = toStoredReport('bob', reportedSessionId, acceptedAtEpochMs);
        const fromCarol = toStoredReport('carol', 'bob', 100_000);

        const aboutBob = resolve({ reports: [STORED, fromCarol, fromBob] })
            .filter((report) => report.reporterSessionId === 'alice');

        expect(aboutBob).toEqual([{ ...IN_FORCE, answered }]);
    });

    it('gives a report as ended for the 30 s in which the next one about its link can still arrive', () => {
        expect(resolve({ atEpochMs: 249_999 })).toEqual([IN_FORCE]);
        expect(resolve({ atEpochMs: 250_000 })).toEqual([{ ...IN_FORCE, ended: true }]);
        expect(resolve({ atEpochMs: 279_999 })).toEqual([{ ...IN_FORCE, ended: true }]);
        expect(resolve({ atEpochMs: 280_000 })).toEqual([]);
    });

    it('lets an ended report change neither which end of a link counts nor whether another report does', () => {
        const ended = { ...toStoredReport('carol', 'alice', 90_000), endsAtEpochMs: 190_000 };
        const bothEnds = [STORED, toStoredReport('bob', 'alice', 100_001)];
        const readCounting = (reports: readonly StoredRtcDeadLinkReport[]) => resolve({ reports }).filter((report) => !report.ended);

        expect(readCounting([...bothEnds, ended])).toEqual(readCounting(bothEnds));
    });

    it('still knows that the reported player answered while only its own next report is missing', () => {
        const ofBob = { ...toStoredReport('bob', 'alice', 90_000), endsAtEpochMs: 190_000 };

        expect(resolve({ reports: [STORED, ofBob] })).toContainEqual({ ...IN_FORCE, answered: true });
    });

    it.each(['alice', 'bob'])('drops a report when %s is gone or leaves', (sessionId) => {
        const gone = { ...ROOM, activeSessions: ROOM.activeSessions.filter((session) => session.sessionId !== sessionId) };

        expect(resolve({ group: gone })).toEqual([]);
        expect(resolve({ group: toDrainingGroupSnapshot(ROOM, sessionId, 150_000) })).toEqual([]);
    });

    it.each(['alice', 'bob'])('drops a report when %s left and is back, under another generation or only another version of it', (sessionId) => {
        const { generationVersion } = readPresence(sessionId);

        expect(resolve({ group: toReturned(sessionId, { generationId: 'another', generationVersion }) })).toEqual([]);
        expect(resolve({ group: toReturned(sessionId, { ...readPresence(sessionId), generationVersion: generationVersion + 1 }) })).toEqual([]);
    });

    it('keeps a report when somebody else leaves', () => {
        expect(resolve({ group: toDrainingGroupSnapshot(ROOM, 'carol', 150_000) })).toEqual([IN_FORCE]);
    });

    it.each(['dormant', 'forming', 'connecting', 'reconnecting'] as const)('gives none to a room in the stage %s, whose layout stands still', (stage) => {
        expect(resolve({ group: toStage(ROOM, stage) })).toEqual([]);
    });

    it.each(['commanded', 'corrupt'] as const)('gives none to an active room whose replanning mode is %s', (replanning) => {
        expect(resolve({ replanning })).toEqual([]);
    });
});

describe('resolveDeadLinkEndSessionIds', () => {
    it('names no player while the report counts, and the reported one from its end on', () => {
        expect(resolveEnd({ atEpochMs: 249_999 })).toEqual([]);
        expect(resolveEnd({ atEpochMs: 250_000 })).toEqual(['bob']);
    });

    it.each([
        { layoutUpdatedAtEpochMs: 249_999, ended: ['bob'] },
        { layoutUpdatedAtEpochMs: 250_000, ended: [] }
    ])('names the player until a layout is from after the end: $layoutUpdatedAtEpochMs', ({ layoutUpdatedAtEpochMs, ended }) => {
        expect(resolveEnd({ atEpochMs: 260_000, layoutUpdatedAtEpochMs })).toEqual(ended);
    });

    it.each(['commanded', 'corrupt'] as const)(
        'names the player while the report still runs when the replanning mode is %s, because no layout follows it',
        (replanning) => {
            expect(resolveEnd({ atEpochMs: 200_000, replanning })).toEqual(['bob']);
        }
    );

    it('needs no acceptance before the layout, so a server whose clock was ahead of the planning one loses no player', () => {
        expect(resolveEnd({ atEpochMs: 260_000, layoutUpdatedAtEpochMs: STORED.acceptedAtEpochMs - 10_000 })).toEqual(['bob']);
    });

    it('names the player when only the reporter left, and not a player that left', () => {
        expect(resolveEnd({ group: withoutSession('alice') })).toEqual(['bob']);
        expect(resolveEnd({ group: withoutSession('bob') })).toEqual([]);
    });

    it('names the player whose report a new one replaced, also while the new one counts', () => {
        const replaced = { reportedSessionId: 'carol', endsAtEpochMs: 190_000 };

        expect(resolveEnd({ reports: [{ ...STORED, replaced }] })).toEqual(['carol']);
        expect(resolveEnd({ reports: [{ ...STORED, replaced }], layoutUpdatedAtEpochMs: 190_000 })).toEqual([]);
    });
});

function resolveEnd(overrides: Partial<Parameters<typeof resolveDeadLinkEndSessionIds>[0]>) {
    return resolveDeadLinkEndSessionIds({
        reports: [STORED],
        group: ROOM,
        replanning: 'auto',
        atEpochMs: AT_EPOCH_MS,
        layoutUpdatedAtEpochMs: 110_000,
        ...overrides
    });
}

function withoutSession(sessionId: string): GroupSnapshot {
    return { ...ROOM, activeSessions: ROOM.activeSessions.filter((session) => session.sessionId !== sessionId) };
}

function resolve(overrides: Partial<Parameters<typeof resolveDeadLinkReportsInForce>[0]>) {
    return resolveDeadLinkReportsInForce({
        reports: [STORED],
        group: ROOM,
        replanning: 'auto',
        atEpochMs: AT_EPOCH_MS,
        ...overrides
    });
}

function toStoredReport(reporter: string, reported: string, acceptedAtEpochMs: number): StoredRtcDeadLinkReport {
    return {
        ...STORED,
        reporterSessionId: reporter,
        reporterPrincipalId: `user-${reporter}`,
        reportedSessionId: reported,
        reporterPresence: readPresence(reporter),
        reportedPresence: readPresence(reported),
        acceptedAtEpochMs
    };
}

function readPresence(sessionId: string): DeadLinkPlayerPresence {
    const { generationId, generationVersion } = ROOM.activeSessions.find((session) => session.sessionId === sessionId)!;
    return { generationId, generationVersion };
}

function toReturned(sessionId: string, presence: DeadLinkPlayerPresence): GroupSnapshot {
    return {
        ...ROOM,
        activeSessions: ROOM.activeSessions.map((session) => session.sessionId === sessionId ? { ...session, ...presence } : session)
    };
}

function toStage(group: GroupSnapshot, lifecycleState: GroupLifecycleState): GroupSnapshot {
    return { ...group, group: { ...group.group, lifecycleState } };
}
