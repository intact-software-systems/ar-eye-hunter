import { computeNearestRank } from '../../../packages/shared/measurement/compute-nearest-rank.ts';
import { computeMachineRooms, computePlayerRooms, type PlayedGame, type PlayerRoom } from './compute-player-rooms.ts';
import type { AnswerTimes, MachineRun, MessageTimes, PageRecord, PlayPlan, RoomRun } from './machine-run.ts';

/** Every player has a turn within eight actions, and a new round or drop may come between. */
const EVERYONE_ACTS_WITHIN_SECONDS = 120;

export interface GameFigures {
    readonly game: PlayedGame;
    readonly rooms: number;
    readonly players: number;
    readonly actions: number;
    readonly p50Ms: number | undefined;
    readonly p95Ms: number | undefined;
    readonly worstMs: number | undefined;
    /** The longest time a room of this game showed no action, such as over a new round; the window's ends count too. */
    readonly longestPauseMs: number | undefined;
    /** The longest time a room took until all its players were seated. */
    readonly slowestSeatedMs: number | undefined;
}

export interface AnswerFigures {
    readonly what: string;
    readonly answers: number;
    readonly p50Ms: number | undefined;
    readonly p95Ms: number | undefined;
    readonly worstMs: number | undefined;
}

/** What the pages of one game's rooms sent each other through the server. */
export interface MessageFigures {
    readonly what: string;
    readonly arrivals: number;
    readonly neverArrived: number;
    readonly p50Ms: number | undefined;
    readonly p95Ms: number | undefined;
    readonly worstMs: number | undefined;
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
    readonly playersWhoActed: number;
    readonly games: readonly GameFigures[];
    readonly answers: readonly AnswerFigures[];
    readonly messages: readonly MessageFigures[];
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
        ...rooms.filter(isLost).map((room) => `${room.roomId} was lost: ${room.failure}`),
        ...rooms.filter((room) => !isLost(room)).flatMap((room) => computePlayFailures(room, plan)),
        ...computeTogetherFailures(plan, together)
    ];
    return {
        passed: failures.length === 0,
        plan,
        together,
        playersWhoActed: rooms.reduce((sum, room) => sum + readActors(room).size, 0),
        games: computeGameFigures(rooms),
        answers: computeAnswerFigures(rooms.flatMap(({ pages }) => pages)),
        messages: computeMessageFigures(rooms),
        failures,
        observations: [...rooms.flatMap(toRoomObservations), ...rooms.filter(isLost).flatMap(toLinkObservations)]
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

/** What a room that was not lost still failed to do. */
function computePlayFailures(room: RoomRun, { playSeconds, longestPauseMs }: PlayPlan): readonly string[] {
    const failures: string[] = [];
    const longestMs = Math.max(0, ...computePauses(room));
    if (longestMs > longestPauseMs) {
        failures.push(
            `${room.roomId} stood still for ${(longestMs / 1000).toFixed(1)} s, longer than ${longestPauseMs / 1000} s.`
        );
    }
    const actors = readActors(room);
    for (let player = 1; player <= room.players && playSeconds >= EVERYONE_ACTS_WITHIN_SECONDS; player++) {
        if (!actors.has(player)) {
            failures.push(`${room.roomId}, player ${player} never acted.`);
        }
    }
    return failures;
}

function readActors({ actions }: RoomRun): ReadonlySet<number> {
    return new Set(actions.map(({ player }) => player));
}

function computePauses({ inPlay, actions }: RoomRun): readonly number[] {
    if (inPlay === null) {
        return [];
    }
    const starts = [...actions.map(({ startedAtEpochMs }) => startedAtEpochMs), inPlay.untilEpochMs];
    const ends = [
        inPlay.fromEpochMs,
        ...actions.map(({ startedAtEpochMs, shownAfterMs }) => startedAtEpochMs + shownAfterMs)
    ];
    return starts.map((startedAtEpochMs, index) => startedAtEpochMs - ends[index]);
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
        return {
            game,
            rooms: played.length,
            players: played.reduce((sum, { players }) => sum + players, 0),
            actions: times.length,
            p50Ms: computeNearestRank(times, 0.5),
            p95Ms: computeNearestRank(times, 0.95),
            worstMs: computeNearestRank(times, 1),
            longestPauseMs: computeNearestRank(played.flatMap(computePauses), 1),
            slowestSeatedMs: computeNearestRank(played.flatMap(({ seatedAfterMs }) => seatedAfterMs ?? []), 1)
        };
    });
}

