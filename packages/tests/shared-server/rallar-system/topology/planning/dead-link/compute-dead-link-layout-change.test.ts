import { describe, expect, it } from 'vitest';

import { computeDeadLinkLayoutChange } from '@shared-server/rallar-system/topology/planning/dead-link/compute-dead-link-layout-change.ts';

import { createLayout, toTreeLayout } from '../../dead-link-report/rtc-dead-link-report-test-fixtures.ts';
import { createDeadLinkFixtureReport } from './dead-link-planning-fixtures.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const REPORT = createDeadLinkFixtureReport('alice', 'bob');
const BOB_IN_THE_MIDDLE = toTreeLayout(createLayout(ROOM, 1, [['bob', 'alice'], ['bob', 'carol'], ['bob', 'dave']]), 5);
const BOB_ON_CAROL = toTreeLayout(createLayout(ROOM, 2, [['alice', 'carol'], ['carol', 'bob'], ['carol', 'dave']]), 5);
const BOB_ON_ALICE = toTreeLayout(createLayout(ROOM, 2, [['alice', 'carol'], ['alice', 'bob'], ['carol', 'dave']]), 5);

describe('computeDeadLinkLayoutChange', () => {
    it.each([
        { replaced: 'a player passes messages on', layout: BOB_IN_THE_MIDDLE, started: true },
        { replaced: 'the player hangs on its reporter', layout: BOB_ON_ALICE, started: true },
        { replaced: 'the player already has one link to another', layout: BOB_ON_CAROL, started: false }
    ])('starts with the layout that follows the report where $replaced', ({ layout, started }) => {
        expect(computeDeadLinkLayoutChange({ replaced: layout, planned: BOB_ON_CAROL, deadLinkReports: [REPORT], deadLinkEndSessionIds: [] }))
            .toEqual({ started, ended: false });
    });

    it('does not start with a tree for a report that has ended', () => {
        expect(computeDeadLinkLayoutChange({
            replaced: BOB_IN_THE_MIDDLE,
            planned: BOB_ON_CAROL,
            deadLinkReports: [{ ...REPORT, ended: true }],
            deadLinkEndSessionIds: []
        })).toEqual({ started: false, ended: false });
    });

    it('does not start with a layout that has no place for the reported player', () => {
        expect(computeDeadLinkLayoutChange({
            replaced: BOB_IN_THE_MIDDLE,
            planned: BOB_ON_ALICE,
            deadLinkReports: [REPORT],
            deadLinkEndSessionIds: []
        })).toEqual({ started: false, ended: false });
    });

    it.each([
        { player: 'is given other links', replaced: BOB_ON_CAROL, planned: BOB_IN_THE_MIDDLE, ended: true },
        { player: 'keeps its link', replaced: BOB_ON_CAROL, planned: BOB_ON_CAROL, ended: false },
        { player: 'had more than one link', replaced: BOB_IN_THE_MIDDLE, planned: BOB_ON_CAROL, ended: false }
    ])('ends when the player $player: $ended', ({ replaced, planned, ended }) => {
        expect(computeDeadLinkLayoutChange({ replaced, planned, deadLinkReports: [], deadLinkEndSessionIds: ['bob'] }))
            .toEqual({ started: false, ended });
    });

    it.each(['star', 'mesh'] as const)('does not start with a %s: it follows no report', (topology) => {
        expect(computeDeadLinkLayoutChange({
            replaced: BOB_IN_THE_MIDDLE,
            planned: { ...BOB_ON_CAROL, topology },
            deadLinkReports: [REPORT],
            deadLinkEndSessionIds: []
        })).toEqual({ started: false, ended: false });
    });

    it.each(['star', 'mesh'] as const)('does not end when a %s is replaced: it had followed no report', (topology) => {
        expect(computeDeadLinkLayoutChange({
            replaced: { ...BOB_ON_CAROL, topology },
            planned: BOB_IN_THE_MIDDLE,
            deadLinkReports: [],
            deadLinkEndSessionIds: ['bob']
        })).toEqual({ started: false, ended: false });
    });

    it('starts with the mesh that joins the parts which the replaced mesh fell into, and with no other', () => {
        const mesh = { ...BOB_IN_THE_MIDDLE, topology: 'mesh' as const };
        const joined = { ...BOB_ON_CAROL, topology: 'mesh' as const };
        const compute = (planned: typeof mesh) =>
            computeDeadLinkLayoutChange({ replaced: mesh, planned, deadLinkReports: [REPORT], deadLinkEndSessionIds: [] });

        expect(compute(joined)).toEqual({ started: true, ended: false });
        expect(compute(mesh)).toEqual({ started: false, ended: false });
    });

    it('only ends when the end of one report lets the layout follow another one', () => {
        expect(computeDeadLinkLayoutChange({
            replaced: BOB_ON_ALICE,
            planned: BOB_ON_CAROL,
            deadLinkReports: [REPORT],
            deadLinkEndSessionIds: ['bob']
        })).toEqual({ started: false, ended: true });
    });
});
