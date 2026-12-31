import { join } from 'node:path';

import { EDGE_TRIAL_PAGE_PORT, type EdgeTrialArm } from '../edge-trial-contract.ts';

/** T: today. O: today with bundled confirmations. F: today handing over after 2 s. EB: the two ends, joining. */
export const JOINT_TRIAL_WAYS = ['T', 'O', 'F', 'EB'] as const;
export type JointTrialWay = typeof JOINT_TRIAL_WAYS[number];

export interface JointTrialRoom {
    readonly name: string;
    readonly condition: 'good' | 'poor' | 'mobile-like';
    readonly pages: number;
    readonly intervalMs: number;
    /** The seed is a thousand more, and the same for all ways of the round. */
    readonly firstRound: number;
    readonly rounds: number;
    readonly pairStayMs: number;
    readonly ways: readonly JointTrialWay[];
    readonly isSlowed: boolean;
}

export interface JointTrialRun {
    readonly room: string;
    readonly way: JointTrialWay;
    readonly round: number;
    readonly directory: string;
    /** Of the files that the run writes, without their endings. */
    readonly name: string;
    /** Of `run/main.ts`. */
    readonly options: readonly string[];
}

export interface JointTrialRunsInput {
    readonly room: JointTrialRoom;
    readonly ways: readonly JointTrialWay[];
    readonly outDirectory: string;
    readonly chromiumPath: string;
}

/** The table and the order of `plans/active/alm-edge-reliable-rtc-joint-trial.md`, "The runs". */
export const JOINT_TRIAL_ROOMS: readonly JointTrialRoom[] = [
    toRoom({ name: 'slowed', condition: 'good', pages: 10, intervalMs: 1_500, firstRound: 65_300, rounds: 20 }),
    toRoom({ name: 'poor', condition: 'poor', pages: 7, intervalMs: 4_000, firstRound: 65_000, rounds: 20 }),
    toRoom({
        name: 'mobile-like',
        condition: 'mobile-like',
        pages: 7,
        intervalMs: 1_000,
        firstRound: 65_100,
        rounds: 12
    }),
    toRoom({ name: 'good-15', condition: 'good', pages: 15, intervalMs: 2_500, firstRound: 65_200, rounds: 20 }),
    {
        ...toRoom({
            name: 'good-15-more',
            condition: 'good',
            pages: 15,
            intervalMs: 2_500,
            firstRound: 65_220,
            rounds: 25
        }),
        ways: ['T', 'F']
    }
];

const ARM_BY_WAY: Readonly<Record<JointTrialWay, EdgeTrialArm>> = {
    T: 'today-fallback',
    O: 'today-fallback',
    F: 'today-server-early',
    EB: 'ends-joining'
};

/** The pages reach the API here, through the relay; the API itself listens on the next one. */
const ADVERTISED_PORT = 18_091;
/** Every port that a run listens on by number. Its datagram relays take free ones. */
export const JOINT_TRIAL_PORTS: readonly number[] = [EDGE_TRIAL_PAGE_PORT, ADVERTISED_PORT, ADVERTISED_PORT + 1];

const COMMON_OPTIONS =
    '--rounds 1 --seconds 90 --drain 32 --payload 200 --degree 5 --mesh 16 --tab-and-crash --count-rows'.split(' ');
/** As judged on the bench, with the product's limit of a full channel in its joining. */
const EB_OPTIONS =
    '--ack-timeout 500 --min-wait 500 --max-wait 8000 --resends 1 --refused-retry 250 --hand-over 8000 --ack-delay 50 --confirmation-ttl 30000 --joining-counts-held on'
        .split(' ');
const SLOWED_OPTIONS = '--churn 0 --slow 8 --slow-from 15 --slow-seconds 30'.split(' ');
const CHURN_OPTIONS = '--churn 6500'.split(' ');

/** Round by round, and in each the ways one after another in an order that turns by one with the round's number. */
export function toJointTrialRuns(input: JointTrialRunsInput): readonly JointTrialRun[] {
    const { room: { firstRound, rounds, ways: roomWays }, ways } = input;
    const taking = ways.filter((way) => roomWays.includes(way));
    return Array.from({ length: rounds }, (_, index) => firstRound + index).flatMap((round) =>
        taking.map((_, index) => toRun(input, taking[(index + round) % taking.length]!, round))
    );
}

function toRun(
    { room, outDirectory, chromiumPath }: JointTrialRunsInput,
    way: JointTrialWay,
    round: number
): JointTrialRun {
    const { name, condition, pages, intervalMs, pairStayMs, isSlowed } = room;
    const directory = join(outDirectory, name, way);
    const arm = ARM_BY_WAY[way];
    return {
        room: name,
        way,
        round,
        directory,
        name: `${condition}-${pages}p-${intervalMs}ms-${round}-${arm}`,
        options: [
            ...['--arms', arm, '--first-round', String(round), '--condition', condition, '--pages', String(pages)],
            ...['--interval', String(intervalMs), '--pair-stay', String(pairStayMs)],
            ...COMMON_OPTIONS,
            ...(isSlowed ? SLOWED_OPTIONS : CHURN_OPTIONS),
            ...(way === 'EB' ? EB_OPTIONS : []),
            ...['--port', String(ADVERTISED_PORT), '--chromium', chromiumPath, '--out', directory]
        ]
    };
}

/** On a bad network a pair waits for all that any way may still do for it, up to a message's 30 s. */
function toRoom(room: Omit<JointTrialRoom, 'pairStayMs' | 'ways' | 'isSlowed'>): JointTrialRoom {
    return {
        ...room,
        pairStayMs: room.condition === 'good' ? 9_000 : 31_000,
        ways: JOINT_TRIAL_WAYS,
        isSlowed: room.name === 'slowed'
    };
}