function computeAnswerFigures(pages: readonly PageRecord[]): readonly AnswerFigures[] {
    const whileGathering = pages.map(({ answersWhileGathering }) => answersWhileGathering);
    const whilePlaying = pages.map(({ answersWhilePlaying }) => answersWhilePlaying);
    return [
        toAnswerFigures('Clock, while gathering', whileGathering, 'clock'),
        toAnswerFigures('Everything else, while gathering', whileGathering, 'other'),
        toAnswerFigures('Clock, during play', whilePlaying, 'clock'),
        toAnswerFigures('Everything else, during play', whilePlaying, 'other')
    ];
}

function toAnswerFigures(what: string, pages: readonly AnswerTimes[], kind: keyof AnswerTimes): AnswerFigures {
    const times = pages.flatMap((page) => page[kind]);
    return {
        what,
        answers: times.length,
        p50Ms: computeNearestRank(times, 0.5),
        p95Ms: computeNearestRank(times, 0.95),
        worstMs: computeNearestRank(times, 1)
    };
}

function computeMessageFigures(rooms: readonly RoomRun[]): readonly MessageFigures[] {
    return [...Map.groupBy(rooms, ({ game }) => game)].flatMap(([game, played]) => [
        toMessageFigures(`${game}, while gathering`, played.map(({ messages }) => messages.whileGathering)),
        toMessageFigures(`${game}, during play`, played.map(({ messages }) => messages.whilePlaying))
    ]);
}

function toMessageFigures(what: string, rooms: readonly MessageTimes[]): MessageFigures {
    const times = rooms.flatMap(({ arrivedAfterMs }) => arrivedAfterMs);
    return {
        what,
        arrivals: times.length,
        neverArrived: rooms.reduce((sum, { neverArrived }) => sum + neverArrived, 0),
        p50Ms: computeNearestRank(times, 0.5),
        p95Ms: computeNearestRank(times, 0.95),
        worstMs: computeNearestRank(times, 1)
    };
}

function isLost({ failure }: RoomRun): boolean {
    return failure !== null;
}

/** The links between the pages of a lost room, since a player without one is seated and still sees no host. */
function toLinkObservations({ roomId, pages }: RoomRun): readonly string[] {
    return pages.flatMap(({ peerLinks }, index) => {
        const player = `${roomId}, player ${index + 1}`;
        if (peerLinks === null || peerLinks.length === 0) {
            return [`${player}, links to other players: ${peerLinks === null ? 'unknown' : 'none'}`];
        }
        return peerLinks.map((link) => {
            const opened = link.openedAfterMs === null ? 'never opened' : `opened after ${link.openedAfterMs} ms`;
            return `${player}, link to another player: ${link.state}, ${opened}, ${link.signalingState}, ` +
                `ways to itself ${toKinds(link.ownCandidates)}, to the other ${toKinds(link.otherCandidates)}`;
        });
    });
}

function toKinds(candidates: readonly string[]): string {
    const kinds = [...Map.groupBy(candidates, (kind) => kind)].map(([kind, found]) => `${found.length} ${kind}`);
    return kinds.join(' and ') || 'none';
}

function toRoomObservations({ roomId, pages }: RoomRun): readonly string[] {
    return pages.flatMap((page, index) => {
        const counts = [
            { count: page.socketCloses, what: 'WebSocket closes during play' },
            { count: page.tooManyRequests, what: 'API answers 429' },
            { count: page.serverErrors, what: 'API answers 5xx' },
            { count: page.unansweredClockRequests, what: 'clock requests without an answer' }
        ].filter(({ count }) => count > 0).map(({ count, what }) => `${what}: ${count}`);
        const errors = Object.entries(page.pageErrors).map(([name, count]) => `page errors ${name}: ${count}`);
        return [...counts, ...errors].map((observation) => `${roomId}, player ${index + 1}, ${observation}`);
    });
}
