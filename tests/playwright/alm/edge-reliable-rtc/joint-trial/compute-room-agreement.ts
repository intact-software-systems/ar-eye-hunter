import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';

import type { EdgeTrialParticipant, EdgeTrialRun } from '../run/run-edge-trial.ts';

const SAME_MOMENT_MS = 1_000;
/** The limits of `plans/active/alm-edge-reliable-rtc-joint-trial.md`, "When one way is better". */
const LEAST_SHARE_OF_ROUNDS = 0.9;
const LEAST_SHARED_LINK_TIME = 0.8;
/** Long enough that every page of the trial sends in each, and a message crosses every link of the layout. */
const STRETCH_MS = 5_000;

/** What of a run says which room it was. Pages are told by name, since their sessions are new in every run. */
export interface RoomCourse {
    readonly way: string;
    /** When each page left or joined, in ms after the start of the sending. */
    readonly leftAfterMs: ReadonlyMap<string, number>;
    readonly joinedAfterMs: ReadonlyMap<string, number>;
    /** For each stretch, the links that carried a copy of a room message in it. */
    readonly linksInUse: readonly ReadonlySet<string>[];
}

export interface ChangeAgreement {
    /** Pages that did so in both rooms within 1 s of each other. */
    readonly inBoth: number;
    readonly inEither: number;
    /** Of the pages that did so in both rooms at any time; undefined when there are none. */
    readonly mostApartMs: number | undefined;
}

export interface RoomAgreement {
    readonly ways: readonly [string, string];
    readonly leavers: ChangeAgreement;
    readonly joiners: ChangeAgreement;
    /** Every page that left or joined in one room did so in the other, within 1 s. */
    readonly hasSamePlayers: boolean;
    /**
     * Of the time that links were in use in either room, the share in which the same link was in use in both. A link is in
     * use for a stretch of 5 s in which it carried a copy of a room message, whichever end sent it.
     */
    readonly sharedLinkTime: number;
}

/** Of two ways over all rounds of a room. */
export interface RoomSharing {
    readonly ways: readonly [string, string];
    readonly rounds: number;
    readonly roundsWithSamePlayers: number;
    readonly medianSharedLinkTime: number;
    /** Only then are the two compared round by round. */
    readonly sharesTheRoom: boolean;
}

export function toRoomCourse({ participants, startedAtMs, stoppedAtMs }: EdgeTrialRun, way: string): RoomCourse {
    const nameById = new Map(participants.map(({ sessionId, name }) => [sessionId, name]));
    const toAfterMs = (toAtMs: (page: EdgeTrialParticipant) => number | undefined) =>
        new Map(participants.flatMap((page) => {
            const atMs = toAtMs(page);
            return atMs === undefined || atMs <= startedAtMs ? [] : [[page.name, atMs - startedAtMs] as const];
        }));
    const linksInUse = Array.from(
        { length: Math.ceil((stoppedAtMs - startedAtMs) / STRETCH_MS) },
        () => new Set<string>()
    );
    for (const { name, framesSent } of participants) {
        framesSent.forEach(({ toSessionId, atMs }) =>
            linksInUse[Math.floor((atMs - startedAtMs) / STRETCH_MS)]
                ?.add([name, nameById.get(toSessionId)].toSorted().join('-'))
        );
    }
    return {
        way,
        leftAfterMs: toAfterMs(({ leftAtMs }) => leftAtMs),
        joinedAfterMs: toAfterMs(({ joinedAtMs }) => joinedAtMs),
        linksInUse
    };
}

export function computeRoomAgreement(left: RoomCourse, right: RoomCourse): RoomAgreement {
    const stretches = left.linksInUse.map((links, index) => ({
        links,
        others: right.linksInUse[index] ?? new Set<string>()
    }));
    const sum = (toSet: (stretch: typeof stretches[number]) => ReadonlySet<string>) =>
        stretches.reduce((total, stretch) => total + toSet(stretch).size, 0);
    const leavers = computeChangeAgreement(left.leftAfterMs, right.leftAfterMs);
    const joiners = computeChangeAgreement(left.joinedAfterMs, right.joinedAfterMs);
    return {
        ways: [left.way, right.way],
        leavers,
        joiners,
        hasSamePlayers: [leavers, joiners].every(({ inBoth, inEither }) => inBoth === inEither),
        sharedLinkTime: sum(({ links, others }) => links.intersection(others)) /
            sum(({ links, others }) => links.union(others))
    };
}

/** `agreements` has one of the same two ways for each round, and at least one. */
export function computeRoomSharing(agreements: readonly RoomAgreement[]): RoomSharing {
    const rounds = agreements.length;
    const roundsWithSamePlayers = agreements.filter(({ hasSamePlayers }) => hasSamePlayers).length;
    const medianSharedLinkTime = computeNearestRank(agreements.map(({ sharedLinkTime }) => sharedLinkTime), 0.5)!;
    return {
        ways: agreements[0]!.ways,
        rounds,
        roundsWithSamePlayers,
        medianSharedLinkTime,
        sharesTheRoom: roundsWithSamePlayers >= LEAST_SHARE_OF_ROUNDS * rounds &&
            medianSharedLinkTime >= LEAST_SHARED_LINK_TIME
    };
}

/** Each two ways of one round of one room, the two in the same order in every round. */
export function toCoursePairs<Course extends RoomCourse & { readonly room: string; readonly round: number; }>(
    courses: readonly Course[]
): readonly (readonly [Course, Course])[] {
    return [...Map.groupBy(courses, ({ room, round }) => `${room} ${round}`).values()].flatMap((ofRound) => {
        const ordered = ofRound.toSorted((left, right) => left.way < right.way ? -1 : 1);
        return ordered.flatMap((left, index) =>
            ordered.slice(index + 1).filter(({ way }) => way !== left.way).map((right) => [left, right] as const)
        );
    });
}

function computeChangeAgreement(
    left: ReadonlyMap<string, number>,
    right: ReadonlyMap<string, number>
): ChangeAgreement {
    const apartMs = [...left].flatMap(([name, afterMs]) =>
        right.has(name) ? [Math.abs(right.get(name)! - afterMs)] : []
    );
    return {
        inBoth: apartMs.filter((ms) => ms <= SAME_MOMENT_MS).length,
        inEither: new Set([...left.keys(), ...right.keys()]).size,
        mostApartMs: apartMs.length === 0 ? undefined : Math.max(...apartMs)
    };
}
