import { describe, expect, it } from 'vitest';

import { resolveDeadLinkReportsInForce } from '@shared-server/rallar-system/topology/planning/dead-link/resolve-dead-link-reports-in-force.ts';
import type { GroupLifecycleState } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import type { StoredRtcDeadLinkReport } from '@shared-server/rallar-system/topology/dead-link-report/stored-rtc-dead-link-report.ts';
import { createRtcTopologyGroupSnapshot, toDrainingGroupSnapshot } from '../../rtc-topology-test-fixtures.ts';

const NOW_EPOCH_MS = 200_000;
const ROOM = toStage(createRtcTopologyGroupSnapshot('room-1', ['alice', 'bob', 'carol']), 'active');
const STORED: StoredRtcDeadLinkReport = {
    place: 1,
    reportId: 'dead-link-report-0001',
    reporterSessionId: 'alice',
    reporterPrincipalId: 'user-alice',
    reportedSessionId: 'bob',
    acceptedAtEpochMs: 100_000,
    endsAtEpochMs: 250_000
};
const IN_FORCE = {
    reporterSessionId: 'alice',
    reporterPrincipalId: 'user-alice',
    reportedSessionId: 'bob',
    acceptedAtEpochMs: 100_000
};

describe('resolveDeadLinkReportsInForce', () => {
    it('gives the planner the facts of a report that still counts', () => {
        expect(resolve({})).toEqual([IN_FORCE]);
    });

    it('drops a report from the moment it ends', () => {
        expect(resolve({ nowEpochMs: 249_999 })).toEqual([IN_FORCE]);
        expect(resolve({ nowEpochMs: 250_000 })).toEqual([]);
    });

    it.each(['alice', 'bob'])('drops a report when %s is gone or leaves', (sessionId) => {
        const gone = { ...ROOM, activeSessions: ROOM.activeSessions.filter((session) => session.sessionId !== sessionId) };

        expect(resolve({ group: gone })).toEqual([]);
        expect(resolve({ group: toDrainingGroupSnapshot(ROOM, sessionId, 150_000) })).toEqual([]);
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

function resolve(overrides: Partial<Parameters<typeof resolveDeadLinkReportsInForce>[0]>) {
    return resolveDeadLinkReportsInForce({
        reports: [STORED],
        group: ROOM,
        replanning: 'auto',
        nowEpochMs: NOW_EPOCH_MS,
        ...overrides
    });
}

function toStage(group: GroupSnapshot, lifecycleState: GroupLifecycleState): GroupSnapshot {
    return { ...group, group: { ...group.group, lifecycleState } };
}
