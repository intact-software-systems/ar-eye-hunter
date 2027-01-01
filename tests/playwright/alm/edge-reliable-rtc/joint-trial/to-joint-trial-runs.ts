import { join } from 'node:path';

import { EDGE_TRIAL_PAGE_PORT, type EdgeTrialArm } from '../edge-trial-contract.ts';

/**
 * T: today. OPlus: today with bundled confirmations, holding a first copy until a way opens. M2Plus: OPlus whose resend
 * goes sooner and as a new message to the missing alone, with the corrected path rule (D1370). Edge: #1626, the two ends
 * in the product. The ways of the finished tests run from the commits that the trial's page names.
 */
export const JOINT_TRIAL_WAYS = ['T', 'OPlus', 'M2Plus', 'Edge'] as const;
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
    /** On a bad network all that any way may still do for a pair, up to a message's 30 s. */
    readonly pairStayMs: number;
    readonly settingByWay: Readonly<Record<JointTrialWay, JointTrialWaySetting>>;
    /** A page is slowed, nobody leaves, and the server reads the oldest message first. */
    readonly isSlowed: boolean;
}

export interface JointTrialRun {
    readonly room: string;
    readonly way: JointTrialWay;
    readonly round: number;
    readonly readsOldestFirst: boolean;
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
/**
 * Every way with its receipt as shipped, which ends 8 s after the first copy left, so that none hands over sooner than
 * today. T and OPlus send alike, and the checkouts alone tell them apart.
 */
const WITH_SERVER: JointTrialRoom['settingByWay'] = {
    T: TODAY,
    OPlus: TODAY,
    M2Plus: { arm: 'today-fallback', options: ['--narrow-ends-after', '8000'] },
    Edge: { arm: 'edge-delivery-fallback', options: [] }
};
/**
 * Over RTC alone. T and OPlus have 8 resends at the most, which is all that the product lets a message ask for, and make
 * their last try after 16 s. M2Plus can make one then too, also a little late, and none after 16.5 s. Edge ends its tries
 * by wait times tries of the receipt setting, one more than it names, so 2750x5 ends them at 16.5 s too; its waits stay
 * its own. The links are observed, so that a pair without any way between its players can be told.
 */
const WITHOUT_SERVER: JointTrialRoom['settingByWay'] = {
    T: toOverRtc('today', '2000x8'),
    OPlus: toOverRtc('today', '2000x8'),
    M2Plus: toOverRtc('today', '2000x8 --narrow-ends-after 16500'),
    Edge: toOverRtc('edge-delivery', '2750x5')
};

const POOR = { condition: 'poor', pages: 7, intervalMs: 4_000, pairStayMs: 31_000, isSlowed: false } as const;
const MOBILE_LIKE = { ...POOR, condition: 'mobile-like', intervalMs: 1_000 } as const;

/** The rounds and the order of `plans/active/alm-edge-reliable-rtc-joint-trial.md`, "The third test". */
export const JOINT_TRIAL_ROOMS: readonly JointTrialRoom[] = [
    { ...POOR, name: 'poor-alone', firstRound: 66_000, rounds: 60, settingByWay: WITHOUT_SERVER },
    { ...MOBILE_LIKE, name: 'mobile-like-alone', firstRound: 66_100, rounds: 12, settingByWay: WITHOUT_SERVER },
    { ...POOR, name: 'poor', firstRound: 66_200, rounds: 20, settingByWay: WITH_SERVER },
    { ...MOBILE_LIKE, name: 'mobile-like', firstRound: 66_300, rounds: 12, settingByWay: WITH_SERVER },
    {
        name: 'slowed',
        condition: 'good',
        pages: 10,
        intervalMs: 1_500,
        pairStayMs: 9_000,
        firstRound: 66_400,
        rounds: 20,
        settingByWay: WITH_SERVER,
        isSlowed: true
    }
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
    const { room: { firstRound, rounds }, ways } = input;
    return Array.from({ length: rounds }, (_, index) => firstRound + index).flatMap((round) =>
        ways.map((_, index) => toRun(input, ways[(index + round) % ways.length]!, round))
    );
}

function toRun(
    { room, outDirectory, chromiumPath }: JointTrialRunsInput,
    way: JointTrialWay,
    round: number
): JointTrialRun {
    const { name, condition, pages, intervalMs, pairStayMs, isSlowed, settingByWay } = room;
    const { arm, options } = settingByWay[way];
    const directory = join(outDirectory, name, way);
    return {
        room: name,
        way,
        round,
        readsOldestFirst: isSlowed,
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

function toOverRtc(arm: EdgeTrialArm, receipt: string): JointTrialWaySetting {
    return { arm, options: `--today-receipt ${receipt} --observe`.split(' ') };
}
