import { describe, expect, it } from 'vitest';

import { computePlayVerdict } from '../../../../tests/playwright/fifty-players/compute-play-verdict.ts';
import {
    computeMachineRooms,
    computePlayerRooms
} from '../../../../tests/playwright/fifty-players/compute-player-rooms.ts';
import type { MachineRun, PageRecord, RoomRun } from '../../../../tests/playwright/fifty-players/machine-run.ts';
import { toPlayReport } from '../../../../tests/playwright/fifty-players/to-play-report.ts';

const START = 1_000_000;
const PLAN = { target: 'local', players: 16, playSeconds: 120, shownWithinMs: 15_000, longestPauseMs: 60_000 } as const;
const QUIET_PAGE: PageRecord = {
    socketCloses: 0,
    pageErrors: {},
    tooManyRequests: 0,
    serverErrors: 0,
    unansweredClockRequests: 0,
    answersWhileGathering: { clock: [40], other: [200, 900] },
    answersWhilePlaying: { clock: [], other: [300] },
    peerLinks: []
};

/** The run of one machine of two, in which every room played the whole time. */
function createMachineRun(machine: number): MachineRun {
    const rooms = computeMachineRooms(computePlayerRooms(PLAN.players), { machine, machineCount: 2 });
    return {
        machine,
        machineCount: 2,
        plan: PLAN,
        processorLoad: { processors: 4, averageBusyShare: 0.5, highestBusyShare: 0.9 },
        rooms: rooms.map((room) => ({
            ...room,
            messages: {
                whileGathering: { arrivedAfterMs: [20, 1_200], neverArrived: 1 },
                whilePlaying: { arrivedAfterMs: [30], neverArrived: 0 }
            },
            seatedAfterMs: 20_000,
            inPlay: { fromEpochMs: START, untilEpochMs: START + 120_000 },
            actions: Array.from({ length: 6 }, (_, index) => ({
                player: index % room.players + 1,
                startedAtEpochMs: START + index * 20_000,
                shownAfterMs: 100 * (index % 3 + 1)
            })),
            pages: Array.from({ length: room.players }, () => QUIET_PAGE),
            failure: null
        }))
    };
}

function withFirstRoom(run: MachineRun, change: Partial<RoomRun>): MachineRun {
    return { ...run, rooms: run.rooms.map((room, index) => index === 0 ? { ...room, ...change } : room) };
}

