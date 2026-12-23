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
            layoutSessionIds: PLAYERS
        })).toEqual({ started: false, ended: false, endedSessionIds: [] });
    });

    it('starts with a report that the layout was not planned with', () => {
        expect(computeDeadLinkReportChange({ planned: [], current: [ALICE_REPORTS_BOB], layoutSessionIds: PLAYERS }))
            .toEqual({ started: true, ended: false, endedSessionIds: [] });
    });

    it('starts and ends when a later report of the same pair takes over', () => {
        const planned = [createDeadLinkFixtureReport('alice', 'bob', 500)];

        expect(computeDeadLinkReportChange({ planned, current: [ALICE_REPORTS_BOB], layoutSessionIds: PLAYERS }))
            .toEqual({ started: true, ended: true, endedSessionIds: [] });
    });

    it('ends with one of several reports, and gives a player its part back only when no report about it counts any more', () => {
        const planned = [ALICE_REPORTS_BOB, CAROL_REPORTS_BOB, createDeadLinkFixtureReport('carol', 'dave', 3_000)];

        expect(computeDeadLinkReportChange({ planned, current: planned.slice(1), layoutSessionIds: PLAYERS }))
            .toEqual({ started: false, ended: true, endedSessionIds: [] });
        expect(computeDeadLinkReportChange({ planned, current: [], layoutSessionIds: PLAYERS }).endedSessionIds)
            .toEqual(['bob', 'dave']);
    });

    it('does not end for a player that left', () => {
        expect(computeDeadLinkReportChange({ planned: [ALICE_REPORTS_BOB], current: [], layoutSessionIds: ['alice', 'carol'] }))
            .toEqual({ started: false, ended: false, endedSessionIds: [] });
    });
});
