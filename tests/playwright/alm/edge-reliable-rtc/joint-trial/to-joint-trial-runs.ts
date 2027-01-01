import { join } from 'node:path';

import { EDGE_TRIAL_PAGE_PORT, type EdgeTrialArm } from '../edge-trial-contract.ts';

/**
 * T: today. O: today with bundled confirmations. F: today handing over after 2 s. M: O whose resend goes as a new message
 * to the missing alone. M2: M with the sooner wait of EB. OPlus and M2Plus: O and M2 that hold a first copy until a way
 * opens, and M2Plus also with the corrected path rule (D1370). EB: the two ends, joining.
 */
export const JOINT_TRIAL_WAYS = ['T', 'O', 'OPlus', 'F', 'M', 'M2', 'M2Plus', 'EB'] as const;
export type JointTrialWay = typeof JOINT_TRIAL_WAYS[number];

/** How a way sends in a room. */
export interface JointTrialWaySetting {
    readonly arm: EdgeTrialArm;
    /** Of `run/main.ts`, beside those that all ways of the room share. */
    readonly options: readonly string[];
}

export interface JointTrialRoom {
    readonly name: string;
    readonly condition: 'good' | 'poor' | 'mobile-like';
    readonly pages: number;
    readonly intervalMs: number;
    /** The seed is a thousand more, and the same for all ways of the round. */
    readonly firstRound: number;
    readonly rounds: number;
    readonly pairStayMs: number;
    /** The ways that the room takes. */
    readonly settingByWay: Readonly<Partial<Record<JointTrialWay, JointTrialWaySetting>>>;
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

const TODAY: JointTrialWaySetting = { arm: 'today-fallback', options: [] };
const TODAY_SERVER_EARLY: JointTrialWaySetting = { arm: 'today-server-early', options: [] };
/** T and O, and below M and M2 and the two with the step too, send alike and are told apart by their checkouts. */
const WITH_SERVER: JointTrialRoom['settingByWay'] = {
    T: TODAY,
    O: TODAY,
    F: TODAY_SERVER_EARLY,
    // As judged on the bench, with the product's limit of a full channel in its joining.
    EB: toEndsJoining('--resends 1 --refused-retry 250 --hand-over 8000')
};
const M2_ALONE = toTodayOverRtc(' --narrow-resend early --narrow-ends-after 16500');
/**
 * Over RTC alone, with 8 resends at the most, which is all that the product lets a message ask for. T, O and M then make
 * their last try after 16 s. M2 and EB can make one then too, also a little late, and none after 16.5 s. The links are observed, so that a pair without any way between
 * its players can be told.
 */
const WITHOUT_SERVER: JointTrialRoom['settingByWay'] = {
    T: toTodayOverRtc(''),
    O: toTodayOverRtc(''),
    OPlus: toTodayOverRtc(''),
    M: toTodayOverRtc(' --narrow-resend today-times'),
    M2: M2_ALONE,
    M2Plus: M2_ALONE,
    EB: toEndsJoining('--resends 8 --refused-retry 250 --hand-over off --last-try 16500 --observe')
};

const POOR = toRoom({
    name: 'poor',
    condition: 'poor',
    pages: 7,
    intervalMs: 4_000,
    firstRound: 65_000,
    rounds: 20
});
const MOBILE_LIKE = toRoom({
    name: 'mobile-like',
    condition: 'mobile-like',
    pages: 7,
    intervalMs: 1_000,
    firstRound: 65_100,
    rounds: 12
});

/**
 * The table and the order of `plans/active/alm-edge-reliable-rtc-joint-trial.md`, "The runs". The last two are the rooms
 * of its "The next test".
 */
export const JOINT_TRIAL_ROOMS: readonly JointTrialRoom[] = [
    toRoom({ name: 'slowed', condition: 'good', pages: 10, intervalMs: 1_500, firstRound: 65_300, rounds: 20 }),
    POOR,
    MOBILE_LIKE,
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
        settingByWay: { T: TODAY, F: TODAY_SERVER_EARLY }
    },
    { ...POOR, name: 'poor-alone', settingByWay: WITHOUT_SERVER },
    { ...MOBILE_LIKE, name: 'mobile-like-alone', settingByWay: WITHOUT_SERVER }
];

/** The pages reach the API here, through the relay; the API itself listens on the next one. */
const ADVERTISED_PORT = 18_091;
/** Every port that a run listens on by number. Its datagram relays take free ones. */
export const JOINT_TRIAL_PORTS: readonly number[] = [EDGE_TRIAL_PAGE_PORT, ADVERTISED_PORT, ADVERTISED_PORT + 1];

const COMMON_OPTIONS =
    '--rounds 1 --seconds 90 --drain 32 --payload 200 --degree 5 --mesh 16 --tab-and-crash --count-rows'.split(' ');
const SLOWED_OPTIONS = '--churn 0 --slow 8 --slow-from 15 --slow-seconds 30'.split(' ');
const CHURN_OPTIONS = '--churn 6500'.split(' ');

/** Round by round, and in each the ways one after another in an order that turns by one with the round's number. */
export function toJointTrialRuns(input: JointTrialRunsInput): readonly JointTrialRun[] {
    const { room: { firstRound, rounds, settingByWay }, ways } = input;
    const taking = ways.flatMap((way) => {
        const setting = settingByWay[way];
        return setting === undefined ? [] : [{ way, ...setting }];
    });
    return Array.from({ length: rounds }, (_, index) => firstRound + index).flatMap((round) =>
        taking.map((_, index) => toRun(input, taking[(index + round) % taking.length]!, round))
    );
}

function toRun(
    { room, outDirectory, chromiumPath }: JointTrialRunsInput,
    { way, arm, options }: JointTrialWaySetting & Pick<JointTrialRun, 'way'>,
    round: number
): JointTrialRun {
    const { name, condition, pages, intervalMs, pairStayMs, isSlowed } = room;
    const directory = join(outDirectory, name, way);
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
            ...options,
            ...['--port', String(ADVERTISED_PORT), '--chromium', chromiumPath, '--out', directory]
        ]
    };
}

/** On a bad network a pair waits for all that any way may still do for it, up to a message's 30 s. */
function toRoom(room: Omit<JointTrialRoom, 'pairStayMs' | 'settingByWay' | 'isSlowed'>): JointTrialRoom {
    return {
        ...room,
        pairStayMs: room.condition === 'good' ? 9_000 : 31_000,
        settingByWay: WITH_SERVER,
        isSlowed: room.name === 'slowed'
    };
}

function toTodayOverRtc(narrowResend: string): JointTrialWaySetting {
    return { arm: 'today', options: `--today-receipt 2000x8${narrowResend} --observe`.split(' ') };
}

function toEndsJoining(ends: string): JointTrialWaySetting {
    return {
        arm: 'ends-joining',
        options:
            `--ack-timeout 500 --min-wait 500 --max-wait 8000 ${ends} --ack-delay 50 --confirmation-ttl 30000 --joining-counts-held on`
                .split(' ')
    };
}
