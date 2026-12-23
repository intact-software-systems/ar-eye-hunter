import { describe, expect, it } from 'vitest';

import { computeDeadLinkReportChange } from '@shared-server/rallar-system/topology/planning/dead-link/compute-dead-link-report-change.ts';

import { createDeadLinkFixtureReport } from './dead-link-planning-fixtures.ts';

const PLAYERS = ['alice', 'bob', 'carol', 'dave'];
const ALICE_REPORTS_BOB = createDeadLinkFixtureReport('alice', 'bob', 1_000);
const CAROL_REPORTS_BOB = createDeadLinkFixtureReport('carol', 'bob', 2_000);

describe('computeDeadLinkReportChange', () => {
    it('is nothing while the same reports count', () => {
        expect(computeDeadLinkReportChange({
            planned: [ALICE_REPORTS_BOB, CAROL_REPORTS_BOB],
            current: [CAROL_REPORTS_BOB, ALICE_REPORTS_BOB],
            activeSessionIds: PLAYERS
        })).toEqual({ started: false, endedSessionIds: [] });
    });

    it('starts with a report that the layout was not planned with, also a later one of the same pair', () => {
        for (const planned of [[], [createDeadLinkFixtureReport('alice', 'bob', 500)]]) {
            expect(computeDeadLinkReportChange({ planned, current: [ALICE_REPORTS_BOB], activeSessionIds: PLAYERS }))
                .toEqual({ started: true, endedSessionIds: [] });
        }
    });

    it('ends for a player when no report about it counts any more', () => {
        const planned = [ALICE_REPORTS_BOB, CAROL_REPORTS_BOB, createDeadLinkFixtureReport('carol', 'dave', 3_000)];

        expect(computeDeadLinkReportChange({ planned, current: planned.slice(1), activeSessionIds: PLAYERS }).endedSessionIds)
            .toEqual([]);
        expect(computeDeadLinkReportChange({ planned, current: [], activeSessionIds: PLAYERS }).endedSessionIds)
            .toEqual(['bob', 'dave']);
    });

    it('does not end for a player that left', () => {
        expect(computeDeadLinkReportChange({ planned: [ALICE_REPORTS_BOB], current: [], activeSessionIds: ['alice', 'carol'] }))
            .toEqual({ started: false, endedSessionIds: [] });
    });
});
