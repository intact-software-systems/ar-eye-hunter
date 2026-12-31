import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';

interface NamedTime {
    readonly name: string;
    readonly atMs: number;
}

export interface SignRecord {
    readonly made: readonly NamedTime[];
    readonly looks: readonly { readonly atMs: number; readonly isFull: boolean; }[];
}

export interface SignFigures {
    /** The share of the looks at which the sign said full. */
    readonly fullShare: number;
    /** The same, while something had come out at the other page within the last second. */
    readonly fullThoughMovingShare: number;
    /** The share of the `live` values that came out within their life of 1 s. */
    readonly liveInTimeShare: number;
    /** The share of the commands that came out within 3 s; one made in the last 3 s is not counted. */
    readonly commandInTimeShare: number;
    readonly commandMedianMs: number | undefined;
    readonly commandLongestMs: number | undefined;
    readonly commandsNeverCame: number;
}

const LIVE_MS = 1_000;
const COMMAND_MS = 3_000;
const MOVING_MS = 1_000;

export function computeSignFigures({ made, looks }: SignRecord, received: readonly NamedTime[]): SignFigures {
    const cameAtMs = new Map(received.map(({ name, atMs }) => [name, atMs]));
    const endMs = looks.at(-1)!.atMs;
    const toAges = (kind: string) =>
        made.filter(({ name, atMs }) => name.startsWith(kind) && atMs <= endMs - COMMAND_MS)
            .map(({ name, atMs }) => (cameAtMs.get(name) ?? Infinity) - atMs);
    const [liveAges, commandAges] = [toAges('live'), toAges('command')];
    const came = commandAges.filter((age) => age !== Infinity);
    const isMoving = (nowMs: number) => received.some(({ atMs }) => atMs <= nowMs && atMs > nowMs - MOVING_MS);
    const toShare = <T>(all: readonly T[], isCounted: (each: T) => boolean) =>
        all.filter(isCounted).length / all.length;
    return {
        fullShare: toShare(looks, ({ isFull }) => isFull),
        fullThoughMovingShare: toShare(looks, ({ isFull, atMs }) => isFull && isMoving(atMs)),
        liveInTimeShare: toShare(liveAges, (age) => age <= LIVE_MS),
        commandInTimeShare: toShare(commandAges, (age) => age <= COMMAND_MS),
        commandMedianMs: computeNearestRank(came, 0.5),
        commandLongestMs: computeNearestRank(came, 1),
        commandsNeverCame: commandAges.length - came.length
    };
}