describe('computePlayVerdict', () => {
    it('passes when every planned player was in play for the whole time', () => {
        const verdict = computePlayVerdict([createMachineRun(1), createMachineRun(2)]);
        expect(verdict).toMatchObject({
            passed: true,
            failures: [],
            observations: [],
            together: { players: 16, durationMs: 120_000 },
            playersWhoActed: 16
        });
        expect(verdict.games.find(({ game }) => game === 'rallar-table')).toEqual({
            game: 'rallar-table',
            rooms: 2,
            players: 4,
            actions: 12,
            p50Ms: 200,
            p95Ms: 300,
            worstMs: 300,
            longestPauseMs: 19_900,
            slowestSeatedMs: 20_000
        });
    });

    it('fails when a room was lost, and names it with its reason', () => {
        const run = createMachineRun(1);
        const lost = withFirstRoom(run, {
            failure: 'playing: the page closed',
            inPlay: { fromEpochMs: START, untilEpochMs: START + 20_000 }
        });
        const verdict = computePlayVerdict([lost, createMachineRun(2)]);
        expect(verdict.passed).toBe(false);
        expect(verdict.together).toEqual({ players: 16, durationMs: 20_000 });
        expect(verdict.failures).toEqual([
            `${run.rooms[0].roomId} was lost: playing: the page closed`,
            expect.stringContaining('for 20.0 s; all 16 were to play together for 120 s')
        ]);
    });

    it('fails when a room never came into play', () => {
        const lost = withFirstRoom(createMachineRun(1), { inPlay: null, actions: [], failure: 'gathering: no seat' });
        const verdict = computePlayVerdict([lost, createMachineRun(2)]);
        expect(verdict.passed).toBe(false);
        expect(verdict.together.players).toBe(PLAN.players - lost.rooms[0].players);
    });

    it('fails when the machines played one after the other', () => {
        const late = createMachineRun(2);
        const verdict = computePlayVerdict([createMachineRun(1), {
            ...late,
            rooms: late.rooms.map((room) => ({
                ...room,
                inPlay: { fromEpochMs: START + 120_000, untilEpochMs: START + 240_000 },
                actions: room.actions.map((action) => ({
                    ...action,
                    startedAtEpochMs: action.startedAtEpochMs + 120_000
                }))
            }))
        }]);
        expect(verdict.passed).toBe(false);
        expect(verdict.together.players).toBeLessThan(16);
        expect(verdict.failures).toEqual([expect.stringContaining('of 16 players were in play at the same moment')]);
    });

    it('fails when a planned player never acted, unless the time was too short for everyone', () => {
        const run = createMachineRun(1);
        const silent = withFirstRoom(run, { actions: run.rooms[0].actions.map((action) => ({ ...action, player: 1 })) });
        const verdict = computePlayVerdict([silent, createMachineRun(2)]);
        expect(verdict.playersWhoActed).toBe(16 - run.rooms[0].players + 1);
        expect(verdict.failures).toContain(`${run.rooms[0].roomId}, player 2 never acted.`);
        const short = [silent, createMachineRun(2)].map((machine) => ({ ...machine, plan: { ...PLAN, playSeconds: 60 } }));
        expect(computePlayVerdict([short[0], short[1]]).failures).toEqual([]);
    });

    it.each([
        ['before its first action', (startedAtEpochMs: number) => startedAtEpochMs >= START + 80_000],
        ['between two actions', (at: number) => at <= START || at >= START + 80_000],
        ['after its last action', (at: number) => at <= START + 20_000]
    ])('fails when a room stood still %s for longer than a game needs', (_, isPlayed) => {
        const run = createMachineRun(1);
        const { roomId, actions } = run.rooms[0];
        const still = withFirstRoom(run, { actions: actions.filter((action) => isPlayed(action.startedAtEpochMs)) });
        expect(computePlayVerdict([still, createMachineRun(2)]).failures)
            .toContainEqual(expect.stringMatching(new RegExp(`^${roomId} stood still for \\d+\\.\\d s`, 'u')));
    });

    it('fails when a file of a machine is missing or there twice', () => {
        expect(computePlayVerdict([createMachineRun(1)]).failures)
            .toContain('Machine 2 of 2 left 0 files instead of one.');
        expect(computePlayVerdict([createMachineRun(1), createMachineRun(1), createMachineRun(2)]).failures)
            .toContain('Machine 1 of 2 left 2 files instead of one.');
    });

    it('tells how the links between the pages of a lost room stood', () => {
        const link = {
            state: 'connecting',
            signalingState: 'have-local-offer',
            openedAfterMs: null,
            ownCandidates: ['host', 'relay', 'relay'],
            otherCandidates: []
        } as const;
        const run = withFirstRoom(createMachineRun(1), {
            failure: 'gathering: no host',
            pages: [{ ...QUIET_PAGE, peerLinks: [link] }, QUIET_PAGE, { ...QUIET_PAGE, peerLinks: null }]
        });
        const room = run.rooms[0].roomId;
        expect(computePlayVerdict([run, createMachineRun(2)]).observations).toEqual([
            `${room}, player 1, link to another player: connecting, never opened, have-local-offer, ` +
            'ways to itself 1 host and 2 relay, to the other none',
            `${room}, player 2, links to other players: none`,
            `${room}, player 3, links to other players: unknown`
        ]);
    });

    it('fails when a machine left out a room or played another plan', () => {
        const run = createMachineRun(2);
        expect(computePlayVerdict([createMachineRun(1), { ...run, rooms: run.rooms.slice(1) }]).failures[0])
            .toContain('Machine 2 should have played');
        expect(computePlayVerdict([createMachineRun(1), { ...run, plan: { ...PLAN, playSeconds: 30 } }]).failures)
            .toContain('Machine 2 played another plan than machine 1.');
    });

    it('reports what the pages went through without failing on it', () => {
        const run = withFirstRoom(createMachineRun(1), {
            pages: [QUIET_PAGE, {
                ...QUIET_PAGE,
                socketCloses: 1,
                pageErrors: { TypeError: 4 },
                tooManyRequests: 2,
                serverErrors: 3,
                unansweredClockRequests: 5
            }]
        });
        const verdict = computePlayVerdict([run, createMachineRun(2)]);
        const player = `${run.rooms[0].roomId}, player 2, `;
        expect(verdict.passed).toBe(true);
        expect(verdict.observations).toEqual([
            player + 'WebSocket closes during play: 1',
            player + 'API answers 429: 2',
            player + 'API answers 5xx: 3',
            player + 'clock requests without an answer: 5',
            player + 'page errors TypeError: 4'
        ]);
    });
});

describe('toPlayReport', () => {
    it('says the verdict, the players in play, the times and every failure', () => {
        const runs = [createMachineRun(1), createMachineRun(2)] as const;
        const passed = toPlayReport(computePlayVerdict([...runs]), runs);
        expect(passed).toContain('# 16 players at once: passed');
        expect(passed).toContain('16 of 16 players were in play at the same moment for 120.0 s');
        expect(passed).toContain('| rallar-table | 2 | 4 | 12 | 200 ms | 300 ms | 300 ms | 19900 ms | 20000 ms |');
        expect(passed).toContain('| Clock, while gathering | 16 | 40 ms | 40 ms | 40 ms |');
        expect(passed).toContain('| Everything else, while gathering | 32 | 200 ms | 900 ms | 900 ms |');
        expect(passed).toContain('| dropworks, while gathering | 2 | 1 | 20 ms | 1200 ms | 1200 ms |');
        expect(passed).toContain('| Clock, during play | 0 | none | none | none |');
        expect(passed).toContain('| 2 of 2 | 3 | 8 | 4 | 50 % | 90 % |');
        expect(passed).toContain('16 of 16 players acted');
        const failed = toPlayReport(computePlayVerdict([runs[0]]), [runs[0]]);
        expect(failed).toContain('# 16 players at once: FAILED');
        expect(failed).toContain('- Machine 2 of 2 left 0 files instead of one.');
    });
});
