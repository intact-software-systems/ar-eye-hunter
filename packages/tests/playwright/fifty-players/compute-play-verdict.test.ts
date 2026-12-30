import { describe, expect, it } from 'vitest';

import { computePlayVerdict } from '../../../../tests/playwright/fifty-players/compute-play-verdict.ts';
import {
    computeMachineRooms,
    computePlayerRooms
} from '../../../../tests/playwright/fifty-players/compute-player-rooms.ts';
import type { MachineRun, PageRecord, RoomRun } from '../../../../tests/playwright/fifty-players/machine-run.ts';
import { toPlayReport } from '../../../../tests/playwright/fifty-players/to-play-report.ts';

const START = 1_000_000;
const PLAN = { target: 'local', players: 16, playSeconds: 60, shownWithinMs: 15_000 } as const;
const QUIET_PAGE: PageRecord = { socketCloses: 0, pageErrors: [], tooManyRequests: 0, serverErrors: 0 };

/** The run of one machine of two, in which every room played the whole minute. */
function createMachineRun(machine: number): MachineRun {
    const rooms = computeMachineRooms(computePlayerRooms(PLAN.players), { machine, machineCount: 2 });
    return {
        machine,
        machineCount: 2,
        plan: PLAN,
        processorLoad: { processors: 4, averageBusyShare: 0.5, highestBusyShare: 0.9 },
        rooms: rooms.map((room) => ({
            ...room,
            inPlay: { fromEpochMs: START, untilEpochMs: START + 60_000 },
            actions: [100, 200, 300].map((shownAfterMs, index) => ({
                startedAtEpochMs: START + index * 2_000,
                shownAfterMs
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
            together: { players: 16, durationMs: 60_000 }
        });
        expect(verdict.games.find(({ game }) => game === 'rallar-table')).toEqual({
            game: 'rallar-table',
            rooms: 2,
            players: 4,
            actions: 6,
            p50Ms: 200,
            p95Ms: 300,
            worstMs: 300,
            longestPauseMs: 2_000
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
            expect.stringContaining('for 20.0 s; all 16 were to play together for 60 s')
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
                inPlay: { fromEpochMs: START + 60_000, untilEpochMs: START + 120_000 }
            }))
        }]);
        expect(verdict.passed).toBe(false);
        expect(verdict.together.players).toBeLessThan(16);
        expect(verdict.failures).toEqual([expect.stringContaining('of 16 players were in play at the same moment')]);
    });

    it('fails when a file of a machine is missing or there twice', () => {
        expect(computePlayVerdict([createMachineRun(1)]).failures)
            .toContain('Machine 2 of 2 left 0 files instead of one.');
        expect(computePlayVerdict([createMachineRun(1), createMachineRun(1), createMachineRun(2)]).failures)
            .toContain('Machine 1 of 2 left 2 files instead of one.');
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
            pages: [QUIET_PAGE, { socketCloses: 1, pageErrors: ['boom'], tooManyRequests: 2, serverErrors: 3 }]
        });
        const verdict = computePlayVerdict([run, createMachineRun(2)]);
        const player = `${run.rooms[0].roomId}, player 2, `;
        expect(verdict.passed).toBe(true);
        expect(verdict.observations).toEqual([
            player + 'WebSocket closes during play: 1',
            player + 'API answers 429: 2',
            player + 'API answers 5xx: 3',
            player + 'page error: boom'
        ]);
    });
});

describe('toPlayReport', () => {
    it('says the verdict, the players in play, the times and every failure', () => {
        const runs = [createMachineRun(1), createMachineRun(2)] as const;
        const passed = toPlayReport(computePlayVerdict([...runs]), runs);
        expect(passed).toContain('# 16 players at once: passed');
        expect(passed).toContain('16 of 16 players were in play at the same moment for 60.0 s');
        expect(passed).toContain('| rallar-table | 2 | 4 | 6 | 200 ms | 300 ms | 300 ms | 2000 ms |');
        expect(passed).toContain('| 2 of 2 | 3 | 8 | 4 | 50 % | 90 % |');
        const failed = toPlayReport(computePlayVerdict([runs[0]]), [runs[0]]);
        expect(failed).toContain('# 16 players at once: FAILED');
        expect(failed).toContain('- Machine 2 of 2 left 0 files instead of one.');
    });
});
