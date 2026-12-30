import { computeNearestRank } from '../../../packages/shared/measurement/compute-nearest-rank.ts';
import { computeMachineRooms, computePlayerRooms, type PlayedGame, type PlayerRoom } from './compute-player-rooms.ts';
import type { MachineRun, PlayPlan, RoomRun } from './machine-run.ts';

export interface GameFigures {
    readonly game: PlayedGame;
    readonly rooms: number;
    readonly players: number;
    readonly actions: number;
    readonly p50Ms: number | undefined;
    readonly p95Ms: number | undefined;
    readonly worstMs: number | undefined;
    /** The longest time a room of this game went from one action to the next, such as over the start of a new round. */
    readonly longestPauseMs: number | undefined;
}

/** The most players that were in play at the same moment, and how long that many were. */
export interface PlayersTogether {
    readonly players: number;
    readonly durationMs: number;
}

export interface PlayVerdict {
    readonly passed: boolean;
    readonly plan: PlayPlan;
    readonly together: PlayersTogether;
    readonly games: readonly GameFigures[];
    readonly failures: readonly string[];
    /** What the pages went through that does not decide the verdict. */
    readonly observations: readonly string[];
}

/** Joins the files of all machines. A run without any file has no plan to judge, so the caller refuses it. */
export function computePlayVerdict(runs: readonly [MachineRun, ...MachineRun[]]): PlayVerdict {
    const [{ plan }] = runs;
    const rooms = runs.flatMap((run) => run.rooms);
    const together = computePlayersTogether(rooms);
    const failures = [
        ...computeMachineFailures(runs),
        ...rooms.filter((room) => room.failure !== null).map((room) => `${room.roomId} was lost: ${room.failure}`),
        ...computeTogetherFailures(plan, together)
    ];
    return {
        passed: failures.length === 0,
        plan,
        together,
        games: computeGameFigures(rooms),
        failures,
        observations: rooms.flatMap(toRoomObservations)
    };
}

function computeMachineFailures(runs: readonly [MachineRun, ...MachineRun[]]): readonly string[] {
    const [{ plan, machineCount }] = runs;
    const plannedRooms = computePlayerRooms(plan.players);
    const failures = runs
        .filter((run) => run.machineCount !== machineCount || JSON.stringify(run.plan) !== JSON.stringify(plan))
        .map((run) => `Machine ${run.machine} played another plan than machine ${runs[0].machine}.`);
    for (let machine = 1; machine <= machineCount; machine++) {
        const files = runs.filter((run) => run.machine === machine);
        if (files.length !== 1) {
            failures.push(`Machine ${machine} of ${machineCount} left ${files.length} files instead of one.`);
            continue;
        }
        const planned = toRoomIds(computeMachineRooms(plannedRooms, { machine, machineCount }));
        const played = toRoomIds(files[0].rooms);
        if (planned !== played) {
            failures.push(`Machine ${machine} should have played ${planned}, and played ${played || 'no room'}.`);
        }
    }
    return failures;
}

function toRoomIds(rooms: readonly PlayerRoom[]): string {
    return rooms.map(({ roomId }) => roomId).toSorted().join(', ');
}

function computeTogetherFailures(plan: PlayPlan, together: PlayersTogether): readonly string[] {
    if (together.players === plan.players && together.durationMs >= plan.playSeconds * 1000) {
        return [];
    }
    return [
        `At most ${together.players} of ${plan.players} players were in play at the same moment, for ` +
        `${(together.durationMs / 1000).toFixed(1)} s; all ${plan.players} were to play together for ` +
        `${plan.playSeconds} s.`
    ];
}

function computePlayersTogether(rooms: readonly RoomRun[]): PlayersTogether {
    const changes = rooms.flatMap(({ inPlay, players }) =>
        inPlay === null ? [] : [
            { atEpochMs: inPlay.fromEpochMs, players },
            { atEpochMs: inPlay.untilEpochMs, players: -players }
        ]
    ).toSorted((left, right) => left.atEpochMs - right.atEpochMs);
    const durations = new Map<number, number>([[0, 0]]);
    let playing = 0;
    for (const [index, change] of changes.entries()) {
        playing += change.players;
        const durationMs = (changes[index + 1]?.atEpochMs ?? change.atEpochMs) - change.atEpochMs;
        if (durationMs > 0) {
            durations.set(playing, (durations.get(playing) ?? 0) + durationMs);
        }
    }
    const players = Math.max(...durations.keys());
    return { players, durationMs: durations.get(players) ?? 0 };
}

function computeGameFigures(rooms: readonly RoomRun[]): readonly GameFigures[] {
    return [...Map.groupBy(rooms, ({ game }) => game)].map(([game, played]) => {
        const times = played.flatMap(({ actions }) => actions.map(({ shownAfterMs }) => shownAfterMs));
        const pauses = played.flatMap(({ actions }) =>
            actions.slice(1).map((action, index) => action.startedAtEpochMs - actions[index].startedAtEpochMs)
        );
        return {
            game,
            rooms: played.length,
            players: played.reduce((sum, { players }) => sum + players, 0),
            actions: times.length,
            p50Ms: computeNearestRank(times, 0.5),
            p95Ms: computeNearestRank(times, 0.95),
            worstMs: computeNearestRank(times, 1),
            longestPauseMs: computeNearestRank(pauses, 1)
        };
    });
}

function toRoomObservations({ roomId, pages }: RoomRun): readonly string[] {
    return pages.flatMap((page, index) => {
        const counts = [
            { count: page.socketCloses, what: 'WebSocket closes during play' },
            { count: page.tooManyRequests, what: 'API answers 429' },
            { count: page.serverErrors, what: 'API answers 5xx' }
        ].filter(({ count }) => count > 0).map(({ count, what }) => `${what}: ${count}`);
        const errors = page.pageErrors.map((error) => `page error: ${error}`);
        return [...counts, ...errors].map((observation) => `${roomId}, player ${index + 1}, ${observation}`);
    });
}
